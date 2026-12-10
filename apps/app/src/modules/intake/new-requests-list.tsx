import Link from "next/link";
import { ChevronRight, Inbox } from "lucide-react";
import { relativeTime } from "@/modules/activity/format";
import type { NewClientRequests } from "@/modules/intake/new-requests";

/** Lista de pedidos novos de clientes ainda não iniciados (Hoje e Atividades). Não mostra nada se não houver. */
export function NewRequestsList({ requests }: { requests: NewClientRequests }) {
  if (requests.count === 0) return null;
  return (
    <section className="rounded-2xl border border-amber-300/60 bg-amber-50/60 p-4 shadow-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <div className="flex items-center gap-2">
        <Inbox className="h-4 w-4 text-amber-700 dark:text-amber-400" />
        <h2 className="text-base font-semibold text-ink">
          Novos pedidos de clientes <span className="font-normal text-muted-soft">({requests.count})</span>
        </h2>
      </div>
      <p className="mt-0.5 text-xs text-muted">Chegaram pelo link do formulário ou pelo portal e ainda estão em “Não Iniciadas”. Saem desta lista quando a tarefa é iniciada.</p>
      <ul className="mt-3 space-y-2">
        {requests.items.map((r) => (
          <li key={r.id}>
            <Link
              href={`/processos/${r.id}`}
              className="flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 transition-colors hover:border-border-strong hover:bg-surface-alt/50"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">
                  {r.unread && <span className="mr-2 rounded-full bg-red-500 px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase text-white">novo</span>}
                  #{r.number} — {r.title}
                </span>
                <span className="block truncate text-xs text-muted">
                  {r.clientName} · {relativeTime(r.createdAt)}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 flex-none text-muted-soft" />
            </Link>
          </li>
        ))}
      </ul>
      {requests.count > requests.items.length && (
        <p className="mt-2 text-xs text-muted">e mais {requests.count - requests.items.length} na Área de Trabalho, coluna “Não Iniciadas”.</p>
      )}
    </section>
  );
}
