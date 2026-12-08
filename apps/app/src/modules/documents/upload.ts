import "server-only";
import { prisma } from "@terceirizei/db";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { MAX_UPLOAD_SIZE_BYTES, ALLOWED_MIME_TYPES, type DocumentUploadInput } from "@/lib/validations/document-upload";

export const DOCUMENTS_BUCKET = "documents";

export function sanitizeFileName(name: string): string {
  return name.normalize("NFKD").replace(/[^\w.\-]/g, "_");
}

export function validateFile(file: File) {
  if (file.size === 0) throw new Error("Selecione um arquivo.");
  if (file.size > MAX_UPLOAD_SIZE_BYTES) throw new Error("Arquivo maior que 20MB.");
  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    throw new Error("Tipo de arquivo não permitido. Envie PDF, imagem, Word ou Excel.");
  }
}

/** Guarda o arquivo no storage e cria o documento (versão 1). Quem chama já validou o arquivo e a permissão:
 * este módulo não é uma ação do servidor e nunca deve ser chamado direto a partir do navegador. */
export async function storeNewDocument(params: {
  tenantId: string;
  clientId: string;
  processId: string | null;
  uploaderId: string;
  file: File;
  name: string;
  category: DocumentUploadInput["category"];
}) {
  const { tenantId, clientId, processId, uploaderId, file, name, category } = params;

  const document = await prisma.document.create({
    data: { tenantId, clientId, processId, category, name, uploadedById: uploaderId },
  });

  const path = `${tenantId}/${clientId}/${document.id}/v1-${sanitizeFileName(file.name)}`;
  const admin = createSupabaseAdminClient();
  const { error } = await admin.storage.from(DOCUMENTS_BUCKET).upload(path, file, { contentType: file.type });
  if (error) {
    // não deixa um documento "vazio" para trás
    await prisma.document.delete({ where: { id: document.id } }).catch(() => undefined);
    throw new Error(`Falha ao enviar arquivo: ${error.message}`);
  }

  await prisma.documentVersion.create({
    data: {
      documentId: document.id,
      version: 1,
      storagePath: path,
      fileName: file.name,
      sizeBytes: file.size,
      mimeType: file.type,
      uploadedById: uploaderId,
    },
  });

  return document;
}
