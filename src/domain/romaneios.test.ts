import { describe, it, expect } from "vitest";
import { montarCargas, somarCargas, type LinhaRomaneio } from "./romaneios";

const linha = (p: Partial<LinhaRomaneio>): LinhaRomaneio => ({
  numcar: 1, dtSaida: "2026-11-04", codMotorista: 3031, motorista: "JOSIVALDO", placa: "ABC1D23", destino: null,
  cidade: "RECIFE", uf: "PE", codcli: 1, cliente: "CLIENTE", notas: 1, valor: 0, peso: 0, volumes: 0, ...p,
});

describe("montarCargas", () => {
  it("separa por cidade, um cliente por linha, com total da cidade e da carga", () => {
    const [carga] = montarCargas([
      linha({ cidade: "IPOJUCA", codcli: 28975, cliente: "SUPERMERCADO ANA MAR", notas: 2, valor: 4305, peso: 237.3912, volumes: 18 }),
      linha({ cidade: "IPOJUCA", codcli: 26226, cliente: "CONVEM ALIMENTOS", valor: 499.83, peso: 20.4402, volumes: 2 }),
      linha({ cidade: "CABO DE SANTO AGOSTINHO", codcli: 10, cliente: "MERCADINHO", valor: 100.1, peso: 10, volumes: 3 }),
    ]);
    expect(carga.cidades.map((c) => c.cidade)).toEqual(["CABO DE SANTO AGOSTINHO", "IPOJUCA"]);
    expect(carga.cidades[1].clientes.map((c) => c.cliente)).toEqual(["CONVEM ALIMENTOS", "SUPERMERCADO ANA MAR"]);
    expect(carga.cidades[1].total).toEqual({ clientes: 2, notas: 3, valor: 4804.83, peso: 257.8314, volumes: 20 });
    expect(carga.total).toEqual({ clientes: 3, notas: 4, valor: 4904.93, peso: 267.8314, volumes: 23 });
  });

  it("soma linhas repetidas do mesmo cliente na mesma carga", () => {
    const [carga] = montarCargas([
      linha({ codcli: 5, cliente: "A", valor: 10, peso: 1, volumes: 1 }),
      linha({ codcli: 5, cliente: "A", valor: 5, peso: 2, volumes: 4, notas: 2 }),
    ]);
    expect(carga.cidades[0].clientes).toEqual([{ codcli: 5, cliente: "A", notas: 3, valor: 15, peso: 3, volumes: 5 }]);
    expect(carga.total.clientes).toBe(1);
  });

  it("ordena as cargas da saída mais recente para a mais antiga", () => {
    const cargas = montarCargas([
      linha({ numcar: 10, dtSaida: "2026-11-03" }),
      linha({ numcar: 12, dtSaida: "2026-11-05" }),
      linha({ numcar: 11, dtSaida: "2026-11-05" }),
    ]);
    expect(cargas.map((c) => c.numcar)).toEqual([12, 11, 10]);
  });
});

describe("somarCargas", () => {
  it("acumula os totais das cargas escolhidas", () => {
    const cargas = montarCargas([
      linha({ numcar: 1, codcli: 1, valor: 0.1, peso: 1.5, volumes: 2 }),
      linha({ numcar: 2, codcli: 1, valor: 0.2, peso: 2.5, volumes: 3 }),
    ]);
    expect(somarCargas(cargas)).toEqual({ clientes: 2, notas: 2, valor: 0.3, peso: 4, volumes: 5 });
    expect(somarCargas([])).toEqual({ clientes: 0, notas: 0, valor: 0, peso: 0, volumes: 0 });
  });
});
