"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { prisma, Prisma } from "@terceirizei/db";
import { getCurrentUser, type CurrentUser } from "@/lib/rbac";
import { sendEmail } from "@/lib/email";
import { intakeReceivedEmail } from "@/lib/email-templates";
import { resolveLink, LINK_OFF } from "@/modules/intake/link";
import { findPortalService } from "@/modules/intake/portal-services";
import { nextProcessNumber, saveServiceTypeTags } from "@/modules/processes/process-helpers";
import { storeNewDocument } from "@/modules/documents/upload";
import { ALLOWED_MIME_TYPES } from "@/lib/validations/document-upload";
import {
  INTAKE_KIND_LABELS,
  MAX_INTAKE_FILES,
  MAX_INTAKE_FILE_BYTES,
  parseIntake,
  summarizeIntake,
  summaryToHtml,
  summaryToNotes,
  type AlteracaoTipo,
  type AlvaraTipo,
  type IntakeInput,
  type IntakeKind,
} from "@/modules/intake/schema";

// A conexão do Prisma bypassa RLS — tenant_id/client_id explícitos em todo where/data são a fronteira real.
// O formulário é PÚBLICO: o token do link é a única credencial, e dele sai o cliente e o tenant (nunca do formulário).

// ---------- equipe: ligar/desligar e trocar o link ----------

async function requireManageAccess(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR"].includes(user.role)) throw new Error("Você não tem permissão para configurar o portal.");
  return user;
}

const newToken = () => randomBytes(24).toString("base64url");

/** Liga ou desliga o link do formulário deste cliente. Na primeira vez que liga, gera o link. */
export async function setIntakeLinkEnabled(clientId: string, enabled: boolean) {
  const user = await requireManageAccess();
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId: user.tenantId }, select: { id: true } });
  if (!client) throw new Error("Cliente não encontrado.");

  const current = await prisma.clientPortalSettings.findUnique({ where: { clientId }, select: { intakeToken: true } });
  const token = current?.intakeToken ?? (enabled ? newToken() : null);
  await prisma.clientPortalSettings.upsert({
    where: { clientId },
    create: { clientId, tenantId: user.tenantId, intakeEnabled: enabled, intakeToken: token },
    update: { intakeEnabled: enabled, ...(token ? { intakeToken: token } : {}) },
  });
  revalidatePath(`/clientes/${clientId}/portal`);
  revalidatePath("/portal/formulario");
}

/** Gera um link novo; o antigo deixa de funcionar na hora (use se o link vazou ou foi usado por engano). */
export async function regenerateIntakeLink(clientId: string) {
  const user = await requireManageAccess();
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId: user.tenantId }, select: { id: true } });
  if (!client) throw new Error("Cliente não encontrado.");
  await prisma.clientPortalSettings.upsert({
    where: { clientId },
    create: { clientId, tenantId: user.tenantId, intakeEnabled: true, intakeToken: newToken() },
    update: { intakeToken: newToken() },
  });
  revalidatePath(`/clientes/${clientId}/portal`);
  revalidatePath("/portal/formulario");
}

// ---------- público ----------

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const MAX_PER_HOUR = 20;
/** Tipos de solicitação que já existem na área de entrada; o que não existir é criado com o mesmo nome. */
const KIND_TAG = { ABERTURA: "ABERTURA JUNTA", BAIXA: "Baixa de empresa", SOLICITACAO: "SOLICITAÇÃO DIVERSA" } as const;
const ALVARA_TAG: Record<AlvaraTipo, string> = { FUNCIONAMENTO: "RENOVAÇÃO DE ALVARÁ DE FUNCIONAMENTO", SANITARIO: "RENOVAÇÃO DE ALVARÁ SANITÁRIO" };
const ALTERACAO_TAG: Record<AlteracaoTipo, string> = {
  ENDERECO: "ALTERAÇÃO DE ENDEREÇO",
  QUADRO_SOCIETARIO: "ALTERAÇÃO DE QSA",
  QUOTAS: "ALTERAÇÃO DE QSA",
  OBJETO_SOCIAL: "ALTERAÇÃO DE OBJETO SOCIAL",
  DADOS_SOCIOS: "ALTERAÇÃO DE DADOS CADASTRAIS",
  EMAIL_TELEFONE: "ALTERAÇÃO DE DADOS CADASTRAIS",
};

async function pickServiceTypes(tenantId: string, workspaceId: string, names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of Array.from(new Set(names))) {
    const found = await prisma.serviceType.findFirst({ where: { tenantId, workspaceId, name: { equals: name, mode: "insensitive" } }, select: { id: true } });
    const id = found?.id ?? (await prisma.serviceType.create({ data: { tenantId, workspaceId, name, active: true }, select: { id: true } })).id;
    ids.push(id);
  }
  return ids;
}

