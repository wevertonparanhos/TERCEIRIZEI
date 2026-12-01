"use client";

import { useCallback, useState } from "react";
import { useCreateIntent } from "@/lib/create-intent";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import type { ClientInput } from "@/lib/validations/client";

const NOTES_LIMIT = 10000;

/** Novo cliente numa tela só: Nome, Responsável, CNPJ, Telefone, E-mail e Observações. */
export function NewClientWizard({
  onSubmit,
  autoOpen = false,
}: {
  /** não usado mais; mantido para compatibilidade */
  owners?: { id: string; name: string }[];
  onSubmit: (data: ClientInput) => Promise<{ id: string } | void>;
  autoOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(autoOpen);
  useCreateIntent("cliente", useCallback(() => setOpen(true), []), autoOpen);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [doc, setDoc] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");

  function close() {
    setOpen(false);
    setError(null);
    setName("");
    setContactName("");
    setDoc("");
    setPhone("");
    setEmail("");
    setNotes("");
  }

  async function submit() {
    if (name.trim().length < 2) return setError("Informe o nome do cliente.");
    setSubmitting(true);
    setError(null);
    try {
      const result = await onSubmit({
        name: name.trim(),
        contactName: contactName.trim(),
        doc,
        phone,
        email: email.trim(),
        notes,
      });
      close();
      if (result?.id) router.push(`/clientes/${result.id}`);
      else router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível cadastrar o cliente.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <Plus className="mr-1.5 h-4 w-4" /> Novo Cliente
      </Button>
      <Modal
        open={open}
        onClose={close}
        title="Novo cliente"
        description="Preencha os dados do cliente"
        footer={
          <>
            <Button type="button" variant="ghost" onClick={close}>
              Cancelar
            </Button>
            <Button type="button" onClick={submit} disabled={submitting}>
              {submitting ? "Adicionando..." : "Adicionar"}
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="nc-name">Nome *</Label>
              <Input id="nc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do cliente" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-contact">Responsável</Label>
              <Input id="nc-contact" value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Quem responde pelo cliente" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-doc">CNPJ</Label>
              <Input id="nc-doc" value={doc} onChange={(e) => setDoc(e.target.value)} placeholder="00.000.000/0000-00" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-phone">Telefone</Label>
              <Input id="nc-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(00) 00000-0000" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="nc-email">E-mail</Label>
              <Input id="nc-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email@exemplo.com" />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="nc-notes">Observações</Label>
              <span className="text-xs text-muted-soft">
                {notes.length}/{NOTES_LIMIT.toLocaleString("pt-BR")}
              </span>
            </div>
            <Textarea id="nc-notes" rows={5} maxLength={NOTES_LIMIT} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <p className="text-xs text-muted-soft">Aparecem também dentro das tarefas deste cliente.</p>
          </div>
          <button type="submit" hidden aria-hidden />
        </form>

        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
            {error}
          </p>
        )}
      </Modal>
    </>
  );
}
