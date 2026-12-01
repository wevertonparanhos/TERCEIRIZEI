"use server";

import { revalidatePath } from "next/cache";
import { Prisma, prisma } from "@terceirizei/db";
import { getCurrentUser, type CurrentUser } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { provisionInvitedUser, generateAccessLink } from "@/lib/invite-user";
import { sendEmail } from "@/lib/email";
import { portalAccessEmail } from "@/lib/email-templates";
import {
  clientSchema,
  clientContactSchema,
  companySchema,
  type ClientInput,
  type ClientContactInput,
  type CompanyInput,
} from "@/lib/validations/client";

// A conexão do Prisma usa a role postgres (bypassa RLS) — o tenant_id explícito em
// todo where/data abaixo é a real fronteira de isolamento nesta camada, não a RLS.
async function requireWriteAccess(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR"].includes(user.role)) {
    throw new Error("Você não tem permissão para esta ação.");
  }
  return user;
}

/** Traduz violação de unique constraint (P2002) em mensagem amigável; relança o resto. */
function rethrowFriendly(err: unknown, duplicateMessage: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new Error(duplicateMessage);
  }
  throw err;
}

export async function createClient(input: ClientInput) {
  const user = await requireWriteAccess();
  const data = clientSchema.parse(input);

  let client;
  try {
    client = await prisma.client.create({
      data: {
        tenantId: user.tenantId,
        name: data.name,
        fantasyName: data.fantasyName || null,
        type: data.type,
        doc: data.doc ? data.doc.replace(/\D/g, "") : null,
        email: data.email || null,
        phone: data.phone || null,
        whatsapp: data.whatsapp || null,
        address: data.address || null,
        zipCode: data.zipCode || null,
        city: data.city || null,
        state: data.state || null,
        notes: data.notes || null,
        status: data.status,
        ownerUserId: data.ownerUserId || null,
      },
    });
  } catch (err) {
    rethrowFriendly(err, "Já existe um cliente cadastrado com este CPF/CNPJ ou e-mail.");
  }

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "client.create",
    entityType: "client",
    entityId: client.id,
    description: `Cliente "${client.name}" cadastrado.`,
  });

  revalidatePath("/clientes");
  return { id: client.id };
}

export async function updateClient(clientId: string, input: ClientInput) {
  const user = await requireWriteAccess();
  const data = clientSchema.parse(input);

  let result;
  try {
    result = await prisma.client.updateMany({
      where: { id: clientId, tenantId: user.tenantId },
      data: {
        name: data.name,
        fantasyName: data.fantasyName || null,
        type: data.type,
        doc: data.doc ? data.doc.replace(/\D/g, "") : null,
        email: data.email || null,
        phone: data.phone || null,
        whatsapp: data.whatsapp || null,
        address: data.address || null,
        zipCode: data.zipCode || null,
        city: data.city || null,
        state: data.state || null,
        notes: data.notes || null,
        status: data.status,
        ownerUserId: data.ownerUserId || null,
      },
    });
  } catch (err) {
    rethrowFriendly(err, "Já existe um cliente cadastrado com este CPF/CNPJ ou e-mail.");
  }

  if (result.count === 0) throw new Error("Cliente não encontrado.");

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "client.update",
    entityType: "client",
    entityId: clientId,
    description: `Cliente "${data.name}" atualizado.`,
    metadata: { status: data.status },
  });

  revalidatePath(`/clientes/${clientId}`);
  revalidatePath("/clientes");
}

export type DeleteClientResult = { ok: true } | { ok: false; error: string };

/** Excluir cliente de vez (administrador/gestor). Só cliente sem histórico: se tem tarefas (mesmo arquivadas),
 * faturas, documentos, propostas, licenças, tarefas recorrentes, pedidos do portal ou acesso ao portal, a
 * exclusão é bloqueada com o motivo — nesses casos o caminho é marcar como Inativo. Contatos, empresas,
 * etiquetas, anotações e conversas do cliente vão junto. */