/** De quem é o envio: o cliente (e o tenant) vêm do link público ou do login do portal, nunca do formulário. */
type Ctx = {
  tenantId: string;
  clientId: string;
  clientName: string;
  clientEmail: string | null;
  /** portal: usuário logado do cliente (quem anexa e quem "move" a tarefa); link público: não informado */
  userId?: string;
  /** portal: tipo de serviço escolhido pelo cliente; vira a etiqueta principal e o início do título */
  serviceName?: string;
};

const ctxFromLink = (link: NonNullable<Awaited<ReturnType<typeof resolveLink>>>): Ctx => ({
  tenantId: link.tenantId,
  clientId: link.clientId,
  clientName: link.client.name,
  clientEmail: link.client.email,
});

/** Passo 1 (link público): confere tudo, cria a tarefa e devolve o protocolo. Os arquivos sobem depois, um por chamada. */
export async function submitIntakeForm(token: string, raw: unknown, honeypot?: string): Promise<Result<{ submissionId: string; protocol: number }>> {
  // campo-isca: robô preenche, pessoa não vê. Finge sucesso e não cria nada.
  if (honeypot && honeypot.trim()) return { ok: true, submissionId: "00000000-0000-0000-0000-000000000000", protocol: 0 };
  const link = await resolveLink(token);
  if (!link) return { ok: false, error: LINK_OFF };
  return createIntake(ctxFromLink(link), raw);
}

async function createIntake(link: Ctx, raw: unknown): Promise<Result<{ submissionId: string; protocol: number }>> {
  try {
    const parsed = parseIntake(raw);
    if (!parsed.success) return { ok: false, error: parsed.error };
    const data: IntakeInput = parsed.data;

    const recent = await prisma.intakeSubmission.count({ where: { clientId: link.clientId, createdAt: { gte: new Date(Date.now() - 3600 * 1000) } } });
    if (recent >= MAX_PER_HOUR) return { ok: false, error: "Muitos envios em pouco tempo. Tente novamente daqui a uma hora." };

    const workspace = await prisma.workspace.findFirst({ where: { tenantId: link.tenantId, archivedAt: null }, orderBy: { position: "asc" } });
    if (!workspace) return { ok: false, error: "Não foi possível registrar agora. Tente novamente mais tarde." };
    // Pedido novo é trabalho ainda não iniciado: cai em "Não Iniciadas" (se a área tiver); senão, na primeira etapa.
    const firstStage =
      (await prisma.kanbanStage.findFirst({ where: { workspaceId: workspace.id, label: { equals: "Não Iniciadas", mode: "insensitive" } } })) ??
      (await prisma.kanbanStage.findFirst({ where: { workspaceId: workspace.id }, orderBy: { position: "asc" } }));
    if (!firstStage) return { ok: false, error: "Não foi possível registrar agora. Tente novamente mais tarde." };

    const detailTags =
      data.kind === "ALTERACAO" ? data.tipos.map((t) => ALTERACAO_TAG[t]) : data.kind === "RENOVACAO_ALVARA" ? data.alvaras.map((a) => ALVARA_TAG[a]) : [KIND_TAG[data.kind]];
    // No portal o cliente escolheu o serviço: ele é a etiqueta principal (a tarefa usa a primeira); no link público vale o que foi preenchido.
    const tagNames = link.serviceName ? [link.serviceName, ...(data.kind === "ALTERACAO" || data.kind === "RENOVACAO_ALVARA" ? detailTags : [])] : detailTags;
    const serviceTypeIds = await pickServiceTypes(link.tenantId, workspace.id, tagNames);

    const summary = summarizeIntake(data);
    // título no portal: "<serviço escolhido> - <resto do título>" (ex.: "ABERTURA MEI - EMPRESA X")
    const title = link.serviceName ? `${link.serviceName} - ${summary.title.split(" - ").slice(1).join(" - ")}` : summary.title;
    const number = await nextProcessNumber(link.tenantId);
    const process = await prisma.process.create({
      data: {
        tenantId: link.tenantId,
        workspaceId: workspace.id,
        number,
        clientId: link.clientId,
        serviceTypeId: serviceTypeIds[0],
        stageId: firstStage.id,
        description: title,
        priority: "MEDIA",
        notes: summaryToNotes(summary, link.userId ? "pelo portal do cliente" : undefined),
        requestedByClient: true,
      },
    });
    await prisma.processStage.create({ data: { processId: process.id, fromStageId: null, toStageId: firstStage.id, userId: link.userId ?? null } });
    await saveServiceTypeTags(process.id, serviceTypeIds);

    const submission = await prisma.intakeSubmission.create({
      data: { tenantId: link.tenantId, clientId: link.clientId, processId: process.id, kind: data.kind, payload: data as unknown as Prisma.InputJsonValue },
    });

    revalidatePath("/processos");
    revalidatePath("/portal/processos");
    return { ok: true, submissionId: submission.id, protocol: number };
  } catch (err) {
    console.error("[intake] falha ao registrar o formulário:", err);
    return { ok: false, error: "Não foi possível enviar agora. Tente novamente em instantes." };
  }
}

