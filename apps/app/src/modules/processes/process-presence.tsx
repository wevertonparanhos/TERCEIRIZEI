"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";

const HEARTBEAT_INTERVAL_MS = 3 * 60 * 1000;

type ActiveUser = { id: string; name: string };

function othersLabel(others: ActiveUser[]): string {
  if (others.length === 1) return `${others[0].name} está trabalhando nisso agora.`;
  if (others.length === 2) return `${others[0].name} e ${others[1].name} estão trabalhando nisso agora.`;
  return `${others[0].name}, ${others[1].name} e mais ${others.length - 2} estão trabalhando nisso agora.`;
}

/** Aviso ao servidor ao fechar/recarregar a aba (uma ação de servidor não termina a tempo nesse momento). */
export function sendLeavePresence(processId: string) {
  try {
    const body = new Blob([JSON.stringify({ processId })], { type: "application/json" });
    if (!navigator.sendBeacon?.("/api/presenca", body)) {
      void fetch("/api/presenca", { method: "POST", body: JSON.stringify({ processId }), headers: { "Content-Type": "application/json" }, keepalive: true });
    }
  } catch {
    /* sem rede: a marca some sozinha em 15 minutos */
  }
}

/** "Estou aqui" automático: liga ao abrir a tarefa, renova enquanto ela está aberta e desliga ao sair
 * (trocar de tarefa, fechar o painel, mudar de tela, fechar ou recarregar a aba). */
export function useAutoPresence({
  processId,
  enabled,
  markPresence,
  clearPresence,
  onChange,
}: {
  processId: string;
  enabled: boolean;
  markPresence: (processId: string) => Promise<void>;
  clearPresence: (processId: string) => Promise<void>;
  onChange?: (present: boolean) => void;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let present = false;

    markPresence(processId)
      .then(() => {
        if (!active) {
          // saiu antes de a marca ser gravada: desfaz
          void clearPresence(processId).catch(() => {});
          return;
        }
        present = true;
        onChangeRef.current?.(true);
      })
      .catch(() => {});

    const heartbeat = setInterval(() => {
      if (present) markPresence(processId).catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);
    const onPageHide = () => {
      if (present) sendLeavePresence(processId);
    };
    window.addEventListener("pagehide", onPageHide);

    return () => {
      active = false;
      clearInterval(heartbeat);
      window.removeEventListener("pagehide", onPageHide);
      if (present) {
        present = false;
        void clearPresence(processId).catch(() => {});
      }
    };
  }, [processId, enabled, markPresence, clearPresence]);
}

export function ProcessPresence({
  processId,
  currentUserId,
  activeUsers,
  markPresence,
  clearPresence,
  autoStart = false,
  variant = "card",
}: {
  processId: string;
  currentUserId: string;
  activeUsers: ActiveUser[];
  markPresence: (processId: string) => Promise<void>;
  clearPresence: (processId: string) => Promise<void>;
  /** liga sozinho ao abrir a tarefa e desliga ao sair */
  autoStart?: boolean;
  /** "bar": faixa compacta no topo da tarefa */
  variant?: "card" | "bar";
}) {
  const router = useRouter();
  const [isPresent, setIsPresent] = useState(activeUsers.some((u) => u.id === currentUserId));
  const [busy, setBusy] = useState(false);
  // Quem clicou em "Não estou mais aqui" não é ligado de novo nesta visita.
  const [manualOff, setManualOff] = useState(false);
  const isPresentRef = useRef(isPresent);
  isPresentRef.current = isPresent;

  useAutoPresence({
    processId,
    enabled: autoStart && !manualOff,
    markPresence,
    clearPresence,
    onChange: useCallback(
      (present: boolean) => {
        setIsPresent(present);
        if (present) router.refresh();
      },
      [router]
    ),
  });

  // Sem o automático (ex.: quem só consulta): a marca ligada à mão também é renovada e desligada ao sair.
  useEffect(() => {
    if (autoStart) {
      const interval = setInterval(() => router.refresh(), HEARTBEAT_INTERVAL_MS);
      return () => clearInterval(interval);
    }
    const interval = setInterval(() => {
      if (isPresentRef.current) markPresence(processId).catch(() => {});
      router.refresh();
    }, HEARTBEAT_INTERVAL_MS);
    const onPageHide = () => {
      if (isPresentRef.current) sendLeavePresence(processId);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearInterval(interval);
      window.removeEventListener("pagehide", onPageHide);
      if (isPresentRef.current) void clearPresence(processId).catch(() => {});
    };
  }, [autoStart, processId, markPresence, clearPresence, router]);

  async function toggle() {
    setBusy(true);
    try {
      if (isPresent) {
        await clearPresence(processId);
        setIsPresent(false);
        setManualOff(true);
      } else {
        await markPresence(processId);
        setIsPresent(true);
        setManualOff(false);
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const others = activeUsers.filter((u) => u.id !== currentUserId);

  if (variant === "bar") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        {isPresent ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-50 px-4 py-2.5 dark:bg-emerald-500/10">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-3 w-3 flex-none">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500" />
              </span>
              <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                Você está trabalhando aqui
                <span className="ml-2 hidden text-xs font-normal text-emerald-700/80 dark:text-emerald-300/70 sm:inline">
                  {autoStart ? "Liga ao abrir e desliga ao fechar a tarefa." : "A equipe vê que esta tarefa está com você."}
                </span>
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={toggle}>
              Não estou mais aqui
            </Button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={toggle}
            className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:opacity-60 sm:flex-none sm:px-8"
          >
            <MapPin className="h-4 w-4" />
            Estou aqui
          </button>
        )}
        {others.length > 0 && (
          <div className="flex items-center gap-2 rounded-xl bg-surface-alt px-3 py-2">
            <span className="flex -space-x-1.5">
              {others.slice(0, 3).map((u) => (
                <span key={u.id} title={u.name} className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-orange text-[10px] font-bold text-white ring-2 ring-surface">
                  {u.name.trim().charAt(0).toUpperCase()}
                </span>
              ))}
            </span>
            <span className="text-xs font-medium text-ink">{othersLabel(others)}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {isPresent ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-50 px-4 py-3 dark:bg-emerald-500/10">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-3 w-3 flex-none">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500" />
            </span>
            <div>
              <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">Você está trabalhando aqui</p>
              <p className="text-xs text-emerald-700/80 dark:text-emerald-300/70">A equipe vê que esta tarefa está com você.</p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={toggle}>
            Não estou mais aqui
          </Button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={toggle}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:opacity-60"
        >
          <MapPin className="h-4 w-4" />
          Estou aqui
        </button>
      )}
      {!isPresent && others.length === 0 && <p className="text-center text-xs text-muted">Clique para avisar a equipe que você está trabalhando nesta tarefa.</p>}
      {others.length > 0 && (
        <div className="flex items-center gap-2 rounded-xl bg-surface-alt px-3 py-2">
          <span className="flex -space-x-1.5">
            {others.slice(0, 3).map((u) => (
              <span key={u.id} title={u.name} className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-orange text-[10px] font-bold text-white ring-2 ring-surface">
                {u.name.trim().charAt(0).toUpperCase()}
              </span>
            ))}
          </span>
          <span className="text-xs font-medium text-ink">{othersLabel(others)}</span>
        </div>
      )}
    </div>
  );
}
