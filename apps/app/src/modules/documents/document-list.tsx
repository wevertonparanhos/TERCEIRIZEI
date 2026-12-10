"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CATEGORY_LABELS, APPROVAL_STATUS_LABELS, APPROVAL_STATUS_VARIANT, formatFileSize } from "@/modules/documents/labels";
import { DOCUMENT_CATEGORIES } from "@/lib/validations/document-upload";

type ApprovalStatus = "PENDENTE" | "APROVADO" | "RECUSADO" | null;
type DocRequest = { id: string; label: string };
type Doc = {
  id: string;
  name: string;
  category: string;
  currentVersion: number;
  uploadedByName: string;
  uploadedByIsClient: boolean;
  createdAt: string;
  latestFileName: string;
  latestSizeBytes: number;
  approvalStatus: ApprovalStatus;
  approvalNote: string | null;
};

export function DocumentList({
  clientId,
  processId,
  documents,
  openRequests,
  canWrite,
  uploadNewDocument,
  uploadNewVersion,
  requestApproval,
  respondApproval,
  deleteDocument,
}: {
  clientId: string;
  processId: string | null;
  documents: Doc[];
  openRequests: DocRequest[];
  canWrite: boolean;
  uploadNewDocument: (clientId: string, processId: string | null, requestId: string | null, formData: FormData) => Promise<void>;
  uploadNewVersion: (documentId: string, formData: FormData) => Promise<void>;
  requestApproval?: (documentId: string) => Promise<void>;
  respondApproval?: (documentId: string, approved: boolean, note: string) => Promise<void>;
  /** só a equipe recebe esta ação: o cliente não exclui documentos pelo portal */
  deleteDocument?: (documentId: string) => Promise<void>;
}) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [versioningId, setVersioningId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [side, setSide] = useState<"time" | "cliente">("time");

  const teamDocs = documents.filter((d) => !d.uploadedByIsClient);
  const clientDocs = documents.filter((d) => d.uploadedByIsClient);
  const visibleDocs = side === "time" ? teamDocs : clientDocs;

  async function handleUpload(formData: FormData) {
    setBusy(true);
    setError(null);
    try {
      const requestId = (formData.get("requestId") as string) || null;
      await uploadNewDocument(clientId, processId, requestId, formData);
      setShowForm(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível enviar o documento.");
    } finally {
      setBusy(false);
    }
  }

  async function handleNewVersion(documentId: string, formData: FormData) {
    setBusy(true);
    setError(null);
    try {
      await uploadNewVersion(documentId, formData);
      setVersioningId(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível enviar a nova versão.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestApproval(documentId: string) {
    if (!requestApproval) return;
    setBusy(true);
    setError(null);
    try {
      await requestApproval(documentId);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível solicitar a aprovação.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(doc: Doc) {
    if (!deleteDocument) return;
    const ok = window.confirm(
      `Excluir o documento "${doc.name}"?\n\nIsso apaga o arquivo e todas as versões dele, e não pode ser desfeito.`
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await deleteDocument(doc.id);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível excluir o documento.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(documentId: string) {
    if (!respondApproval) return;
    setBusy(true);
    setError(null);
    try {
      await respondApproval(documentId, true, "");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível registrar a aprovação.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReject(documentId: string) {
    if (!respondApproval) return;
    setBusy(true);
    setError(null);
    try {
      await respondApproval(documentId, false, rejectNote);
      setRejectingId(null);
      setRejectNote("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível registrar a recusa.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-ink">Documentos</h3>
        {canWrite && (
          <Button variant="outline" size="sm" onClick={() => setShowForm((v) => !v)}>
            {showForm ? "Cancelar" : "+ Documento"}
          </Button>
        )}
      </div>

      <div className="mt-3 inline-flex rounded-md border border-border bg-surface-alt p-0.5 text-sm">
        <button
          type="button"
          onClick={() => setSide("time")}
          className={`flex items-center gap-1.5 rounded px-3 py-1 font-medium transition-colors ${
            side === "time" ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
          }`}
        >
          Do time
          <span className="rounded-full bg-accent-soft px-1.5 text-xs text-accent">{teamDocs.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setSide("cliente")}
          className={`flex items-center gap-1.5 rounded px-3 py-1 font-medium transition-colors ${
            side === "cliente" ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
          }`}
        >
          Do cliente
          <span className="rounded-full bg-accent-soft px-1.5 text-xs text-accent">{clientDocs.length}</span>
        </button>
      </div>

      {visibleDocs.length === 0 && !showForm && (
        <p className="mt-3 text-sm text-muted-soft">
          {side === "time" ? "Nenhum documento enviado pela equipe." : "Nenhum documento enviado pelo cliente."}
        </p>
      )}

      {visibleDocs.length > 0 && (
        <ul className="mt-3 divide-y divide-border">
          {visibleDocs.map((doc) => (
            <li key={doc.id} className="py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">{doc.name}</p>
                  <p className="text-xs text-muted-soft">
                    {CATEGORY_LABELS[doc.category]} · v{doc.currentVersion} · {formatFileSize(doc.latestSizeBytes)} ·{" "}
                    {doc.uploadedByName} · {new Date(doc.createdAt).toLocaleDateString("pt-BR")}
                  </p>
                  {doc.approvalStatus && (
                    <Badge variant={APPROVAL_STATUS_VARIANT[doc.approvalStatus]} className="mt-1">
                      {APPROVAL_STATUS_LABELS[doc.approvalStatus]}
                    </Badge>
                  )}
                  {doc.approvalStatus === "RECUSADO" && doc.approvalNote && (
                    <p className="mt-1 text-xs italic text-muted-soft">"{doc.approvalNote}"</p>
                  )}
                </div>
                <div className="flex flex-none items-center gap-3">
                  <a
                    href={`/documentos/${doc.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-accent hover:underline"
                  >
                    Baixar
                  </a>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => setVersioningId(versioningId === doc.id ? null : doc.id)}
                      className="text-xs text-muted hover:underline"
                    >
                      Nova versão
                    </button>
                  )}
                  {requestApproval &&
                    !doc.uploadedByIsClient &&
                    (doc.approvalStatus === null || doc.approvalStatus === "RECUSADO") && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRequestApproval(doc.id)}
                        className="text-xs text-accent hover:underline"
                      >
                        {doc.approvalStatus === "RECUSADO" ? "Solicitar de novo" : "Solicitar aprovação"}
                      </button>
                    )}
                  {respondApproval && doc.approvalStatus === "PENDENTE" && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleApprove(doc.id)}
                        className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        Aprovar
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setRejectingId(rejectingId === doc.id ? null : doc.id)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        Recusar
                      </button>
                    </>
                  )}
                  {deleteDocument && canWrite && (
                    <button type="button" disabled={busy} onClick={() => handleDelete(doc)} className="text-xs text-red-500 hover:underline">
                      Excluir
                    </button>
                  )}
                </div>
              </div>
              {versioningId === doc.id && (
                <form
                  action={(fd) => handleNewVersion(doc.id, fd)}
                  className="mt-2 flex items-center gap-2 rounded-md bg-surface-alt p-2"
                >
                  <input type="file" name="file" required className="text-xs" />
                  <Button type="submit" size="sm" disabled={busy}>
                    Enviar
                  </Button>
                </form>
              )}
              {rejectingId === doc.id && (
                <div className="mt-2 space-y-2 rounded-md bg-surface-alt p-2">
                  <Textarea
                    value={rejectNote}
                    onChange={(e) => setRejectNote(e.target.value)}
                    placeholder="Motivo da recusa (opcional)"
                    rows={2}
                    className="text-xs"
                  />
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => handleReject(doc.id)}>
                      Confirmar recusa
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setRejectingId(null);
                        setRejectNote("");
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {showForm && (
        <form action={handleUpload} className="mt-4 space-y-3 border-t border-border pt-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="docName">Nome do documento (opcional)</Label>
              <Input id="docName" name="name" placeholder="Se vazio, usa o nome do arquivo" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="docCategory">Categoria (opcional)</Label>
              <Select id="docCategory" name="category" defaultValue="OUTROS">
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </Select>
            </div>
            {openRequests.length > 0 && (
              <div className="col-span-2 space-y-1">
                <Label htmlFor="requestId">Isso atende a uma solicitação pendente?</Label>
                <Select id="requestId" name="requestId" defaultValue="">
                  <option value="">Não</option>
                  {openRequests.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className="col-span-2 space-y-1">
              <Label htmlFor="docFile">Arquivo</Label>
              <input id="docFile" type="file" name="file" required className="block w-full text-sm" />
              <p className="text-xs text-muted-soft">PDF, imagem, Word ou Excel, até 20MB.</p>
            </div>
          </div>

          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Enviando..." : "Enviar documento"}
          </Button>
        </form>
      )}

      {error && <p className="mt-3 rounded-md bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">{error}</p>}
    </div>
  );
}