export async function deleteClient(clientId: string): Promise<DeleteClientResult> {
  try {
    const user = await requireWriteAccess();
    const client = await prisma.client.findFirst({ where: { id: clientId, tenantId: user.tenantId }, select: { id: true, name: true } });
    if (!client) return { ok: false, error: "Cliente não encontrado." };

    const where = { clientId, tenantId: user.tenantId };
    const [tasks, invoices, documents, docRequests, proposals, licenses, recurring, portalRequests, portalUsers] = await Promise.all([
      prisma.process.count({ where }),
      prisma.invoice.count({ where }),
      prisma.document.count({ where }),
      prisma.documentRequest.count({ where }),
      prisma.proposal.count({ where }),
      prisma.licenseDocument.count({ where }),
      prisma.recurringTask.count({ where }),
      prisma.portalRequest.count({ where }),
      prisma.user.count({ where: { clientId, tenantId: user.tenantId } }),
    ]);

    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const blockers = [
      tasks && plural(tasks, "tarefa", "tarefas"),
      invoices && plural(invoices, "fatura", "faturas"),
      documents && plural(documents, "documento", "documentos"),
      docRequests && plural(docRequests, "pedido de documento", "pedidos de documento"),
      proposals && plural(proposals, "proposta", "propostas"),
      licenses && plural(licenses, "licença/certidão", "licenças/certidões"),
      recurring && plural(recurring, "tarefa recorrente", "tarefas recorrentes"),
      portalRequests && plural(portalRequests, "pedido do portal", "pedidos do portal"),
      portalUsers && plural(portalUsers, "acesso ao portal", "acessos ao portal"),
    ].filter(Boolean);
    if (blockers.length > 0) {
      return {
        ok: false,
        error: `Não dá para excluir: este cliente tem ${blockers.join(", ")}. Para tirá-lo da lista sem perder o histórico, mude o status para Inativo.`,
      };
    }

    await prisma.client.delete({ where: { id: clientId } });
    await logAudit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "client.delete",
      entityType: "client",
      entityId: clientId,
      description: `Cliente "${client.name}" excluído.`,
    });
    revalidatePath("/clientes");
    return { ok: true };
  } catch (err) {
    console.error("[clientes] excluir falhou:", err);
    return { ok: false, error: "Não foi possível excluir o cliente. Se ele já foi usado no sistema, mude o status para Inativo." };
  }
}

export async function addClientContact(clientId: string, input: ClientContactInput) {
  const user = await requireWriteAccess();
  const data = clientContactSchema.parse(input);

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: user.tenantId },
    select: { id: true },
  });
  if (!client) throw new Error("Cliente não encontrado.");

  await prisma.clientContact.create({
    data: {
      clientId,
      name: data.name,
      role: data.role,
      email: data.email || null,
      phone: data.phone || null,
    },
  });

  revalidatePath(`/clientes/${clientId}`);
}

export async function deleteClientContact(clientId: string, contactId: string) {
  const user = await requireWriteAccess();

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: user.tenantId },
    select: { id: true },
  });
  if (!client) throw new Error("Cliente não encontrado.");

  await prisma.clientContact.delete({ where: { id: contactId, clientId } });
  revalidatePath(`/clientes/${clientId}`);
}

export async function addCompany(clientId: string, input: CompanyInput) {
  const user = await requireWriteAccess();
  const data = companySchema.parse(input);

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: user.tenantId },
    select: { id: true },
  });
  if (!client) throw new Error("Cliente não encontrado.");

  try {
    await prisma.company.create({
      data: {
        tenantId: user.tenantId,
        clientId,
        cnpj: data.cnpj.replace(/\D/g, ""),
        razaoSocial: data.razaoSocial,
        nomeFantasia: data.nomeFantasia || null,
        inscricaoEstadual: data.inscricaoEstadual || null,
        inscricaoMunicipal: data.inscricaoMunicipal || null,
        cnae: data.cnae || null,
        naturezaJuridica: data.naturezaJuridica || null,
        regimeTributario: data.regimeTributario || null,
        address: data.address || null,
        city: data.city || null,
        state: data.state || null,
        openedAt: data.openedAt ? new Date(data.openedAt) : null,
        status: data.status,
        notes: data.notes || null,
      },
    });
  } catch (err) {
    rethrowFriendly(err, "Já existe uma empresa cadastrada com este CNPJ.");
  }

  revalidatePath(`/clientes/${clientId}`);
}

export async function deleteCompany(clientId: string, companyId: string) {
  const user = await requireWriteAccess();

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: user.tenantId },
    select: { id: true },
  });
  if (!client) throw new Error("Cliente não encontrado.");

  await prisma.company.delete({ where: { id: companyId, clientId } });
  revalidatePath(`/clientes/${clientId}`);
}

