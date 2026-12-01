import { describe, it, expect } from "vitest";
import { grupoDoLancamento } from "../../src/domain/custo-grupos.ts";
import { linhasCustoCombustivel, LINHA_DIESEL } from "./custo-combustivel.mjs";
import { PREFIXO_FROTA } from "./custo-frota.mjs";

describe("linhasCustoCombustivel", () => {
  it("soma por mês, em centavos, e estorno abate", () => {
    const m = linhasCustoCombustivel(
      [
        { MES: "2026-07-01", VALOR: 158130.634 },
        { MES: "2026-07-01", VALOR: -130.63 },
      ],
      ["2026-07-01"],
    );
    expect(m.get("2026-07-01")).toEqual([{ nome: LINHA_DIESEL, tipo: "variavel", valor: 158000 }]);
  });

  it("mês sem nota sai com zero", () => {
    expect(linhasCustoCombustivel([], ["2026-12-01"]).get("2026-12-01")[0].valor).toBe(0);
  });

  it("cai na Logística Entrega e fora do prefixo do ciclo da frota", () => {
    expect(grupoDoLancamento(LINHA_DIESEL)).toBe("entrega");
    expect(LINHA_DIESEL.startsWith(PREFIXO_FROTA)).toBe(false);
  });
});
