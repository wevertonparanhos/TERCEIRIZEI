"use server";

import { revalidatePath } from "next/cache";
import { Prisma, prisma } from "@terceirizei/db";
import { getCurrentUser, type CurrentUser } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import {
  processSchema,
  createProcessSchema,
  clientRequestSchema,
  type ProcessInput,
  type CreateProcessInput,
  type ClientRequestInput,
} from "@/lib/validations/process";
import { addDays } from "@/modules/processes/labels";
import { parseStartDate } from "@/modules/processes/start-date";
import { excerptOf, normalizeTitle, parseMoneyInput } from "@/modules/processes/text-input";
import { sendEmail } from "@/lib/email";
import { nextProcessNumber, saveServiceTypeTags } from "@/modules/processes/process-helpers";
import { syncInvoicesAfterInstallmentChange } from "@/modules/finance/sync";
import { deliverableRespondedEmail } from "@/lib/email-templates";

// A conexão do Prisma bypassa RLS (role postgres) — tenant_id/process_id explícitos
// em todo where/data abaixo são a real fronteira de isolamento nesta camada.
async function requireStaff(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"].includes(user.role)) {
    throw new Error("Você não tem acesso a este módulo.");
  }
  return user;
}

async function requireManageAccess(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR"].includes(user.role)) {
    throw new Error("Você não tem permissão para esta ação.");
  }
  return user;
}

/** `allowFinance`: o perfil Financeiro pode dar baixa em pagamento (receber), mesmo sem poder editar a tarefa. */
async function loadProcessForWrite(processId: string, user: CurrentUser, opts: { allowFinance?: boolean } = {}) {
  const process = await prisma.process.findFirst({
    where: { id: processId, tenantId: user.tenantId },
    include: { assignees: { select: { userId: true } } },
  });
  if (!process) throw new Error("Tarefa não encontrada.");
  if (user.role === "OPERACIONAL" && !process.assignees.some((a) => a.userId === user.id)) {
    throw new Error("Você só pode alterar tarefas atribuídas a você.");
  }
  if (user.role === "FINANCEIRO" && !opts.allowFinance) throw new Error("Financeiro tem acesso somente leitura a tarefas.");
  return process;
}

/** Abre um processo direto — antes existia um passo intermediário de
 * "demanda", removido na fusão Demanda/Processo. Já nasce na primeira etapa
 * do Kanban do tenant. */
export async function createProcess(input: CreateProcessInput) {
  const user = await requireManageAccess();
  const data = createProcessSchema.parse(input);

  const client = await prisma.client.findFirst({
    where: { id: data.clientId, tenantId: user.tenantId },
    select: { id: true },
  });
  if (!client) throw new Error("Cliente não encontrado.");

  const workspace = await prisma.workspace.findFirst({
    where: { id: data.workspaceId, tenantId: user.tenantId },
  });
  if (!workspace) throw new Error("Área de trabalho não encontrada.");

  const serviceTypeIds = Array.from(new Set(data.serviceTypeIds));
  // Os tipos de solicitação são divididos por área de trabalho: só valem os da área escolhida.
  const serviceTypes = await prisma.serviceType.findMany({
    where: { id: { in: serviceTypeIds }, tenantId: user.tenantId, workspaceId: workspace.id },
    select: { id: true },
  });
  if (serviceTypes.length !== serviceTypeIds.length) throw new Error("Tipo de solicitação não encontrado nesta área de trabalho.");

  const template = data.templateId
    ? await prisma.taskTemplate.findFirst({
        where: { id: data.templateId, tenantId: user.tenantId },
        include: { checklist: { orderBy: { position: "asc" }, select: { label: true } } },
      })
    : null;
  if (data.templateId && !template) throw new Error("Modelo de tarefa não encontrado.");

  const firstStage = data.stageId
    ? await prisma.kanbanStage.findFirst({ where: { id: data.stageId, workspaceId: workspace.id } })
    : await prisma.kanbanStage.findFirst({ where: { workspaceId: workspace.id }, orderBy: { position: "asc" } });
  if (!firstStage) throw new Error("Nenhuma etapa de Kanban configurada para esta área de trabalho.");

  // Data de início escolhida (ex.: cadastrar hoje uma tarefa de outro mês): vira a data de criação da tarefa.
  let createdAt: Date | undefined;
  if (data.startedAt) {
    const start = parseStartDate(data.startedAt);
    if (!start.ok) throw new Error(start.error);
    createdAt = start.date;
  }

  const number = await nextProcessNumber(user.tenantId);

  const process = await prisma.process.create({
    data: {
      tenantId: user.tenantId,
      workspaceId: workspace.id,
      number,
      ...(createdAt ? { createdAt } : {}),
      clientId: data.clientId,
      companyId: data.companyId || null,
      serviceTypeId: serviceTypeIds[0],
      stageId: firstStage.id,
      description: data.description,
      priority: data.priority,
      requestedDeadline: data.requestedDeadline
        ? new Date(data.requestedDeadline)
        : template?.defaultDeadlineDays
          ? addDays(new Date(), template.defaultDeadlineDays)
          : null,
      notes: data.notes || template?.defaultNotes || null,
      dueAt: data.dueAt ? new Date(data.dueAt) : null,
      plannedStartAt: data.plannedStartAt ? new Date(data.plannedStartAt) : null,
      plannedDeliveryAt: data.plannedDeliveryAt ? new Date(data.plannedDeliveryAt) : null,
      // Tarefas nascem visíveis no portal do cliente; o botão "Visível no portal" na tarefa oculta quando necessário.
      visibleInPortal: true,
    },
  });

  await prisma.processStage.create({
    data: { processId: process.id, fromStageId: null, toStageId: firstStage.id, userId: user.id },
  });

  await saveServiceTypeTags(process.id, serviceTypeIds);

  // O checklist enviado pela tela (já editado pela pessoa) vale; sem ele, copia o do modelo.
  const checklistLabels = data.checklist ?? template?.checklist.map((c) => c.label) ?? [];
  if (checklistLabels.length > 0) {
    await prisma.processChecklistItem.createMany({
      data: checklistLabels.map((label) => ({ processId: process.id, label })),
    });
  }

  // Pagamento parcelado: cada linha do plano vira uma parcela, com a própria data prevista (ex.: 50% no início e 50% no final).
  const plan = (data.payments ?? []).flatMap((p) => {
    const value = parseMoneyInput(p.value);
    return value === null ? [] : [{ title: p.title?.trim().slice(0, 80) || null, value, paymentDueDate: p.paymentDueDate ? new Date(p.paymentDueDate) : null }];
  });
  const initialValue = data.value ? Number(data.value) : template?.defaultPrice ? Number(template.defaultPrice) : null;
  if (plan.length > 0) {
    await prisma.processInstallment.createMany({
      data: plan.map((p, i) => ({ processId: process.id, position: i + 1, value: p.value, paymentDueDate: p.paymentDueDate, title: p.title })),
    });
  } else if (initialValue) {
    await prisma.processInstallment.create({
      data: {
        processId: process.id,
        position: 1,
        value: initialValue,
        paymentDueDate: data.paymentDueDate ? new Date(data.paymentDueDate) : null,
      },
    });
  }

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.create",
    entityType: "process",
    entityId: process.id,
    description: `Tarefa #${process.number} aberta.`,
  });

  revalidatePath("/processos");
  return { id: process.id };
}

type OpenRequestProcessParams = {
  tenantId: string;
  clientId: string;
  userId: string;
  workspaceId?: string | null;
  companyId: string | null;
  serviceTypeId: string;
  description: string;
  priority: ProcessInput["priority"];
  requestedDeadline: Date | null;
  notes: string | null;
};

