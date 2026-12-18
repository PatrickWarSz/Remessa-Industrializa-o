import { describe, expect, it } from "vitest";
import { allocateCoverage, decisionFor, summarizeCoverage } from "./resaleDecision";

describe("decisão de revenda", () => {
  it("cobre falta de 531 sem acrescentar reserva", () => {
    expect(decisionFor(5143, 4612, 686, 531)).toEqual({ balance: -531, shortage: 531,
      stock: 0, reserve: 686, reserveGap: 686, need: 531, projected: 0, uncovered: 0, extra: 0 });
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
  it("limita o pedido ao balcão quando não há peças para toda a falta", () => {
    const result = allocateCoverage(100, new Map([["rc", 531]]));
    expect(result.get("rc")).toBe(100);
    expect(result.has("costa")).toBe(false);
    expect([...result.values()].reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("mostra falta restante quando a sugestão não cobre tudo", () => {
    expect(decisionFor(100, 0, 40, 80).uncovered).toBe(20);
  });
  it("vende 1000 e pede só 1000 mesmo com reserva de 3000 e balcão abundante", () => {
    const d = decisionFor(1000, 0, 3000);
    expect(d.need).toBe(1000);
    expect(allocateCoverage(20000, new Map([["rc", d.need]])).get("rc")).toBe(1000);
  });
  it("não pede peças só para reserva quando as vendas já têm entrada", () => {
    const d = decisionFor(1000, 1000, 3000);
    expect(d.reserveGap).toBe(3000);
    expect(d.need).toBe(0);
    expect(allocateCoverage(20000, new Map([["rc", d.need]])).size).toBe(0);
  });
  it("desconta entradas e pedidos preparados sem duplicar o pedido", () => {
    expect(decisionFor(1000, 800, 3000).need).toBe(200);
    expect(decisionFor(1000, 1000, 3000).need).toBe(0);
  });
  it("identifica ajuste manual acima da falta como excedente mesmo abaixo da reserva", () => {
    expect(decisionFor(1000, 0, 3000, 3000).extra).toBe(2000);
  });
});