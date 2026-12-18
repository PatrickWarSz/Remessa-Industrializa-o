import { describe, expect, it } from "vitest";
import { additionalOwnNeed, ownCoverage } from "./ownCoverage";

const k = "cr|LEGGING";

describe("cobertura da industrialização", () => {
  it("pede só vendas do mês menos saldo, sem acrescentar reserva", () => {
    const months = [
      { key: 202608, sold: { [k]: 100 }, shipped: { [k]: 150 } },
      { key: 202609, sold: { [k]: 100 }, shipped: { [k]: 100 } },
      { key: 202610, sold: { [k]: 100 }, shipped: {} },
    ];
    const row = ownCoverage(months, 202610)[0]!;
    expect(row.prior).toBe(50);
    expect(row.target).toBe(40);
    expect(row.need).toBe(50);
    expect(row.status).toBe("falta");
  });

  it("não pede nada quando o estoque já cobre vendas", () => {
    const months = [
      { key: 202609, sold: { [k]: 10 }, shipped: { [k]: 500 } },
      { key: 202610, sold: { [k]: 100 }, shipped: {} },
    ];
    expect(ownCoverage(months, 202610)[0]!.need).toBe(0);
  });
  it("reserva de 3000 não aumenta remessa de 1000", () => {
    const months = [
      { key: 202608, sold: { [k]: 10750 }, shipped: { [k]: 10750 } },
      { key: 202609, sold: { [k]: 10750 }, shipped: { [k]: 10750 } },
      { key: 202610, sold: { [k]: 1000 }, shipped: {} },
    ];
    const row = ownCoverage(months, 202610)[0]!;
    expect(row.target).toBe(3000);
    expect(row.need).toBe(1000);
    expect(additionalOwnNeed(row)).toBe(1000);
  });
  it("desconta remessas preparadas e não pede mais só para reserva", () => {
    const row = ownCoverage([{ key: 202610, sold: { [k]: 1000 }, shipped: { [k]: 800 } }], 202610)[0]!;
    expect(row.need).toBe(1000);
    expect(additionalOwnNeed(row)).toBe(200);
    const covered = ownCoverage([{ key: 202610, sold: { [k]: 1000 }, shipped: { [k]: 1000 } }], 202610)[0]!;
    expect(covered.target).toBe(400);
    expect(additionalOwnNeed(covered)).toBe(0);
  });
  it("cobre falta anterior sem compensar com sobra de outro grupo", () => {
    const rows = ownCoverage([
      { key: 202609, sold: { [k]: 100 }, shipped: { 'cr|TOP': 500 } },
      { key: 202610, sold: { [k]: 1000 }, shipped: {} },
    ], 202610);
    expect(rows.find((r) => r.group === 'LEGGING')!.need).toBe(1100);
  });
});
