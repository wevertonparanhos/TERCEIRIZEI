import "server-only";
import { prisma } from "@terceirizei/db";

/** Guarda todas as etiquetas (tipos de solicitação) da tarefa; a primeira também fica em Process.serviceTypeId. */
export async function saveServiceTypeTags(processId: string, serviceTypeIds: string[]) {
  await prisma.processServiceType.createMany({
    data: serviceTypeIds.map((serviceTypeId) => ({ processId, serviceTypeId })),
    skipDuplicates: true,
  });
}

/** Próximo número de tarefa do tenant (contador atômico). */
export async function nextProcessNumber(tenantId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ value: number }[]>`
    insert into tenant_counters (tenant_id, key, value)
    values (${tenantId}::uuid, 'process', 1)
    on conflict (tenant_id, key) do update set value = tenant_counters.value + 1
    returning value
  `;
  return rows[0].value;
}
