import { allocateNeed, type CoverageRow } from "./resale";

/** Não compensa faltas de um item/empresa com sobras de outro. */
export function decisionFor(sold: number, entered: number, reserve: number, proposed = 0) {
  const balance = entered - sold;
  const shortage = Math.max(0, -balance);
  const stock = Math.max(0, balance);
  const reserveGap = Math.max(0, reserve - stock);
  // Reserva é referência de estoque, nunca obrigação de faturar mais peças.
  const need = shortage;
  return {
    balance, shortage, stock, reserve, reserveGap, need,
    projected: balance + proposed,
    uncovered: Math.max(0, shortage - proposed),
    extra: Math.max(0, proposed - need),
  };
}

export function summarizeCoverage(rows: CoverageRow[], reserveFor: (row: CoverageRow) => number) {
  return rows.reduce((sum, row) => {
    const d = decisionFor(row.sold, row.entered, reserveFor(row));
    return { stock: sum.stock + d.stock, shortage: sum.shortage + d.shortage,
      reserveGap: sum.reserveGap + d.reserveGap, need: sum.need + d.need };
  }, { stock: 0, shortage: 0, reserveGap: 0, need: 0 });
}

/** Pede somente a falta real, limitada às peças disponíveis no balcão. */
export function allocateCoverage(qty: number, shortages: Map<string, number>) {
  return allocateNeed(qty, shortages);
}