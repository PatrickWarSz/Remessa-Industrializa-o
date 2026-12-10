/** Preparação nunca equivale a emissão, mesmo quando atende toda a necessidade. */
export function coverageAction({ pending, need, shortage }: { pending: number; need: number; shortage: number }) {
  if (pending > 0) return "confirm";
  if (need > 0) return "prepare";
  if (shortage > 0) return "review";
  return "covered";
}