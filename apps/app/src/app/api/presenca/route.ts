import { NextResponse } from "next/server";
import { prisma } from "@terceirizei/db";
import { getCurrentUser } from "@/lib/rbac";

/** Desliga o "Estou aqui" da pessoa numa tarefa. Chamada pelo navegador ao fechar ou recarregar a aba
 * (navigator.sendBeacon), quando uma ação de servidor não teria tempo de terminar. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)) return NextResponse.json({ ok: false }, { status: 401 });

  let processId = "";
  try {
    const body = (await request.json()) as { processId?: unknown };
    processId = typeof body.processId === "string" ? body.processId : "";
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  if (!/^[0-9a-f-]{36}$/i.test(processId)) return NextResponse.json({ ok: false }, { status: 400 });

  // Só apaga a marca da própria pessoa, e só de tarefa da própria empresa.
  await prisma.processPresence.deleteMany({ where: { processId, userId: user.id, process: { tenantId: user.tenantId } } });
  return NextResponse.json({ ok: true });
}