/** Abre a tarefa de um pedido do cliente: primeira etapa da área escolhida (ou da primeira área), com o tipo
 * de solicitação como etiqueta. Usada na criação direta e na importação de um pedido. */
async function openProcessForClientRequest(p: OpenRequestProcessParams) {
  const serviceType = await prisma.serviceType.findFirst({ where: { id: p.serviceTypeId, tenantId: p.tenantId } });
  if (!serviceType) throw new Error("Tipo de solicitação não encontrado.");

  const workspace = p.workspaceId
    ? await prisma.workspace.findFirst({ where: { id: p.workspaceId, tenantId: p.tenantId } })
    : await prisma.workspace.findFirst({ where: { tenantId: p.tenantId, archivedAt: null }, orderBy: { position: "asc" } });
  if (!workspace) throw new Error("Nenhuma área de trabalho configurada para este tenant.");

  const firstStage = await prisma.kanbanStage.findFirst({ where: { workspaceId: workspace.id }, orderBy: { position: "asc" } });
  if (!firstStage) throw new Error("Nenhuma etapa de Kanban configurada para esta área de trabalho.");

  // O tipo escolhido pelo cliente pode ser de outra área: a tarefa usa o tipo de mesmo nome da área em que abre.
  let taskServiceType = serviceType;
  if (serviceType.workspaceId !== workspace.id) {
    taskServiceType =
      (await prisma.serviceType.findFirst({ where: { tenantId: p.tenantId, workspaceId: workspace.id, name: serviceType.name } })) ??
      (await prisma.serviceType.create({ data: { tenantId: p.tenantId, workspaceId: workspace.id, name: serviceType.name, active: true } }));
  }

  const number = await nextProcessNumber(p.tenantId);

  const process = await prisma.process.create({
    data: {
      tenantId: p.tenantId,
      workspaceId: workspace.id,
      number,
      clientId: p.clientId,
      companyId: p.companyId,
      serviceTypeId: taskServiceType.id,
      stageId: firstStage.id,
      description: p.description,
      priority: p.priority,
      requestedDeadline: p.requestedDeadline,
      notes: p.notes || null,
      requestedByClient: true,
    },
  });

  await prisma.processStage.create({ data: { processId: process.id, fromStageId: null, toStageId: firstStage.id, userId: p.userId } });
  await saveServiceTypeTags(process.id, [taskServiceType.id]);
  return process;
}

type RequestAnswer = { label: string; value: string };

function answersAsNotes(answers: unknown, extra?: string | null): string | null {
  const list = Array.isArray(answers) ? (answers as RequestAnswer[]).filter((a) => a && a.value && String(a.value).trim()) : [];
  const parts = [extra?.trim() || "", list.length ? `Respostas do cliente:\n${list.map((a) => `• ${a.label}: ${String(a.value).trim()}`).join("\n")}` : ""].filter(Boolean);
  return parts.length ? parts.join("\n\n") : null;
}

/**
 * Cliente enviando um pedido pelo Portal — clientId vem da sessão, nunca do formulário.
 * Por padrão o pedido vai para a caixa de revisão da equipe; se o cliente estiver configurado sem
 * revisão, já nasce como tarefa. Retorna o que foi criado para o formulário anexar os arquivos.
 */
export async function clientSubmitRequest(input: ClientRequestInput): Promise<{ kind: "request" | "process"; id: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "CLIENTE" || !user.clientId) throw new Error("Acesso negado.");

  const settings = await prisma.clientPortalSettings.findUnique({ where: { clientId: user.clientId }, select: { allowRequests: true, reviewRequests: true } });
  if (settings && !settings.allowRequests) throw new Error("Seu portal não permite abrir novas demandas. Fale com a Terceirizei pelo chat.");

  const data = clientRequestSchema.parse(input);

  if (data.companyId) {
    const company = await prisma.company.findFirst({ where: { id: data.companyId, clientId: user.clientId } });
    if (!company) throw new Error("Empresa não encontrada.");
  }
  const serviceType = await prisma.serviceType.findFirst({ where: { id: data.serviceTypeId, tenantId: user.tenantId } });
  if (!serviceType) throw new Error("Tipo de serviço não encontrado.");

  const questions = await prisma.clientPortalQuestion.findMany({ where: { clientId: user.clientId, tenantId: user.tenantId }, orderBy: { position: "asc" } });
  const answers: RequestAnswer[] = questions.map((q) => ({ label: q.label, value: (data.answers[q.id] ?? "").trim() }));
  const missing = questions.find((q, i) => q.required && !answers[i].value);
  if (missing) throw new Error(`Responda: ${missing.label}`);

  const deadline = data.requestedDeadline ? new Date(data.requestedDeadline) : null;

  if (settings && !settings.reviewRequests) {
    const process = await openProcessForClientRequest({
      tenantId: user.tenantId,
      clientId: user.clientId,
      userId: user.id,
      companyId: data.companyId || null,
      serviceTypeId: data.serviceTypeId,
      description: data.description,
      priority: data.priority,
      requestedDeadline: deadline,
      notes: answersAsNotes(answers, data.notes),
    });
    revalidatePath("/processos");
    revalidatePath("/portal");
    revalidatePath("/portal/processos");
    return { kind: "process", id: process.id };
  }

  const request = await prisma.portalRequest.create({
    data: {
      tenantId: user.tenantId,
      clientId: user.clientId,
      companyId: data.companyId || null,
      serviceTypeId: data.serviceTypeId,
      description: data.description,
      priority: data.priority,
      requestedDeadline: deadline,
      answers: answers as unknown as Prisma.InputJsonValue,
      createdById: user.id,
    },
  });

  revalidatePath("/pedidos");
  revalidatePath("/portal");
  revalidatePath("/portal/processos");

  // Avisa gestores por e-mail (sem travar o pedido se o envio falhar).
  try {
    const managers = await prisma.user.findMany({ where: { tenantId: user.tenantId, active: true, role: { name: { in: ["ADMIN", "GESTOR"] } } }, select: { email: true } });
    const client = await prisma.client.findFirst({ where: { id: user.clientId }, select: { name: true } });
    for (const m of managers) {
      await sendEmail({
        to: m.email,
        subject: `Novo pedido de ${client?.name ?? "cliente"} no portal`,
        html: `<p>${client?.name ?? "Um cliente"} enviou um pedido pelo portal: <b>${serviceType.name}</b>.</p><p>Abra <b>Pedidos do Portal</b> no sistema para revisar, importar como tarefa ou recusar.</p>`,
      });
    }
  } catch {
    // e-mail é só um aviso: o pedido já está na caixa de revisão
  }

  return { kind: "request", id: request.id };
}

async function requireRequestReviewer(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) throw new Error("Você não tem permissão para revisar pedidos.");
  return user;
}

/** Equipe aceitando um pedido: vira tarefa (com os anexos e as respostas) e o cliente passa a acompanhá-la. */
export async function importPortalRequest(requestId: string, input: { workspaceId?: string }) {
  const user = await requireRequestReviewer();
  const request = await prisma.portalRequest.findFirst({ where: { id: requestId, tenantId: user.tenantId } });
  if (!request) throw new Error("Pedido não encontrado.");
  if (request.status !== "PENDENTE") throw new Error("Este pedido já foi respondido.");

  const process = await openProcessForClientRequest({
    tenantId: user.tenantId,
    clientId: request.clientId,
    userId: user.id,
    workspaceId: input.workspaceId || null,
    companyId: request.companyId,
    serviceTypeId: request.serviceTypeId,
    description: request.description,
    priority: request.priority,
    requestedDeadline: request.requestedDeadline,
    notes: answersAsNotes(request.answers),
  });

  await prisma.portalRequest.update({
    where: { id: request.id },
    data: { status: "IMPORTADO", processId: process.id, reviewedById: user.id, reviewedAt: new Date() },
  });
  await prisma.document.updateMany({ where: { portalRequestId: request.id, tenantId: user.tenantId }, data: { processId: process.id } });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "portal_request.import",
    entityType: "portal_request",
    entityId: request.id,
    description: `Pedido do portal importado como tarefa #${process.number}.`,
  });

  revalidatePath("/pedidos");
  revalidatePath("/processos");
  revalidatePath("/portal");
  revalidatePath("/portal/processos");
  return { id: process.id, number: process.number };
}

