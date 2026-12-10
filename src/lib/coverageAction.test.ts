import { describe, expect, it } from "vitest";
import { coverageAction } from "./coverageAction";

describe("próxima ação na cobertura", () => {
  it("prioriza conferir 7 peças preparadas sem pedir de novo", () => {
    expect(coverageAction({ pending: 7, need: 0, shortage: 7 })).toBe("confirm");
  });
  it("mantém a conferência como prioridade mesmo com necessidade adicional", () => {
    expect(coverageAction({ pending: 7, need: 274, shortage: 281 })).toBe("confirm");
  });
  it("recomenda preparar a falta mais a reserva", () => {
    expect(coverageAction({ pending: 0, need: 1217, shortage: 531 })).toBe("prepare");
  });
  it("nunca declara coberto quando ainda há falta confirmada", () => {
    expect(coverageAction({ pending: 0, need: 0, shortage: 531 })).toBe("review");
  });
  it("dispensa pedido apenas quando não há necessidade nem conferência pendente", () => {
    expect(coverageAction({ pending: 0, need: 0, shortage: 0 })).toBe("covered");
  });
});