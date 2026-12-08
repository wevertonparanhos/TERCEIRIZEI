import Link from "next/link";
import { prisma } from "@terceirizei/db";
import { getCurrentUser } from "@/lib/rbac";
import { IntakeLinkCard } from "@/modules/intake/intake-link-card";
import { INTAKE_KIND_LABELS, parseIntake, summarizeIntake, type IntakeKind } from "@/modules/intake/schema";

const NEW_DAYS = 7;
const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

export default async function PortalFormularioPage() {
  const user = await getCurrentUser();
  if (!user || !user.clientId) return null;

  const [settings, client, submissions] = await Promise.all([
    prisma.clientPortalSettings.findUnique({ where: { clientId: user.clientId }, select: { intakeEnabled: true, intakeToken: true } }),
    prisma.client.findFirst({ where: { id: user.clientId, tenantId: user.tenantId }, select: { email: true } }),
    prisma.intakeSubmission.findMany({
      where: { clientId: user.clientId, tenantId: user.tenantId, finalizedAt: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  // arquivos anexados por cada envio (da mesma tarefa, entre o início e o fim do envio)
  const processIds = submissions.map((x) => x.processId).filter((x): x is string => !!x);
  const [processes, documents] = processIds.length
    ? await Promise.all([
        prisma.process.findMany({ where: { id: { in: processIds }, clientId: user.clientId }, select: { id: true, number: true } }),
        prisma.document.findMany({ where: { processId: { in: processIds }, clientId: user.clientId }, select: { processId: true, name: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      ])
    : [[], []];
  const numberOf = new Map(processes.map((p) => [p.id, p.number]));
  const now = Date.now();

  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-8">
      <h1 className="text-2xl font-bold text-ink">Meu formulário</h1>
      <p className="mt-1 text-sm text-muted">
        Um link exclusivo seu para os seus clientes fazerem pedidos: abertura, alteração, baixa de empresa, renovação de alvarás ou solicitações diversas. Eles preenchem e anexam os documentos; a Terceirizei recebe tudo pronto e você é avisado por e-mail.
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

      <h2 className="mt-10 text-lg font-bold text-ink">Pedidos recebidos pelo formulário</h2>
      <p className="mt-1 text-sm text-muted">
        Veja o que cada cliente seu informou e confira se está correto — nem todo cliente sabe o que é CNAE ou qual objeto social usar. Se algo precisar ser corrigido, avise a nossa equipe pelo WhatsApp ou pelo chat.
      </p>

      {submissions.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-border/70 bg-surface p-6 text-center text-sm text-muted shadow-sm">Nenhum pedido recebido ainda. Quando um cliente seu preencher o formulário, ele aparece aqui.</p>
      ) : (
        <div className="mt-4 space-y-3">
          {submissions.map((sub) => {
            const parsed = parseIntake(sub.payload);
            const summary = parsed.success ? summarizeIntake(parsed.data) : null;
            const isNew = now - sub.createdAt.getTime() < NEW_DAYS * 24 * 3600 * 1000;
            const files = documents.filter(
              (d) => d.processId === sub.processId && d.createdAt >= sub.createdAt && (!sub.finalizedAt || d.createdAt <= new Date(sub.finalizedAt.getTime() + 60_000))
            );
            const number = sub.processId ? numberOf.get(sub.processId) : undefined;
            return (
              <details key={sub.id} open={isNew} className="rounded-2xl border border-border/70 bg-surface p-5 shadow-sm">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                  <span className="font-bold text-ink">{summary?.title ?? INTAKE_KIND_LABELS[sub.kind as IntakeKind] ?? sub.kind}</span>
                  {isNew && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">Novo</span>}
                  <span className="text-xs text-muted-soft">{fmt.format(sub.createdAt)}</span>
                </summary>
                <div className="mt-4 space-y-4 text-sm">
                  {summary ? (
                    summary.sections.map((sec) => (
                      <div key={sec.heading}>
                        <p className="font-semibold text-ink">{sec.heading}</p>
                        <dl className="mt-1 space-y-1">
                          {sec.rows.map(([label, value], i) =>
                            label ? (
                              <div key={i} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                                <dt className="shrink-0 text-muted sm:w-52">{label}</dt>
                                <dd className="whitespace-pre-line text-ink">{value}</dd>
                              </div>
                            ) : (
                              <p key={i} className="whitespace-pre-line text-ink">{value}</p>
                            )
                          )}
                        </dl>
                      </div>
                    ))
                  ) : (
                    <p className="text-muted">Não foi possível exibir os dados deste envio.</p>
                  )}
                  {files.length > 0 && (
                    <div>
                      <p className="font-semibold text-ink">Arquivos anexados</p>
                      <ul className="mt-1 list-disc pl-5 text-ink">
                        {files.map((f, i) => (
                          <li key={i}>{f.name}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {sub.processId && number !== undefined && (
                    <Link href={`/portal/processos/${sub.processId}`} className="inline-block text-sm font-medium text-accent hover:underline">
                      Acompanhar a tarefa #{number}
                    </Link>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}
