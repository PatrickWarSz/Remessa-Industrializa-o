import { describe, expect, it } from "vitest";
import { closingAttestationError, periodStatus, waitingForPeriod } from "./periodStatus";
import type { Period } from "./domain";

const month = (label: string, closed_at: string | null = null): Period => ({
  id: label, label, reference_label: "", created_at: "2026-12-10", fabric_price_per_kg: 15.9, closed_at,
});

describe("sequência mensal e declaração de emissão", () => {
  it("dezembro aguarda novembro aberto, mesmo com vendas importadas", () => {
    const november = month("11/2026");
    const december = month("12/2026");
    expect(periodStatus(december, [december, november])).toBe("Aguardando");
    expect(waitingForPeriod(december, [december, november])?.label).toBe("11/2026");
  });
  it("novembro é o mês em aberto para concluir primeiro", () => {
    expect(periodStatus(month("11/2026"), [month("12/2026"), month("11/2026"), month("10/2026", "2026-11-25")])).toBe("Em aberto");
  });
  it("dezembro fica em aberto depois de novembro fechar", () => {
    expect(periodStatus(month("12/2026"), [month("11/2026", "2026-12-10")])).toBe("Em aberto");
  });
  it("mês concluído fica fechado independentemente dos outros", () => {
    expect(periodStatus(month("12/2026", "2026-12-22"), [month("11/2026")])).toBe("Fechado");
  });
  it("ordena meses corretamente na passagem de ano", () => {
    expect(waitingForPeriod(month("01/2027"), [month("12/2026"), month("11/2026")])?.label).toBe("11/2026");
  });
  it("fechamento exige marcar notas emitidas e entrada concluída", () => {
    expect(closingAttestationError(false, true)).toBe("Confirme que as notas foram emitidas e a entrada concluída.");
    expect(closingAttestationError(true, true)).toBeNull();
  });
  it("não permite fechar sem remessa com peças", () => {
    expect(closingAttestationError(true, false)).toBe("Gere as remessas com peças antes de fechar o mês.");
  });
});