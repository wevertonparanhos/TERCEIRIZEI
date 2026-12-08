import { describe, it, expect } from "vitest";
import { isConcludedStage, retentionStatus, DIAS_APOS_CONCLUSAO } from "@/lib/backup-retention";

describe("retenção dos arquivos no Drive", () => {
  const concludedAt = new Date("2026-12-01T12:00:00Z");

  it("reconhece as duas etapas de concluído, sem acento nem caixa", () => {
    expect(isConcludedStage("Concluído")).toBe(true);
    expect(isConcludedStage("CONCLUIDO")).toBe(true);
    expect(isConcludedStage("  concluído ")).toBe(true);
    expect(isConcludedStage("Cancelado")).toBe(false);
    expect(isConcludedStage("Em Analise no Orgão")).toBe(false);
  });

  it("tarefa aberta nunca expira", () => {
    expect(retentionStatus({ stageLabel: "PARALISADAS", concludedAt })).toEqual({ expiresAt: null, expired: false });
  });

  it("concluída: mantém por 30 dias e depois expira", () => {
    const dia29 = new Date(concludedAt.getTime() + (DIAS_APOS_CONCLUSAO - 1) * 86400000);
    const dia30 = new Date(concludedAt.getTime() + DIAS_APOS_CONCLUSAO * 86400000);
    expect(retentionStatus({ stageLabel: "Concluído", concludedAt, now: dia29 }).expired).toBe(false);
    const r = retentionStatus({ stageLabel: "Concluído", concludedAt, now: dia30 });
    expect(r.expired).toBe(true);
    expect(r.expiresAt?.toISOString()).toBe("2026-12-31T12:00:00.000Z");
  });
});
