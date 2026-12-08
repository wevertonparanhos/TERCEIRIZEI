import "server-only";
import { prisma } from "@terceirizei/db";

export const LINK_OFF = "Este link não está mais disponível. Peça um novo link a quem enviou este formulário.";

export async function resolveLink(token: string) {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const settings = await prisma.clientPortalSettings.findUnique({
    where: { intakeToken: token },
    select: { clientId: true, tenantId: true, intakeEnabled: true, client: { select: { id: true, name: true, email: true } } },
  });
  if (!settings || !settings.intakeEnabled) return null;
  return settings;
}


/** Dados já validados para a tela pública (nome do cliente de quem é o link). Sem o token certo, não devolve nada. */
export async function getIntakeLinkInfo(token: string) {
  const link = await resolveLink(token);
  if (!link) return null;
  const portal = await prisma.clientPortalSettings.findUnique({ where: { clientId: link.clientId }, select: { accentColor: true, welcomeMessage: true } });
  return { clientName: link.client.name, accentColor: portal?.accentColor ?? null, welcomeMessage: portal?.welcomeMessage ?? null };
}

