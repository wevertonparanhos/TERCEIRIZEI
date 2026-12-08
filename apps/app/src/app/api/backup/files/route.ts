import { NextResponse } from "next/server";
import { prisma } from "@terceirizei/db";
import { checkBackupToken } from "@/lib/backup-auth";

export const dynamic = "force-dynamic";

const MAX_LIMIT = 500;

/** Lista as versões de documentos (arquivos do Storage) para o backup do Drive copiar.
 * Só devolve metadados: o conteúdo vem de /api/backup/file. A ordem é fixa
 * (criação + id) para a paginação por offset não pular nem repetir itens. */
export async function GET(request: Request) {
  const denied = checkBackupToken(request);
  if (denied) return denied;

  const url = new URL(request.url);
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(url.searchParams.get("limit") ?? 200) || 200));

  const [total, versions] = await Promise.all([
    prisma.documentVersion.count(),
    prisma.documentVersion.findMany({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: offset,
      take: limit,
      select: {
        storagePath: true,
        fileName: true,
        sizeBytes: true,
        version: true,
        document: { select: { id: true, name: true, category: true, client: { select: { name: true } } } },
      },
    }),
  ]);

  return NextResponse.json({
    total,
    offset,
    limit,
    files: versions.map((v) => ({
      path: v.storagePath,
      fileName: v.fileName,
      sizeBytes: v.sizeBytes,
      version: v.version,
      documentId: v.document.id,
      documentName: v.document.name,
      category: v.document.category,
      clientName: v.document.client.name,
    })),
  });
}