/** Equipe recusando um pedido, com o motivo (o cliente vê no portal). */
export async function rejectPortalRequest(requestId: string, note: string) {
  const user = await requireRequestReviewer();
  const reason = note.trim();
  if (reason.length < 3) throw new Error("Explique o motivo da recusa para o cliente.");
  const request = await prisma.portalRequest.findFirst({ where: { id: requestId, tenantId: user.tenantId } });
  if (!request) throw new Error("Pedido não encontrado.");
  if (request.status !== "PENDENTE") throw new Error("Este pedido já foi respondido.");

  await prisma.portalRequest.update({
    where: { id: request.id },
    data: { status: "RECUSADO", reviewNote: reason, reviewedById: user.id, reviewedAt: new Date() },
  });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "portal_request.reject",
    entityType: "portal_request",
    entityId: request.id,
    description: `Pedido do portal recusado: ${reason}`,
  });

  revalidatePath("/pedidos");
  revalidatePath("/portal");
  revalidatePath("/portal/processos");
}

/** Volta um pedido recusado para a fila de revisão. */
export async function reopenPortalRequest(requestId: string) {
  const user = await requireRequestReviewer();
  const request = await prisma.portalRequest.findFirst({ where: { id: requestId, tenantId: user.tenantId } });
  if (!request) throw new Error("Pedido não encontrado.");
  if (request.status !== "RECUSADO") throw new Error("Só dá para reabrir pedidos recusados.");
  await prisma.portalRequest.update({ where: { id: request.id }, data: { status: "PENDENTE", reviewNote: null, reviewedById: null, reviewedAt: null } });
  revalidatePath("/pedidos");
  revalidatePath("/portal/processos");
}

export async function updateProcessStage(processId: string, toStageId: string) {
  const user = await requireStaff();
  const process = await loadProcessForWrite(processId, user);

  const stage = await prisma.kanbanStage.findFirst({
    where: { id: toStageId, tenantId: user.tenantId, workspaceId: process.workspaceId },
  });
  if (!stage) throw new Error("Etapa não encontrada nesta área de trabalho.");

  if (process.stageId === toStageId) return;

  await prisma.$transaction([
    prisma.process.update({ where: { id: processId }, data: { stageId: toStageId } }),
    prisma.processStage.create({
      data: { processId, fromStageId: process.stageId, toStageId, userId: user.id },
    }),
  ]);

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.stage_change",
    entityType: "process",
    entityId: processId,
    description: `Tarefa #${process.number} mudou de etapa.`,
    metadata: { fromStageId: process.stageId, toStageId },
  });

  revalidatePath("/processos");
  revalidatePath(`/processos/${processId}`);
}

export async function updateProcess(processId: string, input: ProcessInput) {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);
  const data = processSchema.parse(input);

  await prisma.$transaction([
    prisma.process.update({
      where: { id: processId },
      data: {
        priority: data.priority,
        dueAt: data.dueAt ? new Date(data.dueAt) : null,
        plannedStartAt: data.plannedStartAt ? new Date(data.plannedStartAt) : null,
        actualStartAt: data.actualStartAt ? new Date(data.actualStartAt) : null,
        actualCompletionAt: data.actualCompletionAt ? new Date(data.actualCompletionAt) : null,
        plannedDeliveryAt: data.plannedDeliveryAt ? new Date(data.plannedDeliveryAt) : null,
        actualDeliveryAt: data.actualDeliveryAt ? new Date(data.actualDeliveryAt) : null,
        visibleInPortal: data.visibleInPortal,
        notes: data.notes || null,
      },
    }),
    prisma.processAssignee.deleteMany({ where: { processId } }),
    prisma.processAssignee.createMany({
      data: data.assigneeIds.map((userId) => ({ processId, userId })),
    }),
  ]);

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
  revalidatePath("/financeiro");
  revalidatePath("/portal");
  revalidatePath("/portal/processos");
  revalidatePath(`/portal/processos/${processId}`);
}

export type InstallmentResult = { ok: true } | { ok: false; error: string };

export type InstallmentInput = { title?: string; value: string; paymentDueDate: string; notes?: string; paidAt?: string };

function cleanText(value: string | undefined, max: number): string | null {
  const t = (value ?? "").trim();
  return t ? t.slice(0, max) : null;
}

/** Adiciona um pagamento à tarefa, com título e descrição opcionais (Parcela 1, 2, 3... na ordem de criação).
 * Devolve o aviso como resultado: em produção o Next esconde a mensagem de erros lançados por Server Actions. */
export async function addInstallment(processId: string, input: InstallmentInput): Promise<InstallmentResult> {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);

  const numericValue = parseMoneyInput(input.value);
  if (numericValue === null) return { ok: false, error: "Informe um valor maior que zero." };

  const last = await prisma.processInstallment.findFirst({
    where: { processId },
    orderBy: { position: "desc" },
  });

  await prisma.processInstallment.create({
    data: {
      processId,
      position: (last?.position ?? 0) + 1,
      value: numericValue,
      paymentDueDate: input.paymentDueDate ? new Date(input.paymentDueDate) : null,
      title: cleanText(input.title, 80),
      notes: cleanText(input.notes, 1000),
    },
  });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.installment_added",
    entityType: "process",
    entityId: processId,
    description: `Pagamento de R$ ${numericValue.toFixed(2)} adicionado à tarefa.`,
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
  return { ok: true };
}

const FINANCE_PATHS = (processId: string) => [
  `/processos/${processId}`,
  "/processos",
  "/financeiro",
  "/clientes",
  "/portal",
  "/portal/processos",
  `/portal/processos/${processId}`,
];

/** Valor da tarefa direto na tela de Detalhes (como no FreelaPRO): com zero ou uma parcela edita o
 * valor aqui; com várias parcelas o total depende de cada uma e é ajustado na aba Financeiro. */
export async function setProcessValue(processId: string, value: number) {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);
  if (!Number.isFinite(value) || value < 0) throw new Error("Informe um valor válido.");
  const amount = Math.round(value * 100) / 100;

  const installments = await prisma.processInstallment.findMany({ where: { processId }, orderBy: { position: "asc" } });
  if (installments.length > 1) {
    throw new Error(`Esta tarefa tem ${installments.length} parcelas — altere os valores na aba Financeiro.`);
  }

  if (installments.length === 0) {
    if (amount === 0) return;
    await prisma.processInstallment.create({ data: { processId, position: 1, value: amount } });
  } else if (amount === 0) {
    if (installments[0].paidAt) throw new Error("A parcela já foi paga — estorne o pagamento na aba Financeiro antes de zerar o valor.");
    await prisma.processInstallment.delete({ where: { id: installments[0].id } });
  } else {
    await prisma.processInstallment.update({ where: { id: installments[0].id }, data: { value: amount } });
  }

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.value_changed",
    entityType: "process",
    entityId: processId,
    description: `Valor da tarefa alterado para R$ ${amount.toFixed(2)}.`,
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
}

