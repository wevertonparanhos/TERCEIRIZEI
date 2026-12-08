import { cache } from "react";
import { prisma } from "@terceirizei/db";
import type { CurrentUser } from "@/lib/rbac";

export type NewClientRequest = {
  id: string;
  number: number;
  title: string;
  clientName: string;
  createdAt: Date;
};

export type NewClientRequests = { count: number; items: NewClientRequest[] };

const ROLES_THAT_SEE_REQUESTS = ["ADMIN", "GESTOR", "OPERACIONAL"];

/** Pedidos novos de clientes (formulário ou portal) que ninguém iniciou ainda: tarefa marcada como "pedida pelo cliente"
 * e parada na etapa "Não Iniciadas". Alimenta o sino, o selo da Área de Trabalho, Hoje e Atividades. Some sozinho
 * quando a tarefa sai de "Não Iniciadas" — não precisa marcar nada como lido. Em cache por requisição. */
export const loadNewClientRequests = cache(async (user: CurrentUser): Promise<NewClientRequests> => {
  if (!ROLES_THAT_SEE_REQUESTS.includes(user.role)) return { count: 0, items: [] };

  const where = {
    tenantId: user.tenantId,
    archivedAt: null,
    requestedByClient: true,
    stage: { label: { equals: "Não Iniciadas", mode: "insensitive" as const } },
  };
  const [count, rows] = await Promise.all([
    prisma.process.count({ where }),
    prisma.process.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 15,
      select: { id: true, number: true, description: true, createdAt: true, client: { select: { name: true } } },
    }),
  ]);

  return {
    count,
    items: rows.map((r) => ({ id: r.id, number: r.number, title: r.description, clientName: r.client.name, createdAt: r.createdAt })),
  };
});
