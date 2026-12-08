import { describe, expect, it } from "vitest";
import { confirmationFor, invoiceInputError, invoiceStage, type InvoiceConfirmation, type InvoiceSource } from "./invoiceStatus";
import { ownCoverage } from "./ownCoverage";
import { confirmedResaleAllocations, type ResaleAllocation } from "./resale";

const source: InvoiceSource = { scope: "own", sourceId: "shipment", companyId: "cr", label: "11/2026", companyName: "CR", qty: 140, closed: false };
const confirmation: InvoiceConfirmation = { id: "note", scope: "own", source_id: "shipment", company_id: "cr", reference: "123", issued_on: "2026-12-07", confirmed_at: "2026-12-07", cancelled_at: null };
describe("emissão não é fechamento", () => {
  it("remessa preparada não comprova nota", () => expect(invoiceStage(source, [])).toBe("draft"));
  it("mês fechado não comprova nota", () => expect(invoiceStage({ ...source, closed: true }, [])).toBe("awaiting"));
  it("ciclo fechado não comprova nota de revenda", () => expect(invoiceStage({ ...source, scope: "resale", closed: true }, [])).toBe("awaiting"));
  it("nota confirmada independe do mês estar aberto", () => expect(invoiceStage(source, [confirmation])).toBe("confirmed"));
  it("não confirma outra empresa do mesmo ciclo", () => expect(confirmationFor([confirmation], "own", "shipment", "rc")).toBeUndefined());
  it("desfazer confirmação retira a entrada da cobertura confirmada", () => expect(invoiceStage(source, [{ ...confirmation, cancelled_at: "2026-12-07" }])).toBe("draft"));
  it("exige conferência explícita das quantidades", () => expect(invoiceInputError("123", "2026-12-07", "2026-12-07", false)).toBeTruthy());
  it("não aceita nota com data futura", () => expect(invoiceInputError("123", "2026-12-08", "2026-12-07", true)).toBeTruthy());
  it("não usa remessa sem confirmação como saldo fiscal anterior", () => {
    const k = "cr|TOP";
    const actual = ownCoverage([{ key: 202610, sold: { [k]: 100 }, shipped: {} }, { key: 202611, sold: { [k]: 100 }, shipped: {} }], 202611)[0];
    const projection = ownCoverage([{ key: 202610, sold: { [k]: 100 }, shipped: { [k]: 140 } }, { key: 202611, sold: { [k]: 100 }, shipped: {} }], 202611)[0];
    expect(actual?.prior).toBe(-100);
    expect(actual?.need).toBe(240);
    expect(projection?.prior).toBe(40);
    expect(projection?.need).toBe(100);
  });
  it("rateio fechado sem confirmação não entra como nota de revenda", () => {
    const allocation: ResaleAllocation = { id: "a", cycle_id: "cycle", model_id: "samba", model_name: "Samba", size: "M", company_id: "cr", company_name: "CR", qty: 100 };
    const resaleConfirmation = { ...confirmation, scope: "resale", source_id: "cycle" };
    expect(confirmedResaleAllocations([allocation], [])).toEqual([]);
    expect(confirmedResaleAllocations([allocation], [resaleConfirmation])).toEqual([allocation]);
    expect(confirmedResaleAllocations([allocation], [{ ...resaleConfirmation, company_id: "rc" }])).toEqual([]);
  });
});