/** Pagamento da tarefa: Efetuado quita todas as parcelas; Pendente estorna todas. */
export async function setProcessPaymentStatus(processId: string, paid: boolean) {
  const user = await requireStaff();
  const process = await loadProcessForWrite(processId, user);

  const installments = await prisma.processInstallment.count({ where: { processId } });
  if (installments === 0) throw new Error("Informe o valor da tarefa antes de marcar o pagamento.");

  await prisma.processInstallment.updateMany({
    where: { processId, paidAt: paid ? null : { not: null } },
    data: { paidAt: paid ? new Date() : null },
  });
  await syncInvoicesAfterInstallmentChange({ tenantId: user.tenantId, processId, paid });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: paid ? "process.installment_paid" : "process.installment_unpaid",
    entityType: "process",
    entityId: processId,
    description: `Pagamento da tarefa #${process.number} marcado como ${paid ? "efetuado" : "pendente"}.`,
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
}

/** Data do próximo pagamento: vale para a primeira parcela em aberto. */
export async function setNextPaymentDate(processId: string, date: string) {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);

  const open = await prisma.processInstallment.findMany({ where: { processId, paidAt: null }, orderBy: { position: "asc" } });
  if (open.length === 0) throw new Error("Não há parcela em aberto para definir a data.");
  const target = [...open].sort((a, b) => {
    const ad = a.paymentDueDate?.getTime() ?? Infinity;
    const bd = b.paymentDueDate?.getTime() ?? Infinity;
    return ad - bd || a.position - b.position;
  })[0];

  await prisma.processInstallment.update({
    where: { id: target.id },
    data: { paymentDueDate: date ? new Date(date) : null },
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
}

/** Edita título, valor, vencimento, descrição e (se já paga) a data do pagamento. */
export async function updateInstallment(processId: string, installmentId: string, input: InstallmentInput): Promise<InstallmentResult> {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);

  const numericValue = parseMoneyInput(input.value);
  if (numericValue === null) return { ok: false, error: "Informe um valor maior que zero." };
  const installment = await prisma.processInstallment.findFirst({ where: { id: installmentId, processId } });
  if (!installment) return { ok: false, error: "Pagamento não encontrado. Atualize a página." };

  await prisma.processInstallment.update({
    where: { id: installmentId },
    data: {
      value: numericValue,
      paymentDueDate: input.paymentDueDate ? new Date(input.paymentDueDate) : null,
      title: cleanText(input.title, 80),
      notes: cleanText(input.notes, 1000),
      ...(installment.paidAt && input.paidAt ? { paidAt: new Date(input.paidAt) } : {}),
    },
  });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.installment_updated",
    entityType: "process",
    entityId: processId,
    description: `Pagamento ${installment.position} alterado para R$ ${numericValue.toFixed(2)}.`,
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
  return { ok: true };
}

/** Marca/desmarca uma parcela como paga. */
/** Exclui a tarefa de vez (só administrador/gestor). Some o quadro, o financeiro e os relatórios dela —
 * para guardar o histórico use Arquivar. Arquivos enviados continuam nos documentos do cliente. Tarefa que
 * já está numa fatura não pode ser excluída. */
export async function deleteProcess(processId: string) {
  const user = await requireManageAccess();

  const process = await prisma.process.findFirst({
    where: { id: processId, tenantId: user.tenantId },
    select: { id: true, number: true, description: true, client: { select: { name: true } }, _count: { select: { invoiceItems: true } } },
  });
  if (!process) throw new Error("Tarefa não encontrada.");
  if (process._count.invoiceItems > 0) {
    throw new Error("Esta tarefa já está em uma fatura e não pode ser excluída. Use Arquivar para tirá-la do quadro.");
  }

  try {
  await prisma.$transaction([
    // arquivos e pedidos de documento ficam com o cliente, só perdem o vínculo com a tarefa
    prisma.document.updateMany({ where: { processId }, data: { processId: null } }),
    prisma.documentRequest.updateMany({ where: { processId }, data: { processId: null } }),
    prisma.licenseDocument.updateMany({ where: { autoTaskId: processId }, data: { autoTaskId: null } }),
    prisma.process.delete({ where: { id: processId } }),
  ]);
  } catch (err) {
    console.error("[excluir tarefa] falhou:", err);
    throw new Error("Não foi possível excluir: a tarefa tem vínculos que impedem a exclusão. Use Arquivar.");
  }

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.delete",
    entityType: "process",
    description: `Tarefa #${process.number} "${process.description}" (${process.client.name}) excluída.`,
  });

  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
}

/** Altera o nome da tarefa. Quem pode editar a tarefa (administrador/gestor, ou o operacional responsável) pode renomear. */
export async function renameProcess(processId: string, title: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireStaff();
  let process;
  try {
    process = await loadProcessForWrite(processId, user);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Você não pode alterar esta tarefa." };
  }
  const next = normalizeTitle(title);
  if (next.length < 3) return { ok: false, error: "O nome precisa ter pelo menos 3 letras." };
  if (next.length > 200) return { ok: false, error: "O nome pode ter até 200 caracteres." };
  if (next === process.description) return { ok: true };

  await prisma.process.update({ where: { id: processId }, data: { description: next } });
  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.rename",
    entityType: "process",
    entityId: processId,
    description: `Tarefa #${process.number} renomeada de "${process.description}" para "${next}".`,
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
  return { ok: true };
}

/**
 * Troca o cliente da tarefa (Vínculos → Cliente). Os pagamentos vão junto (são da tarefa); os arquivos e pedidos de
 * documento da tarefa passam para o novo cliente; a empresa relacionada sai se não for do novo cliente.
 * Só administrador/gestor, e não vale para tarefa que já está numa fatura (a fatura é do cliente antigo).
 */
export async function setProcessClient(processId: string, clientId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR"].includes(user.role)) return { ok: false, error: "Só administrador ou gestor pode trocar o cliente da tarefa." };

  const process = await prisma.process.findFirst({
    where: { id: processId, tenantId: user.tenantId },
    select: {
      number: true,
      clientId: true,
      companyId: true,
      company: { select: { clientId: true } },
      client: { select: { name: true } },
      _count: { select: { invoiceItems: true } },
    },
  });
  if (!process) return { ok: false, error: "Tarefa não encontrada. Atualize a página." };
  if (process.clientId === clientId) return { ok: true };
  if (process._count.invoiceItems > 0) {
    return { ok: false, error: "Esta tarefa já está numa fatura do cliente atual. Tire-a da fatura antes de trocar o cliente." };
  }

  const newClient = await prisma.client.findFirst({ where: { id: clientId, tenantId: user.tenantId }, select: { id: true, name: true } });
  if (!newClient) return { ok: false, error: "Cliente não encontrado. Atualize a página." };

  const keepCompany = process.company?.clientId === newClient.id;
  await prisma.$transaction([
    prisma.process.update({ where: { id: processId }, data: { clientId: newClient.id, ...(keepCompany ? {} : { companyId: null }) } }),
    prisma.document.updateMany({ where: { processId }, data: { clientId: newClient.id } }),
    prisma.documentRequest.updateMany({ where: { processId }, data: { clientId: newClient.id } }),
  ]);

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.client_changed",
    entityType: "process",
    entityId: processId,
    description: `Cliente da tarefa #${process.number} trocado de ${process.client.name} para ${newClient.name}.`,
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
  revalidatePath(`/clientes/${process.clientId}`);
  revalidatePath(`/clientes/${newClient.id}`);
  return { ok: true };
}

/** Altera a data de início (= criação) da tarefa. É ela que decide em que mês a tarefa entra no relatório
 * financeiro do cliente, então a equipe pode corrigir quando a tarefa foi cadastrada em outra data. Só administrador/gestor. */
