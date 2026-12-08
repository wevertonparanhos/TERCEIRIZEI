import { NextResponse } from "next/server";
import { prisma } from "@terceirizei/db";
import { checkBackupToken } from "@/lib/backup-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { DOCUMENTS_BUCKET } from "@/modules/documents/upload";

export const dynamic = "force-dynamic";

/** Devolve o conteúdo de UM arquivo do Storage para o backup do Drive.
 * O caminho só vale se existir em document_versions (nunca um caminho qualquer do bucket).
 * A resposta vai em fluxo (stream): arquivos de até 20 MB passam do limite de 4,5 MB
 * de resposta comum da Vercel. */
export async function GET(request: Request) {
  const denied = checkBackupToken(request);
  if (denied) return denied;

  const path = new URL(request.url).searchParams.get("path") ?? "";
  const version = path ? await prisma.documentVersion.findFirst({ where: { storagePath: path }, select: { mimeType: true } }) : null;
  if (!version) return NextResponse.json({ error: "Arquivo não encontrado." }, { status: 404 });

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage.from(DOCUMENTS_BUCKET).download(path);
  if (error || !data) return NextResponse.json({ error: "Não foi possível baixar o arquivo." }, { status: 502 });

  return new NextResponse(data.stream(), {
    headers: { "Content-Type": version.mimeType, "Cache-Control": "no-store" },
  });
}
