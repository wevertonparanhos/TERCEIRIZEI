import type { IntakeKind } from "@/modules/intake/schema";

/** Serviços que o cliente escolhe em "Nova Demanda" no portal, na ordem da tela. Cada um usa o mesmo formulário do link público
 * do tipo indicado (abertura, alteração, baixa, renovação de alvarás ou solicitação). O nome é o do tipo de serviço da tarefa. */
export const PORTAL_SERVICES: readonly { name: string; kind: IntakeKind; group: string }[] = [
  { name: "ABERTURA DE EMPRESA - JUNTA COMERCIAL", kind: "ABERTURA", group: "Abertura" },
  { name: "ABERTURA DE EMPRESA - CARTORIO/OAB", kind: "ABERTURA", group: "Abertura" },
  { name: "ABERTURA MEI", kind: "ABERTURA", group: "Abertura" },
  { name: "ABERTURA CNPJ TECNICO", kind: "ABERTURA", group: "Abertura" },
  { name: "ALTERAÇÃO CONTRATUAL - JUNTA COMERCIAL", kind: "ALTERACAO", group: "Alteração" },
  { name: "ALTERAÇÃO CONTRATUAL - CARTORIO/OAB", kind: "ALTERACAO", group: "Alteração" },
  { name: "BAIXA - JUNTA COMERCIAL", kind: "BAIXA", group: "Baixa" },
  { name: "BAIXA - CARTORIO", kind: "BAIXA", group: "Baixa" },
  { name: "ATAS", kind: "SOLICITACAO", group: "Outros serviços" },
  { name: "SOMENTE DBEs", kind: "SOLICITACAO", group: "Outros serviços" },
  { name: "RENOVAÇÃO DE ALVARAS", kind: "RENOVACAO_ALVARA", group: "Alvarás" },
  { name: "OUTROS SERVIÇOS", kind: "SOLICITACAO", group: "Outros serviços" },
];

export function findPortalService(name: string) {
  return PORTAL_SERVICES.find((s) => s.name === name) ?? null;
}