export async function setProcessStartDate(processId: string, date: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireManageAccess();
  const parsed = parseStartDate(date);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const process = await prisma.process.findFirst({ where: { id: processId, tenantId: user.tenantId }, select: { id: true, number: true, createdAt: true } });
  if (!process) return { ok: false, error: "Tarefa não encontrada. Atualize a página." };

  await prisma.process.update({ where: { id: processId }, data: { createdAt: parsed.date } });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.start_date_changed",
    entityType: "process",
    entityId: processId,
    description: `Data de início da tarefa #${process.number} alterada de ${process.createdAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} para ${parsed.date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`,
  });
  FINANCE_PATHS(processId).forEach((p) => revalidatePath(p));
  return { ok: true };
}

/** Arquiva/desarquiva a tarefa: sai do quadro e dos alertas, mas continua no
 * financeiro, nos relatórios do cliente e no histórico. */
export async function setProcessArchived(processId: string, archived: boolean) {
  const user = await requireStaff();
  const process = await loadProcessForWrite(processId, user);

  await prisma.process.update({
    where: { id: processId },
    data: { archivedAt: archived ? new Date() : null },
  });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: archived ? "process.archive" : "process.unarchive",
    entityType: "process",
    entityId: processId,
    description: `Tarefa #${process.number} ${archived ? "arquivada" : "desarquivada"}.`,
  });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
  revalidatePath("/dashboard");
}

export async function markInstallmentPaid(processId: string, installmentId: string, paid: boolean) {
  const user = await requireStaff();
  const process = await loadProcessForWrite(processId, user, { allowFinance: true });

  await prisma.processInstallment.update({
    where: { id: installmentId, processId },
    data: { paidAt: paid ? new Date() : null },
  });

  await syncInvoicesAfterInstallmentChange({ tenantId: user.tenantId, processId, paid });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: paid ? "process.installment_paid" : "process.installment_unpaid",
    entityType: "process",
    entityId: processId,
    description: `Parcela da tarefa #${process.number} marcada como ${paid ? "paga" : "pendente"}.`,
  });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
  revalidatePath("/financeiro");
  revalidatePath("/clientes");
  revalidatePath("/portal");
  revalidatePath("/portal/processos");
  revalidatePath(`/portal/processos/${processId}`);
}

export async function deleteInstallment(processId: string, installmentId: string) {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);

  await prisma.processInstallment.delete({ where: { id: installmentId, processId } });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
  revalidatePath("/financeiro");
  revalidatePath("/portal");
  revalidatePath("/portal/processos");
  revalidatePath(`/portal/processos/${processId}`);
}

export async function addChecklistItem(processId: string, label: string, category?: string) {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);
  if (!label.trim()) throw new Error("Informe o item do checklist.");

  await prisma.processChecklistItem.create({
    data: { processId, label: label.trim(), category: category?.trim() || null },
  });
  revalidatePath(`/processos/${processId}`);
}

export async function toggleChecklistItem(processId: string, itemId: string, done: boolean) {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);

  await prisma.processChecklistItem.update({ where: { id: itemId, processId }, data: { done } });
  revalidatePath(`/processos/${processId}`);
}

export async function deleteChecklistItem(processId: string, itemId: string) {
  const user = await requireStaff();
  await loadProcessForWrite(processId, user);

  await prisma.processChecklistItem.delete({ where: { id: itemId, processId } });
  revalidatePath(`/processos/${processId}`);
}

// --- Gestão das etapas (colunas) do Kanban ---

export async function createStage(workspaceId: string, label: string) {
  const user = await requireManageAccess();
  if (!label.trim()) throw new Error("Informe o nome da etapa.");

  const workspace = await prisma.workspace.findFirst({ where: { id: workspaceId, tenantId: user.tenantId } });
  if (!workspace) throw new Error("Área de trabalho não encontrada.");

  const last = await prisma.kanbanStage.findFirst({
    where: { workspaceId },
    orderBy: { position: "desc" },
  });

  await prisma.kanbanStage.create({
    data: { tenantId: user.tenantId, workspaceId, label: label.trim(), position: (last?.position ?? 0) + 1 },
  });

  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
}

export async function renameStage(stageId: string, label: string, color?: string) {
  const user = await requireManageAccess();
  if (!label.trim()) throw new Error("Informe o nome da etapa.");

  const result = await prisma.kanbanStage.updateMany({
    where: { id: stageId, tenantId: user.tenantId },
    data: { label: label.trim(), ...(color ? { color } : {}) },
  });
  if (result.count === 0) throw new Error("Etapa não encontrada.");

  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
}

/** Define (ou limpa, com null) o % de conclusão que o cliente vê quando a tarefa está nesta etapa. */
export async function setStageProgress(stageId: string, percent: number | null) {
  const user = await requireManageAccess();
  if (percent !== null && (!Number.isInteger(percent) || percent < 0 || percent > 100)) throw new Error("Use um número inteiro de 0 a 100.");

  const result = await prisma.kanbanStage.updateMany({ where: { id: stageId, tenantId: user.tenantId }, data: { progressPercent: percent } });
  if (result.count === 0) throw new Error("Etapa não encontrada.");

  revalidatePath("/processos/etapas");
  revalidatePath("/portal/processos");
}

/** Define (ou limpa, com null) depois de quantos dias parada nesta etapa a tarefa passa a ser cobrada em Lembretes. */
export async function setStageAlertDays(stageId: string, days: number | null) {
  const user = await requireManageAccess();
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw new Error("Use um número inteiro de dias, de 1 a 365.");

  const result = await prisma.kanbanStage.updateMany({ where: { id: stageId, tenantId: user.tenantId }, data: { alertAfterDays: days } });
  if (result.count === 0) throw new Error("Etapa não encontrada.");

  revalidatePath("/processos/etapas");
  revalidatePath("/processos");
  revalidatePath("/lembretes");
}

export async function deleteStage(stageId: string) {
  const user = await requireManageAccess();

  const stage = await prisma.kanbanStage.findFirst({ where: { id: stageId, tenantId: user.tenantId } });
  if (!stage) throw new Error("Etapa não encontrada.");

  const inUse = await prisma.process.count({ where: { stageId } });
  if (inUse > 0) throw new Error(`Existem ${inUse} tarefa(s) nesta etapa — mova-as antes de excluir.`);

  await prisma.kanbanStage.delete({ where: { id: stageId } });

  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
}

async function swapStagePositions(stageAId: string, stageBId: string) {
  const [a, b] = await Promise.all([
    prisma.kanbanStage.findUniqueOrThrow({ where: { id: stageAId } }),
    prisma.kanbanStage.findUniqueOrThrow({ where: { id: stageBId } }),
  ]);

  await prisma.$transaction([
    prisma.kanbanStage.update({ where: { id: a.id }, data: { position: -1 } }),
    prisma.kanbanStage.update({ where: { id: b.id }, data: { position: a.position } }),
    prisma.kanbanStage.update({ where: { id: a.id }, data: { position: b.position } }),
  ]);
}

export async function moveStage(stageId: string, direction: "up" | "down") {
  const user = await requireManageAccess();

  const current = await prisma.kanbanStage.findFirst({ where: { id: stageId, tenantId: user.tenantId } });
  if (!current) throw new Error("Etapa não encontrada.");

  const stages = await prisma.kanbanStage.findMany({
    where: { workspaceId: current.workspaceId },
    orderBy: { position: "asc" },
  });
  const index = stages.findIndex((s) => s.id === stageId);

  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= stages.length) return;

  await swapStagePositions(stages[index].id, stages[targetIndex].id);

  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
}

