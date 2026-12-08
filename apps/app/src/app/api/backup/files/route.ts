import { NextResponse } from "next/server";
import { prisma } from "@terceirizei/db";
import { checkBackupToken } from "@/lib/backup-auth";
import { retentionStatus } from "@/lib/backup-retention";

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
        document: {
          select: {
            id: true,
            name: true,
            category: true,
            client: { select: { name: true } },
            process: {
              select: {
                updatedAt: true,
                stageId: true,
                stage: { select: { label: true } },
                stageHistory: { select: { toStageId: true, changedAt: true }, orderBy: { changedAt: "desc" } },
              },
            },
          },
        },
      },
    }),
  ]);
  const now = new Date();

  return NextResponse.json({
    total,
    offset,
    limit,
    files: versions.map((v) => {
      const process = v.document.process;
      // Quando a tarefa entrou na etapa atual; sem histórico, usa a última alteração da tarefa.
      const concludedAt = process ? (process.stageHistory.find((h) => h.toStageId === process.stageId)?.changedAt ?? process.updatedAt) : null;
      const retention = process && concludedAt ? retentionStatus({ stageLabel: process.stage.label, concludedAt, now }) : { expiresAt: null, expired: false };
      return {
        path: v.storagePath,
        fileName: v.fileName,
        sizeBytes: v.sizeBytes,
        version: v.version,
        documentId: v.document.id,
        documentName: v.document.name,
        category: v.document.category,
        clientName: v.document.client.name,
        // true = tarefa concluída há 30+ dias: a cópia do Drive deve ser removida (e não recriada).
        expired: retention.expired,
        expiresAt: retention.expiresAt?.toISOString() ?? null,
      };
    }),
  });
}
