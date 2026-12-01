"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { clientSchema, type ClientInput } from "@/lib/validations/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Owner = { id: string; name: string };

export function ClientForm({
  defaultValues,
  onSubmit,
  submitLabel,
  readOnly = false,
}: {
  defaultValues?: Partial<ClientInput>;
  /** não usado mais (o responsável agora é a pessoa do cliente, texto livre); mantido para compatibilidade */
  owners?: Owner[];
  onSubmit: (data: ClientInput) => Promise<{ id: string } | void>;
  submitLabel: string;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ClientInput>({
    resolver: zodResolver(clientSchema),
    defaultValues,
  });

  async function submit(data: ClientInput) {
    setServerError(null);
    setSaved(false);
    setSubmitting(true);
    try {
      const result = await onSubmit(data);
      if (result?.id) {
        router.push(`/clientes/${result.id}`);
        return;
      }
      setSaved(true);
      router.refresh();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Não foi possível salvar.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit(submit)} method="post" className="space-y-6" noValidate>
      <fieldset disabled={readOnly} className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="name">Nome</Label>
          <Input id="name" {...register("name")} />
          {errors.name && <p className="text-xs text-red-600">{errors.name.message}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="contactName">Responsável</Label>
          <Input id="contactName" placeholder="Quem responde pelo cliente" {...register("contactName")} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="doc">CNPJ</Label>
          <Input id="doc" placeholder="00.000.000/0000-00" {...register("doc")} />
          {errors.doc && <p className="text-xs text-red-600">{errors.doc.message}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="phone">Telefone</Label>
          <Input id="phone" placeholder="(00) 00000-0000" {...register("phone")} />
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="email">E-mail</Label>
          <Input id="email" type="email" {...register("email")} />
          {errors.email && <p className="text-xs text-red-600">{errors.email.message}</p>}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="notes">Observações</Label>
        <Textarea id="notes" rows={5} {...register("notes")} />
        <p className="text-xs text-muted-soft">Aparecem também dentro das tarefas deste cliente.</p>
      </div>
      </fieldset>

      {serverError && (
        <p role="alert" className="rounded-md bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">
          {serverError}
        </p>
      )}
      {saved && (
        <p className="rounded-md bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">Alterações salvas.</p>
      )}

      {!readOnly && (
        <Button type="submit" disabled={submitting}>
          {submitting ? "Salvando..." : submitLabel}
        </Button>
      )}
    </form>
  );
}