// --- Áreas de Trabalho (quadros Kanban independentes) ---

export async function createWorkspace(name: string) {
  const user = await requireManageAccess();
  if (!name.trim()) throw new Error("Informe o nome da área de trabalho.");

  const last = await prisma.workspace.findFirst({
    where: { tenantId: user.tenantId },
    orderBy: { position: "desc" },
  });

  const workspace = await prisma.workspace.create({
    data: { tenantId: user.tenantId, name: name.trim(), position: (last?.position ?? 0) + 1 },
  });

  await prisma.kanbanStage.create({
    data: { tenantId: user.tenantId, workspaceId: workspace.id, label: "Novo", position: 1 },
  });

  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
  return { id: workspace.id };
}

export async function renameWorkspace(workspaceId: string, name: string) {
  const user = await requireManageAccess();
  if (!name.trim()) throw new Error("Informe o nome da área de trabalho.");

  const result = await prisma.workspace.updateMany({
    where: { id: workspaceId, tenantId: user.tenantId },
    data: { name: name.trim() },
  });
  if (result.count === 0) throw new Error("Área de trabalho não encontrada.");

  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
}

export type WorkspaceResult = { ok: true } | { ok: false; error: string };

function revalidateWorkspaces() {
  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
  revalidatePath("/processos/tipos");
  revalidatePath("/pedidos");
}

/** Arquivar tira a área das abas e da Nova Tarefa (as tarefas continuam valendo); restaurar devolve. */
export async function setWorkspaceArchived(workspaceId: string, archived: boolean): Promise<WorkspaceResult> {
  try {
    const user = await requireManageAccess();
    const workspace = await prisma.workspace.findFirst({ where: { id: workspaceId, tenantId: user.tenantId } });
    if (!workspace) return { ok: false, error: "Área de trabalho não encontrada." };

    if (archived) {
      const activeCount = await prisma.workspace.count({ where: { tenantId: user.tenantId, archivedAt: null } });
      if (!workspace.archivedAt && activeCount <= 1) return { ok: false, error: "Precisa ficar pelo menos uma área de trabalho ativa." };
    }

    await prisma.workspace.update({ where: { id: workspaceId }, data: { archivedAt: archived ? new Date() : null } });
    await logAudit({
      tenantId: user.tenantId,
      userId: user.id,
      action: archived ? "workspace.archive" : "workspace.restore",
      entityType: "workspace",
      entityId: workspaceId,
      description: `Área de trabalho "${workspace.name}" ${archived ? "arquivada" : "restaurada"}.`,
    });
    revalidateWorkspaces();
    return { ok: true };
  } catch (err) {
    console.error("[área de trabalho] arquivar falhou:", err);
    return { ok: false, error: err instanceof Error && err.message ? err.message : "Não foi possível concluir. Tente de novo." };
  }
}

/** Excluir de vez: só área vazia. Se tem tarefas (mesmo arquivadas) ou deixou histórico/etiquetas em uso
 * em outras tarefas, a exclusão é bloqueada com o motivo — nesses casos o caminho é arquivar. */
export async function deleteWorkspace(workspaceId: string): Promise<WorkspaceResult> {
  try {
    const user = await requireManageAccess();

    const workspace = await prisma.workspace.findFirst({ where: { id: workspaceId, tenantId: user.tenantId } });
    if (!workspace) return { ok: false, error: "Área de trabalho não encontrada." };

    const activeCount = await prisma.workspace.count({ where: { tenantId: user.tenantId, archivedAt: null } });
    if (!workspace.archivedAt && activeCount <= 1) return { ok: false, error: "Precisa ficar pelo menos uma área de trabalho ativa." };

    const [tasks, history, tagUse] = await Promise.all([
      prisma.process.count({ where: { workspaceId } }),
      // tarefas que já passaram por esta área (e foram movidas) guardam o histórico de etapas dela
      prisma.processStage.count({ where: { OR: [{ toStage: { workspaceId } }, { fromStage: { workspaceId } }] } }),
      // etiquetas (tipos de solicitação) desta área usadas em tarefas ou pedidos do portal
      Promise.all([
        prisma.process.count({ where: { serviceType: { workspaceId } } }),
        prisma.processServiceType.count({ where: { serviceType: { workspaceId } } }),
        prisma.portalRequest.count({ where: { serviceType: { workspaceId } } }),
      ]).then((counts) => counts.reduce((a, b) => a + b, 0)),
    ]);

    if (tasks > 0) {
      return {
        ok: false,
        error: `Esta área tem ${tasks} tarefa${tasks === 1 ? "" : "s"} (contando as arquivadas). Mova as tarefas para outra área ou arquive a área em vez de excluir.`,
      };
    }
    if (history > 0 || tagUse > 0) {
      return {
        ok: false,
        error: "Tarefas de outras áreas ainda usam o histórico ou as etiquetas desta área. Para não perder essas informações, arquive a área em vez de excluir.",
      };
    }

    await prisma.$transaction([
      prisma.serviceType.deleteMany({ where: { workspaceId, tenantId: user.tenantId } }),
      prisma.kanbanStage.deleteMany({ where: { workspaceId } }),
      prisma.workspace.delete({ where: { id: workspaceId } }),
    ]);
    await logAudit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "workspace.delete",
      entityType: "workspace",
      entityId: workspaceId,
      description: `Área de trabalho "${workspace.name}" excluída.`,
    });

    revalidateWorkspaces();
    return { ok: true };
  } catch (err) {
    console.error("[área de trabalho] excluir falhou:", err);
    return { ok: false, error: "Não foi possível excluir a área. Se ela já foi usada, arquive em vez de excluir." };
  }
}

async function swapWorkspacePositions(workspaceAId: string, workspaceBId: string) {
  const [a, b] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: workspaceAId } }),
    prisma.workspace.findUniqueOrThrow({ where: { id: workspaceBId } }),
  ]);

  await prisma.$transaction([
    prisma.workspace.update({ where: { id: a.id }, data: { position: -1 } }),
    prisma.workspace.update({ where: { id: b.id }, data: { position: a.position } }),
    prisma.workspace.update({ where: { id: a.id }, data: { position: b.position } }),
  ]);
}

export async function moveWorkspace(workspaceId: string, direction: "up" | "down") {
  const user = await requireManageAccess();

  const workspaces = await prisma.workspace.findMany({
    where: { tenantId: user.tenantId },
    orderBy: { position: "asc" },
  });
  const index = workspaces.findIndex((w) => w.id === workspaceId);
  if (index === -1) throw new Error("Área de trabalho não encontrada.");

  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= workspaces.length) return;

  await swapWorkspacePositions(workspaces[index].id, workspaces[targetIndex].id);

  revalidatePath("/processos");
  revalidatePath("/processos/etapas");
}

// --- Comentários (equipe + cliente, integrado ao Portal) ---

/** Cria as menções de um comentário recém-criado — só membros da equipe do
 * mesmo tenant podem ser mencionados; o próprio autor nunca se auto-menciona. */
async function createCommentMentions(commentId: string, authorId: string, mentionedUserIds: string[], tenantId: string) {
  const candidateIds = Array.from(new Set(mentionedUserIds)).filter((id) => id !== authorId);
  if (candidateIds.length === 0) return;

  const staffInTenant = await prisma.user.findMany({
    where: { id: { in: candidateIds }, tenantId, role: { name: { in: ["ADMIN", "GESTOR", "OPERACIONAL"] } } },
    select: { id: true },
  });
  if (staffInTenant.length === 0) return;

  await prisma.processCommentMention.createMany({
    data: staffInTenant.map((u) => ({ commentId, mentionedUserId: u.id })),
  });
}

