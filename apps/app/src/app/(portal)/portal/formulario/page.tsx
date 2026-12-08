import { prisma } from "@terceirizei/db";
import { getCurrentUser } from "@/lib/rbac";
import { IntakeLinkCard } from "@/modules/intake/intake-link-card";

export default async function PortalFormularioPage() {
  const user = await getCurrentUser();
  if (!user || !user.clientId) return null;

  const [settings, client] = await Promise.all([
    prisma.clientPortalSettings.findUnique({ where: { clientId: user.clientId }, select: { intakeEnabled: true, intakeToken: true } }),
    prisma.client.findFirst({ where: { id: user.clientId, tenantId: user.tenantId }, select: { email: true } }),
  ]);

  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-8">
      <h1 className="text-2xl font-bold text-ink">Meu formulário</h1>
      <p className="mt-1 text-sm text-muted">
        Um link exclusivo seu para os seus clientes pedirem abertura, alteração ou baixa de empresa. Eles preenchem e anexam os documentos; a Terceirizei recebe tudo pronto e você é avisado por e-mail.
      </p>
      <div className="mt-6 rounded-2xl border border-border/70 bg-surface p-6 shadow-sm">
        <IntakeLinkCard
          clientId={user.clientId}
          enabled={settings?.intakeEnabled ?? false}
          token={settings?.intakeToken ?? null}
          canManage={false}
          hasRecipient={!!client?.email || !!user.email}
        />
      </div>
    </div>
  );
}
