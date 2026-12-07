export type InvoiceScope = "own" | "resale";
export type InvoiceConfirmation = {
  id: string;
  scope: string;
  source_id: string;
  company_id: string;
  reference: string;
  issued_on: string | null;
  historical?: boolean;
  confirmed_at: string;
  cancelled_at: string | null;
};
export type InvoiceSource = {
  scope: InvoiceScope;
  sourceId: string;
  companyId: string;
  label: string;
  companyName: string;
  qty: number;
  closed: boolean;
};

export function confirmationFor(records: InvoiceConfirmation[], scope: InvoiceScope, sourceId: string, companyId: string) {
  return records.find((r) => r.scope === scope && r.source_id === sourceId && r.company_id === companyId && !r.cancelled_at);
}

export function invoiceStage(source: InvoiceSource, records: InvoiceConfirmation[]) {
  if (confirmationFor(records, source.scope, source.sourceId, source.companyId)) return "confirmed";
  return source.closed ? "awaiting" : "draft";
}

export function invoiceInputError(reference: string, issuedOn: string, today: string, attested: boolean) {
  if (!reference.trim()) return "Informe a referência da nota.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedOn) || !Number.isFinite(Date.parse(issuedOn)) || new Date(`${issuedOn}T12:00:00Z`).toISOString().slice(0, 10) !== issuedOn) return "Informe uma data válida.";
  if (issuedOn > today) return "A data de emissão não pode ser futura.";
  if (!attested) return "Confirme que conferiu as notas e as quantidades.";
  return null;
}