export async function addProcessComment(
  processId: string,
  body: string,
  mentionedUserIds: string[] = [],
  clientVisible = false
) {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) {
    throw new Error("Você não tem acesso a este módulo.");
  }
  if (!body.trim()) throw new Error("Escreva um comentário.");

  const process = await prisma.process.findFirst({ where: { id: processId, tenantId: user.tenantId } });
  if (!process) throw new Error("Tarefa não encontrada.");

  // Comentário da equipe nasce interno; só aparece no portal se marcado como visível ao cliente.
  const comment = await prisma.processComment.create({
    data: { processId, authorId: user.id, body: body.trim(), clientVisible },
  });
  await createCommentMentions(comment.id, user.id, mentionedUserIds, user.tenantId);

  revalidatePath(`/processos/${processId}`);
  revalidatePath(`/portal/processos/${processId}`);
}

/** Cliente comentando no próprio processo, pelo Portal — cliente não pode
 * mencionar ninguém (fora de escopo), mas o parâmetro existe pra manter a
 * mesma assinatura do componente compartilhado com o lado staff. */
export async function clientAddProcessComment(processId: string, body: string, _mentionedUserIds: string[] = []) {
  const user = await getCurrentUser();
  if (!user || user.role !== "CLIENTE" || !user.clientId) throw new Error("Acesso negado.");
  if (!body.trim()) throw new Error("Escreva um comentário.");

  const process = await prisma.process.findFirst({ where: { id: processId, clientId: user.clientId } });
  if (!process) throw new Error("Tarefa não encontrada.");

  await prisma.processComment.create({ data: { processId, authorId: user.id, body: body.trim(), clientVisible: true } });

  revalidatePath(`/portal/processos/${processId}`);
  revalidatePath(`/processos/${processId}`);
}

// --- Categorias (tipos de serviço): criadas na hora, sem módulo próprio ---

/** Cria o tipo de solicitação na área de trabalho (ou devolve o que já existe nela com o mesmo nome, sem diferenciar maiúsculas). */
export async function createCategory(name: string, workspaceId: string): Promise<{ id: string; name: string }> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) {
    throw new Error("Você não tem acesso a este módulo.");
  }
  const clean = name.trim();
  if (clean.length < 2) throw new Error("Informe o nome do tipo.");
  const workspace = await prisma.workspace.findFirst({ where: { id: workspaceId, tenantId: user.tenantId }, select: { id: true } });
  if (!workspace) throw new Error("Área de trabalho não encontrada.");

  const existing = await prisma.serviceType.findFirst({
    where: { tenantId: user.tenantId, workspaceId: workspace.id, name: { equals: clean, mode: "insensitive" } },
    select: { id: true, name: true },
  });
  if (existing) return existing;

  const created = await prisma.serviceType.create({
    data: { tenantId: user.tenantId, workspaceId: workspace.id, name: clean, active: true },
    select: { id: true, name: true },
  });
  revalidatePath("/processos");
  return created;
}

/** Define os tipos de solicitação (etiquetas) da tarefa. O primeiro é o principal. */
export async function setProcessServiceTypes(processId: string, serviceTypeIds: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireInfoAccess(processId);
  const ids = Array.from(new Set(serviceTypeIds));
  if (ids.length === 0) return { ok: false, error: "A tarefa precisa ter pelo menos um tipo de solicitação." };
  if (ids.length > 10) return { ok: false, error: "No máximo 10 tipos por tarefa." };
  const task = await prisma.process.findFirst({ where: { id: processId, tenantId: user.tenantId }, select: { workspaceId: true } });
  if (!task) return { ok: false, error: "Tarefa não encontrada. Atualize a página." };
  // Só valem os tipos da área de trabalho da tarefa.
  const found = await prisma.serviceType.findMany({ where: { id: { in: ids }, tenantId: user.tenantId, workspaceId: task.workspaceId }, select: { id: true } });
  if (found.length !== ids.length) return { ok: false, error: "Tipo de solicitação não encontrado nesta área de trabalho. Atualize a página." };

  await prisma.$transaction([
    prisma.processServiceType.deleteMany({ where: { processId } }),
    prisma.processServiceType.createMany({ data: ids.map((serviceTypeId) => ({ processId, serviceTypeId })) }),
    prisma.process.update({ where: { id: processId }, data: { serviceTypeId: ids[0] } }),
  ]);
  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
  return { ok: true };
}

// --- Aba "Informações": campos livres só da equipe ---

async function requireInfoAccess(processId: string) {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) {
    throw new Error("Você não tem acesso a este módulo.");
  }
  const process = await prisma.process.findFirst({
    where: { id: processId, tenantId: user.tenantId },
    select: { id: true, assignees: { select: { userId: true } } },
  });
  if (!process) throw new Error("Tarefa não encontrada.");
  if (user.role === "OPERACIONAL" && !process.assignees.some((a) => a.userId === user.id)) {
    throw new Error("Você não é responsável por esta tarefa.");
  }
  return user;
}

/** Apaga um comentário da tarefa. Administrador e gestor apagam qualquer um (inclusive do cliente);
 * o operacional só os que ele mesmo escreveu. */
export async function deleteProcessComment(commentId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) {
    return { ok: false, error: "Você não tem acesso a este módulo." };
  }
  const comment = await prisma.processComment.findFirst({
    where: { id: commentId, process: { tenantId: user.tenantId } },
    select: { id: true, processId: true, authorId: true, body: true, process: { select: { number: true } }, author: { select: { name: true } } },
  });
  if (!comment) return { ok: false, error: "Comentário não encontrado. Atualize a página." };
  if (user.role === "OPERACIONAL" && comment.authorId !== user.id) {
    return { ok: false, error: "Você só pode apagar os seus próprios comentários." };
  }

  await prisma.processComment.delete({ where: { id: commentId } });

  const excerpt = excerptOf(comment.body, 80);
  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.comment_deleted",
    entityType: "process",
    entityId: comment.processId,
    description: `Comentário de ${comment.author.name} apagado da tarefa #${comment.process.number}: "${excerpt}".`,
  });
  revalidatePath(`/processos/${comment.processId}`);
  revalidatePath(`/portal/processos/${comment.processId}`);
  revalidatePath("/processos");
  revalidatePath("/dashboard");
  return { ok: true };
}

/** Equipe decide se um comentário aparece (ou não) para o cliente no portal. */
export async function setCommentClientVisible(commentId: string, visible: boolean) {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) {
    throw new Error("Você não tem acesso a este módulo.");
  }
  const comment = await prisma.processComment.findFirst({
    where: { id: commentId, process: { tenantId: user.tenantId } },
    select: { id: true, processId: true, author: { select: { role: { select: { name: true } } } } },
  });
  if (!comment) throw new Error("Comentário não encontrado.");
  if (comment.author.role.name === "CLIENTE") throw new Error("Comentários do cliente são sempre visíveis a ele.");

  await prisma.processComment.update({ where: { id: commentId }, data: { clientVisible: visible } });
  revalidatePath(`/processos/${comment.processId}`);
  revalidatePath(`/portal/processos/${comment.processId}`);
}

/** Chamado ao abrir a tela do processo — marca os comentários e as menções
 * como vistos por esse membro da equipe, pra não continuar aparecendo como
 * "não lido". */
