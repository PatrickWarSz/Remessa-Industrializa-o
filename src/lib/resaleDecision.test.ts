import { describe, expect, it } from "vitest";
import { allocateCoverage, decisionFor, summarizeCoverage } from "./resaleDecision";

describe("decisão de revenda", () => {
  it("cobre falta de 531 e completa reserva, sem confundir com saldo positivo", () => {
    expect(decisionFor(5143, 4612, 686, 1217)).toEqual({ balance: -531, shortage: 531,
      stock: 0, reserve: 686, reserveGap: 686, need: 1217, projected: 686, uncovered: 0, extra: 0 });
  });
  it("não pede peças quando estoque já cobre a reserva", () => {
    expect(decisionFor(701, 876, 100).need).toBe(0);
  });
  it("nunca esconde falta de GG com sobra de P", () => {
    const rows = [
      { modelId: "samba", modelName: "Samba", size: "P", companyId: "rc", companyName: "RC", sold: 701, entered: 876 },
      { modelId: "samba", modelName: "Samba", size: "GG", companyId: "rc", companyName: "RC", sold: 5143, entered: 4612 },
    ];
    expect(summarizeCoverage(rows, () => 0)).toEqual({ stock: 175, shortage: 531, reserveGap: 0, need: 531 });
  });
  it("atende falta antes da reserva de outra empresa quando balcão é limitado", () => {
    const result = allocateCoverage(100, new Map([["rc", 531]]), new Map([["costa", 99], ["rc", 600]]));
    expect(result.get("rc")).toBe(100);
    expect(result.has("costa")).toBe(false);
    expect([...result.values()].reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("mostra falta restante quando a sugestão não cobre tudo", () => {
    expect(decisionFor(100, 0, 40, 80).uncovered).toBe(20);
  });
});