/** Quem "assina" o arquivo no sistema: um usuário do portal deste cliente; se não houver, o administrador. */
async function pickUploaderId(tenantId: string, clientId: string): Promise<string | null> {
  const clientUser = await prisma.user.findFirst({ where: { tenantId, clientId, active: true }, select: { id: true } });
  if (clientUser) return clientUser.id;
  const admin = await prisma.user.findFirst({ where: { tenantId, active: true, role: { name: "ADMIN" } }, select: { id: true } });
  return admin?.id ?? null;
}

/** Passo 2 (link público): um arquivo por chamada (RG/CNH ou contrato social), anexado à tarefa criada no passo 1. */
export async function uploadIntakeFile(token: string, submissionId: string, formData: FormData): Promise<Result> {
  const link = await resolveLink(token);
  if (!link) return { ok: false, error: LINK_OFF };
  return storeIntakeFile(ctxFromLink(link), submissionId, formData);
}

async function storeIntakeFile(link: Ctx, submissionId: string, formData: FormData): Promise<Result> {
  try {
    const submission = await prisma.intakeSubmission.findFirst({ where: { id: submissionId, clientId: link.clientId, tenantId: link.tenantId } });
    if (!submission || !submission.processId) return { ok: false, error: "Envio não encontrado." };
    if (submission.finalizedAt) return { ok: false, error: "Este envio já foi concluído." };
    if (Date.now() - submission.createdAt.getTime() > 3 * 3600 * 1000) return { ok: false, error: "O prazo para anexar arquivos neste envio acabou." };
    if (submission.filesCount >= MAX_INTAKE_FILES) return { ok: false, error: "Limite de arquivos por envio atingido." };

    const file = formData.get("file") as File | null;
    if (!file || file.size === 0) return { ok: false, error: "Selecione um arquivo." };
    if (file.size > MAX_INTAKE_FILE_BYTES) return { ok: false, error: `"${file.name}" passa de 4 MB. Envie uma versão menor.` };
    if (!ALLOWED_MIME_TYPES.includes(file.type)) return { ok: false, error: `"${file.name}": envie PDF, imagem, Word ou Excel.` };

    const slot = String(formData.get("slot") ?? "");
    const label = String(formData.get("label") ?? "").trim().slice(0, 120) || file.name;
    const category =
      slot === "contrato" ? "DOCUMENTOS_SOCIETARIOS" : slot === "alvara" ? "CERTIDOES" : slot === "cnpj" || slot === "iptu" ? "DOCUMENTACAO_CADASTRAL" : slot === "outros" ? "OUTROS" : "DOCUMENTOS_PESSOAIS";

    const uploaderId = link.userId ?? (await pickUploaderId(link.tenantId, link.clientId));
    if (!uploaderId) return { ok: false, error: "Não foi possível anexar agora. Tente novamente mais tarde." };

    await storeNewDocument({ tenantId: link.tenantId, clientId: link.clientId, processId: submission.processId, uploaderId, file, name: label, category });
    await prisma.intakeSubmission.update({ where: { id: submission.id }, data: { filesCount: { increment: 1 } } });
    return { ok: true };
  } catch (err) {
    console.error("[intake] falha ao anexar arquivo:", err);
    return { ok: false, error: "Não foi possível anexar o arquivo. Tente novamente." };
  }
}

/** Passo 3 (link público): fecha o envio e avisa por e-mail a equipe e o cliente (cada falha de e-mail é só registrada). */
export async function finalizeIntake(token: string, submissionId: string): Promise<Result<{ emailed: boolean }>> {
  const link = await resolveLink(token);
  if (!link) return { ok: false, error: LINK_OFF };
  return closeIntake(ctxFromLink(link), submissionId);
}

