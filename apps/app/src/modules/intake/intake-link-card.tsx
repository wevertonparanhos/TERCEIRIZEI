"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/** Link do formulário público de um cliente: a equipe liga/desliga e troca; o próprio cliente só copia e envia. */
export function IntakeLinkCard({
  clientId,
  enabled,
  token,
  canManage,
  hasRecipient,
  setEnabled,
  regenerate,
}: {
  clientId: string;
  enabled: boolean;
  token: string | null;
  canManage: boolean;
  /** o cliente tem e-mail cadastrado ou usuário do portal (para receber o aviso por e-mail) */
  hasRecipient: boolean;
  setEnabled?: (clientId: string, enabled: boolean) => Promise<void>;
  regenerate?: (clientId: string) => Promise<void>;
}) {
  const router = useRouter();
  const [origin, setOrigin] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setOrigin(window.location.origin), []);

  const link = enabled && token ? `${origin}/formulario/${token}` : null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const el = document.getElementById("intake-link-input") as HTMLInputElement | null;
      el?.select();
      document.execCommand("copy");
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-4">
      {canManage && setEnabled && (
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(e) => run(() => setEnabled(clientId, e.target.checked))}
            className="mt-1 h-4 w-4 accent-[rgb(var(--color-accent))]"
          />
          <span>
            <span className="block text-sm font-medium text-ink">Formulário público ligado</span>
            <span className="block text-xs text-muted">Quem tiver o link consegue enviar o formulário, sem precisar de login.</span>
          </span>
        </label>
      )}

      {link ? (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="intake-link-input"
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-md border border-border-strong bg-surface-alt px-3 text-sm text-ink"
            />
            <Button type="button" onClick={copy}>
              {copied ? "Link copiado!" : "Copiar link"}
            </Button>
          </div>
          <p className="text-xs text-muted">
            Envie este link para os seus clientes. Eles escolhem o serviço (abertura, alteração, baixa, renovação de alvarás ou solicitações diversas), preenchem os dados e anexam os documentos — a tarefa é criada
            sozinha e vocês dois recebem um e-mail com tudo que foi preenchido.
          </p>
          {!hasRecipient && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
              {canManage
                ? "Este cliente ainda não tem e-mail cadastrado nem acesso ao portal, então só a equipe receberá o aviso por e-mail. Preencha o e-mail na ficha do cliente."
                : "Cadastre um e-mail no seu perfil para receber o aviso a cada formulário preenchido."}
            </p>
          )}
          {canManage && regenerate && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Gerar um link novo? O link atual deixa de funcionar imediatamente.")) run(() => regenerate(clientId));
              }}
              className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50"
            >
              Gerar um novo link (o atual deixa de funcionar)
            </button>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">
          {canManage ? "Ligue o formulário acima para gerar o link deste cliente." : "O formulário ainda não foi liberado para o seu portal. Fale com a equipe da Terceirizei pelo chat."}
        </p>
      )}

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">{error}</p>}
    </div>
  );
}
