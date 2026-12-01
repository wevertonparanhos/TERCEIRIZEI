"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { DeleteClientResult } from "@/modules/clients/actions";

/** Botão "Excluir cliente" da ficha do cliente, com confirmação; se o cliente já foi usado, mostra o motivo do bloqueio. */
export function DeleteClientButton({
  clientId,
  clientName,
  deleteClient,
}: {
  clientId: string;
  clientName: string;
  deleteClient: (clientId: string) => Promise<DeleteClientResult>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const result = await deleteClient(clientId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOpen(false);
      router.push("/clientes");
      router.refresh();
    } catch {
      setError("Não foi possível excluir o cliente. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="text-red-600 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-500/10"
      >
        <Trash2 className="mr-1.5 h-4 w-4" />
        Excluir cliente
      </Button>
      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title="Excluir cliente"
        description={`“${clientName}” será apagado de vez.`}
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" disabled={busy} onClick={confirm} className="bg-red-600 hover:bg-red-700">
              {busy ? "Excluindo…" : "Excluir de vez"}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-sm text-muted">
          <p>Isso não pode ser desfeito. Saem junto os contatos, as empresas, as etiquetas, as anotações e as conversas deste cliente.</p>
          <p>
            Só dá para excluir um cliente que <b className="text-ink">ainda não foi usado</b>: sem tarefas (nem arquivadas), faturas, documentos, propostas,
            licenças ou acesso ao portal. Se ele já tem histórico, mude o status para <b className="text-ink">Inativo</b>: ele sai das listas e nada se perde.
          </p>
          {error && <p className="rounded-md bg-red-50 px-3 py-2 text-red-700 dark:bg-red-500/10 dark:text-red-400">{error}</p>}
        </div>
      </Modal>
    </>
  );
}