async function closeIntake(link: Ctx, submissionId: string): Promise<Result<{ emailed: boolean }>> {
  try {
    const submission = await prisma.intakeSubmission.findFirst({ where: { id: submissionId, clientId: link.clientId, tenantId: link.tenantId } });
    if (!submission || !submission.processId) return { ok: false, error: "Envio não encontrado." };
    if (submission.finalizedAt) return { ok: true, emailed: true };

    // marca primeiro: duas chamadas ao mesmo tempo não mandam o e-mail em dobro
    const claimed = await prisma.intakeSubmission.updateMany({ where: { id: submission.id, finalizedAt: null }, data: { finalizedAt: new Date() } });
    if (claimed.count === 0) return { ok: true, emailed: true };

    const parsed = parseIntake(submission.payload);
    if (!parsed.success) return { ok: true, emailed: false };
    const data = parsed.data;
    const summary = summarizeIntake(data);

    const [process, documents, staff, portalUsers] = await Promise.all([
      prisma.process.findFirst({ where: { id: submission.processId }, select: { id: true, number: true } }),
      prisma.document.findMany({ where: { processId: submission.processId, clientId: link.clientId, createdAt: { gte: submission.createdAt } }, select: { name: true }, orderBy: { createdAt: "asc" } }),
      prisma.user.findMany({ where: { tenantId: link.tenantId, active: true, role: { name: { in: ["ADMIN", "GESTOR"] } } }, select: { email: true } }),
      prisma.user.findMany({ where: { tenantId: link.tenantId, clientId: link.clientId, active: true }, select: { email: true } }),
    ]);
    if (!process) return { ok: true, emailed: false };

    const base = {
      clientName: link.clientName,
      kindLabel: INTAKE_KIND_LABELS[data.kind],
      taskTitle: summary.title,
      processId: process.id,
      processNumber: process.number,
      summaryHtml: summaryToHtml(summary),
      files: documents.map((d) => d.name),
    };

    const clean = (list: (string | null | undefined)[]) => Array.from(new Set(list.map((e) => (e ?? "").trim().toLowerCase()).filter((e) => e.includes("@"))));
    const staffTo = clean(staff.map((u) => u.email));
    const clientTo = clean([link.clientEmail, ...portalUsers.map((u) => u.email)]).filter((e) => !staffTo.includes(e));

    const staffMail = intakeReceivedEmail({ audience: "staff", ...base });
    const clientMail = intakeReceivedEmail({ audience: "client", ...base });
    const sent = await Promise.all([
      ...staffTo.map((to) => sendEmail({ to, ...staffMail })),
      ...clientTo.map((to) => sendEmail({ to, ...clientMail })),
    ]);
    return { ok: true, emailed: sent.length > 0 && sent.every(Boolean) };
  } catch (err) {
    console.error("[intake] falha ao concluir o envio:", err);
    return { ok: false, error: "O formulário foi registrado, mas houve um problema ao concluir. A equipe já pode ver a tarefa." };
  }
}

// ---------- portal: o cliente logado usa o mesmo formulário, escolhendo o serviço ----------

async function portalCtx(serviceName: string): Promise<{ ok: true; ctx: Ctx; kind: IntakeKind } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "CLIENTE" || !user.clientId) return { ok: false, error: "Acesso negado." };
  const service = findPortalService(serviceName);
  if (!service) return { ok: false, error: "Escolha um dos serviços da lista." };
  const settings = await prisma.clientPortalSettings.findUnique({ where: { clientId: user.clientId }, select: { allowRequests: true } });
  if (settings && !settings.allowRequests) return { ok: false, error: "Seu portal não permite abrir novas demandas. Fale com a Terceirizei pelo chat." };
  const client = await prisma.client.findFirst({ where: { id: user.clientId, tenantId: user.tenantId }, select: { name: true, email: true } });
  if (!client) return { ok: false, error: "Cliente não encontrado." };
  return {
    ok: true,
    kind: service.kind,
    ctx: { tenantId: user.tenantId, clientId: user.clientId, clientName: client.name, clientEmail: client.email, userId: user.id, serviceName: service.name },
  };
}

/** Portal, passo 1: cria a tarefa direto em "Não Iniciadas" (sem caixa de revisão). */
export async function portalSubmitIntake(serviceName: string, raw: unknown): Promise<Result<{ submissionId: string; protocol: number }>> {
  const c = await portalCtx(serviceName);
  if (!c.ok) return c;
  if (!raw || typeof raw !== "object" || (raw as { kind?: unknown }).kind !== c.kind) return { ok: false, error: "O formulário não corresponde ao serviço escolhido. Escolha o serviço de novo." };
  return createIntake(c.ctx, raw);
}

/** Portal, passo 2: um arquivo por chamada. */
export async function portalUploadIntakeFile(serviceName: string, submissionId: string, formData: FormData): Promise<Result> {
  const c = await portalCtx(serviceName);
  if (!c.ok) return c;
  return storeIntakeFile(c.ctx, submissionId, formData);
}

/** Portal, passo 3: fecha o envio e avisa a equipe por e-mail. */
export async function portalFinalizeIntake(serviceName: string, submissionId: string): Promise<Result<{ emailed: boolean }>> {
  const c = await portalCtx(serviceName);
  if (!c.ok) return c;
  const result = await closeIntake(c.ctx, submissionId);
  revalidatePath("/portal/processos");
  return result;
}