export async function markCommentsRead(processId: string) {
  const user = await getCurrentUser();
  if (!user || user.role === "CLIENTE") return;

  const process = await prisma.process.findFirst({ where: { id: processId, tenantId: user.tenantId } });
  if (!process) return;

  await prisma.$transaction([
    prisma.processCommentRead.upsert({
      where: { processId_userId: { processId, userId: user.id } },
      create: { processId, userId: user.id, lastReadAt: new Date() },
      update: { lastReadAt: new Date() },
    }),
    prisma.processCommentMention.updateMany({
      where: { mentionedUserId: user.id, readAt: null, comment: { processId } },
      data: { readAt: new Date() },
    }),
    // Abrir a tarefa também dá como lido o aviso de "pedido novo de cliente" (sino e selo da Área de Trabalho).
    ...(process.requestedByClient
      ? [
          prisma.processRequestRead.upsert({
            where: { processId_userId: { processId, userId: user.id } },
            create: { processId, userId: user.id },
            update: {},
          }),
        ]
      : []),
  ]);
  if (process.requestedByClient) revalidatePath("/", "layout"); // atualiza o sino e o selo do menu
}

// --- "Estou aqui" (presença manual, evita duplicar trabalho na equipe) ---

async function requirePresenceAccess(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) {
    throw new Error("Você não tem acesso a este módulo.");
  }
  return user;
}

/** Marca (ou renova) que o usuário está trabalhando neste processo agora —
 * chamado ao clicar "Estou aqui" e, enquanto ativo, a cada heartbeat. */
export async function markPresence(processId: string) {
  const user = await requirePresenceAccess();
  const process = await prisma.process.findFirst({ where: { id: processId, tenantId: user.tenantId } });
  if (!process) throw new Error("Tarefa não encontrada.");

  await prisma.processPresence.upsert({
    where: { processId_userId: { processId, userId: user.id } },
    create: { processId, userId: user.id, lastSeenAt: new Date() },
    update: { lastSeenAt: new Date() },
  });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
}

/** Sai explicitamente ("Não estou mais aqui") — sem isso, a marca só some
 * sozinha depois de PRESENCE_EXPIRY_MINUTES sem heartbeat. */
export async function clearPresence(processId: string) {
  const user = await requirePresenceAccess();

  await prisma.processPresence.deleteMany({ where: { processId, userId: user.id } });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
}

// --- Impedimentos (bloqueio interno da equipe — não aparece no portal) ---

async function requireImpedimentAccess(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) {
    throw new Error("Você não tem acesso a este módulo.");
  }
  return user;
}

export async function addImpediment(processId: string, title: string) {
  const user = await requireImpedimentAccess();
  if (!title.trim()) throw new Error("Descreva o impedimento.");

  const process = await prisma.process.findFirst({ where: { id: processId, tenantId: user.tenantId } });
  if (!process) throw new Error("Tarefa não encontrada.");

  await prisma.processImpediment.create({ data: { processId, title: title.trim(), createdById: user.id } });

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "process.impediment_add",
    entityType: "process",
    entityId: processId,
    description: `Impedimento registrado na tarefa #${process.number}: "${title.trim()}".`,
  });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
}

async function loadImpedimentForWrite(processId: string, impedimentId: string, tenantId: string) {
  const impediment = await prisma.processImpediment.findFirst({
    where: { id: impedimentId, processId, process: { tenantId } },
  });
  if (!impediment) throw new Error("Impedimento não encontrado.");
  return impediment;
}

export async function resolveImpediment(processId: string, impedimentId: string) {
  const user = await requireImpedimentAccess();
  await loadImpedimentForWrite(processId, impedimentId, user.tenantId);

  await prisma.processImpediment.update({
    where: { id: impedimentId },
    data: { resolvedAt: new Date(), resolvedById: user.id },
  });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
}

export async function reopenImpediment(processId: string, impedimentId: string) {
  const user = await requireImpedimentAccess();
  await loadImpedimentForWrite(processId, impedimentId, user.tenantId);

  await prisma.processImpediment.update({
    where: { id: impedimentId },
    data: { resolvedAt: null, resolvedById: null },
  });

  revalidatePath(`/processos/${processId}`);
  revalidatePath("/processos");
}

// --- Entregáveis (texto, link ou arquivo já enviado) com aprovação do cliente ---

export type DeliverableInput = {
  type: "TEXTO" | "LINK" | "ARQUIVO";
  title: string;
  content?: string;
  url?: string;
  documentId?: string;
};

export async function addDeliverable(processId: string, input: DeliverableInput) {
  const user = await requireStaff();
  const process = await prisma.process.findFirst({ where: { id: processId, tenantId: user.tenantId } });
  if (!process) throw new Error("Tarefa não encontrada.");

  if (input.type === "LINK" && !input.url?.trim()) throw new Error("Informe o link do entregável.");
  if (input.type === "TEXTO" && !input.content?.trim()) throw new Error("Informe o conteúdo do entregável.");
  let title = input.title.trim();
  if (input.type === "ARQUIVO") {
    if (!input.documentId) throw new Error("Selecione um arquivo já enviado nesta tarefa.");
    const doc = await prisma.document.findFirst({ where: { id: input.documentId, processId } });
    if (!doc) throw new Error("Arquivo não encontrado nesta tarefa.");
    if (!title) title = doc.name;
  }
  // Título é opcional: sem ele usa o link ou o começo do texto.
  if (!title && input.type === "LINK") title = input.url!.trim();
  if (!title && input.type === "TEXTO") title = input.content!.trim().slice(0, 60);

  await prisma.processDeliverable.create({
    data: {
      processId,
      type: input.type,
      title,
      content: input.content?.trim() || null,
      url: input.url?.trim() || null,
      documentId: input.documentId || null,
      createdById: user.id,
    },
  });

  revalidatePath(`/processos/${processId}`);
  revalidatePath(`/portal/processos/${processId}`);
}

export async function deleteDeliverable(processId: string, deliverableId: string) {
  const user = await requireStaff();
  const deliverable = await prisma.processDeliverable.findFirst({
    where: { id: deliverableId, processId, process: { tenantId: user.tenantId } },
  });
  if (!deliverable) throw new Error("Entregável não encontrado.");

  await prisma.processDeliverable.delete({ where: { id: deliverableId } });

  revalidatePath(`/processos/${processId}`);
  revalidatePath(`/portal/processos/${processId}`);
}

/** Cliente aprova/recusa um entregável pelo portal — só enquanto estiver pendente. */
export async function respondDeliverable(processId: string, deliverableId: string, approved: boolean, note: string) {
  const user = await getCurrentUser();
  if (!user || user.role !== "CLIENTE" || !user.clientId) throw new Error("Acesso negado.");

  const portalSettings = await prisma.clientPortalSettings.findUnique({ where: { clientId: user.clientId }, select: { allowApprovals: true } });
  if (portalSettings && !portalSettings.allowApprovals) throw new Error("Seu portal não permite aprovar entregas. Fale com a Terceirizei pelo chat.");

  const deliverable = await prisma.processDeliverable.findFirst({
    where: { id: deliverableId, processId, process: { clientId: user.clientId } },
    include: {
      process: {
        select: { number: true, assignees: { select: { user: { select: { email: true } } } } },
      },
    },
  });
  if (!deliverable) throw new Error("Entregável não encontrado.");
  if (deliverable.approvalStatus !== "PENDENTE") throw new Error("Este entregável já foi respondido.");

  await prisma.processDeliverable.update({
    where: { id: deliverableId },
    data: { approvalStatus: approved ? "APROVADO" : "RECUSADO", approvalNote: note.trim() || null },
  });

  revalidatePath(`/portal/processos/${processId}`);
  revalidatePath(`/processos/${processId}`);

  const { subject, html } = deliverableRespondedEmail({
    processId,
    processNumber: deliverable.process.number,
    deliverableTitle: deliverable.title,
    approved,
    note: note.trim() || null,
  });
  for (const assignee of deliverable.process.assignees) {
    await sendEmail({ to: assignee.user.email, subject, html });
  }
}