/** Convida o cliente para o Portal — cria um login CLIENTE vinculado a este
 * registro e gera um link pra ele definir a própria senha. */
export async function inviteClientToPortal(clientId: string, email: string) {
  const user = await requireWriteAccess();

  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId: user.tenantId } });
  if (!client) throw new Error("Cliente não encontrado.");

  const alreadyLinked = await prisma.user.findFirst({ where: { clientId }, select: { id: true } });
  if (alreadyLinked) throw new Error("Este cliente já tem acesso ao Portal.");

  const existingEmail = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existingEmail) throw new Error("Já existe um usuário com este e-mail.");

  const role = await prisma.role.findUnique({ where: { name: "CLIENTE" } });
  if (!role) throw new Error("Papel CLIENTE não configurado.");

  const inviteLink = await provisionInvitedUser({
    email,
    name: client.name,
    tenantId: user.tenantId,
    roleId: role.id,
  });

  const newUser = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (newUser) {
    await prisma.user.update({ where: { id: newUser.id }, data: { clientId } });
  }

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "client.invite_portal",
    entityType: "client",
    entityId: clientId,
    description: `Acesso ao Portal criado para "${client.name}" (${email}).`,
  });

  revalidatePath(`/clientes/${clientId}`);
  revalidatePath("/clientes/portal");
  return { inviteLink };
}

/**
 * Gera um link novo de acesso para o cliente do Portal e, se pedido, envia por e-mail.
 * "invite" = reenviar o convite; "reset" = redefinir a senha. O link volta sempre, para a equipe
 * poder copiar e mandar pelo WhatsApp quando o e-mail não chega.
 */
export async function sendPortalAccessLink(clientId: string, mode: "invite" | "reset", byEmail: boolean) {
  const user = await requireWriteAccess();

  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId: user.tenantId }, select: { id: true, name: true } });
  if (!client) throw new Error("Cliente não encontrado.");
  const portalUser = await prisma.user.findFirst({ where: { clientId, tenantId: user.tenantId }, select: { id: true, email: true, active: true } });
  if (!portalUser) throw new Error("Este cliente ainda não tem acesso ao portal. Crie o acesso primeiro.");
  if (!portalUser.active) throw new Error("O acesso deste cliente está desativado. Reative antes de enviar o link.");

  const link = await generateAccessLink(portalUser.email);

  let emailed = false;
  if (byEmail) {
    const { subject, html } = portalAccessEmail({ clientName: client.name, link, mode });
    emailed = await sendEmail({ to: portalUser.email, subject, html });
  }

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: mode === "invite" ? "client.resend_portal_invite" : "client.reset_portal_password",
    entityType: "user",
    entityId: portalUser.id,
    description: `${mode === "invite" ? "Convite do Portal reenviado" : "Link de redefinição de senha gerado"} para ${portalUser.email}${byEmail ? (emailed ? " (e-mail enviado)" : " (e-mail não enviado)") : ""}.`,
  });

  return { link, email: portalUser.email, emailed };
}

/** Bloqueia o login de um usuário do Portal sem apagar o vínculo — pode ser
 * reativado depois com a mesma senha. */
export async function deactivateClientPortalAccess(userId: string) {
  const user = await requireWriteAccess();

  const result = await prisma.user.updateMany({
    where: { id: userId, tenantId: user.tenantId, clientId: { not: null } },
    data: { active: false },
  });
  if (result.count === 0) throw new Error("Usuário do Portal não encontrado.");

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "client.deactivate_portal",
    entityType: "user",
    entityId: userId,
    description: "Acesso ao Portal desativado.",
  });

  revalidatePath("/clientes/portal");
}

export async function reactivateClientPortalAccess(userId: string) {
  const user = await requireWriteAccess();

  const result = await prisma.user.updateMany({
    where: { id: userId, tenantId: user.tenantId, clientId: { not: null } },
    data: { active: true },
  });
  if (result.count === 0) throw new Error("Usuário do Portal não encontrado.");

  await logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "client.reactivate_portal",
    entityType: "user",
    entityId: userId,
    description: "Acesso ao Portal reativado.",
  });

  revalidatePath("/clientes/portal");
}
