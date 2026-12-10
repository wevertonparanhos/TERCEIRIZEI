import { prisma } from "@terceirizei/db";
import { getCurrentUser } from "@/lib/rbac";
import { PortalNewRequest } from "@/modules/intake/portal-new-request";

export default async function PortalNovaDemandaPage() {
  const user = await getCurrentUser();
  if (!user || !user.clientId) return null;

  const settings = await prisma.clientPortalSettings.findUnique({ where: { clientId: user.clientId }, select: { allowRequests: true } });
  if (settings && !settings.allowRequests) {
    return (
      <div className="mx-auto max-w-2xl p-4 sm:p-8">
        <h1 className="text-2xl font-bold text-ink">Nova Demanda</h1>
        <p className="mt-3 rounded-2xl border border-border/70 bg-surface p-6 text-sm text-muted shadow-sm">
          Seu portal não está liberado para abrir novas demandas. Fale com a equipe da Terceirizei pelo chat.
        </p>
      </div>
    );
  }

  const client = await prisma.client.findFirst({ where: { id: user.clientId, tenantId: user.tenantId }, select: { name: true } });

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-8">
      <h1 className="text-2xl font-bold text-ink">Nova Demanda</h1>
      <p className="mt-1 text-sm text-muted">Escolha o serviço e preencha os dados — nossa equipe recebe o pedido na hora e entra em contato se precisar de algo.</p>

      <div className="mt-6">
        <PortalNewRequest clientName={client?.name ?? "a equipe"} />
      </div>
    </div>
  );
}
