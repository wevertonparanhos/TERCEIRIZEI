import { cache } from "react";
import { prisma } from "@terceirizei/db";
import type { CurrentUser } from "@/lib/rbac";

export type NewClientRequest = {
  id: string;
  number: number;
  title: string;
  clientName: string;
  createdAt: Date;
  /** este usuário ainda não abriu a tarefa */
  unread: boolean;
};

/** `count`: todos os pedidos ainda em "Não Iniciadas" (lista de trabalho); `unreadCount`: os que este usuário ainda não abriu (sino e selo). */
export type NewClientRequests = { count: number; unreadCount: number; items: NewClientRequest[] };

const ROLES_THAT_SEE_REQUESTS = ["ADMIN", "GESTOR", "OPERACIONAL"];

/** Pedidos novos de clientes (formulário ou portal) que ninguém iniciou ainda: tarefa marcada como "pedida pelo cliente"
 * e parada na etapa "Não Iniciadas". Hoje e Atividades listam todos enquanto estiverem lá; o sino e o selo da Área de
 * Trabalho contam só os que o usuário ainda não abriu (abrir a tarefa marca como lido — ver markCommentsRead).
 * Em cache por requisição. */
export const loadNewClientRequests = cache(async (user: CurrentUser): Promise<NewClientRequests> => {
  if (!ROLES_THAT_SEE_REQUESTS.includes(user.role)) return { count: 0, unreadCount: 0, items: [] };

  const where = {
    tenantId: user.tenantId,
    archivedAt: null,
    requestedByClient: true,
    stage: { label: { equals: "Não Iniciadas", mode: "insensitive" as const } },
  };
  const unreadWhere = { ...where, requestReads: { none: { userId: user.id } } };
  const [count, unreadCount, rows] = await Promise.all([
    prisma.process.count({ where }),
    prisma.process.count({ where: unreadWhere }),
    prisma.process.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 15,
      select: {
        id: true,
        number: true,
        description: true,
        createdAt: true,
        client: { select: { name: true } },
        requestReads: { where: { userId: user.id }, select: { userId: true } },
      },
    }),
  ]);

  return {
    count,
    unreadCount,
    items: rows.map((r) => ({
      id: r.id,
      number: r.number,
      title: r.description,
      clientName: r.client.name,
      createdAt: r.createdAt,
      unread: r.requestReads.length === 0,
    })),
  };
});
