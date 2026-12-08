/** Regra de retenção dos arquivos no Drive: o arquivo de uma tarefa concluída fica
 * DIAS_APOS_CONCLUSAO dias no Drive, contados da data em que a tarefa entrou na etapa
 * Concluído; depois a cópia do Drive é removida. Só afeta a cópia do Drive: o arquivo no
 * sistema (Storage) e o histórico no banco continuam. Documentos sem tarefa, ou de tarefa
 * ainda aberta, nunca expiram. */
export const DIAS_APOS_CONCLUSAO = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Concluído" e "CONCLUIDO" (etapas diferentes no quadro) valem como concluído; "Cancelado" não. */
export function isConcludedStage(label: string): boolean {
  return label.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase() === "concluido";
}

/** `concludedAt`: quando a tarefa entrou na etapa atual (histórico de etapas). */
export function retentionStatus(params: { stageLabel: string; concludedAt: Date; now?: Date }): { expiresAt: Date | null; expired: boolean } {
  const { stageLabel, concludedAt, now = new Date() } = params;
  if (!isConcludedStage(stageLabel)) return { expiresAt: null, expired: false };
  const expiresAt = new Date(concludedAt.getTime() + DIAS_APOS_CONCLUSAO * DAY_MS);
  return { expiresAt, expired: now.getTime() >= expiresAt.getTime() };
}
