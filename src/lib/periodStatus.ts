import type { Period } from "./domain";

const monthKey = (label: string) => {
  const [month, year] = label.split("/").map(Number);
  return (year ?? 0) * 12 + (month ?? 0);
};

export function waitingForPeriod(period: Period, periods: Period[]) {
  if (period.closed_at) return undefined;
  return periods
    .filter((p) => !p.closed_at && monthKey(p.label) < monthKey(period.label))
    .sort((a, b) => monthKey(a.label) - monthKey(b.label))[0];
}

export function periodStatus(period: Period, periods: Period[]) {
  if (period.closed_at) return "Fechado";
  return waitingForPeriod(period, periods) ? "Aguardando" : "Em aberto";
}

export function closingAttestationError(attested: boolean, hasPieces: boolean) {
  if (!hasPieces) return "Gere as remessas com peças antes de fechar o mês.";
  if (!attested) return "Confirme que as notas foram emitidas e a entrada concluída.";
  return null;
}