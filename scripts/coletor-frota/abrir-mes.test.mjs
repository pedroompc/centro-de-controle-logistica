import { describe, it, expect } from "vitest";
import { linhasDeEquipamento as linhasTs } from "../../src/domain/equipamentos-custo.ts";
import { fixosParaAbrir, mesAberto, mesCorrente, linhasDeEquipamento } from "./abrir-mes.mjs";

const l = (mes, nome, valor, tipo = "fixo") => ({ mes, nome, valor, tipo });

const novembro = [
  l("2026-11-01", "Galpão", 400000),
  l("2026-11-01", "Casa (Moreno)", 700),
  l("2026-11-01", "Frota · Manutenção", 45758.82),
  l("2026-11-01", "Equipamento · Empilhadeira (4 un)", 24000),
  l("2026-11-01", "Terceiros · Agregados", 9000, "variavel"),
];

describe("fixosParaAbrir", () => {
  it("mês novo repete os fixos manuais do mês anterior (sem Frota/Equipamento/variáveis)", () => {
    expect(fixosParaAbrir(novembro, "2026-12-01")).toEqual([
      { mes: "2026-12-01", nome: "Galpão", tipo: "fixo", valor: 400000 },
      { mes: "2026-12-01", nome: "Casa (Moreno)", tipo: "fixo", valor: 700 },
    ]);
  });

  it("linhas do coletor (Frota) no mês novo não contam como mês aberto", () => {
    const comFrota = [...novembro, l("2026-12-01", "Frota · Desgaste", 18044.47), l("2026-12-01", "Equipamento · Patinha", 77)];
    expect(mesAberto(comFrota, "2026-12-01")).toBe(false);
    expect(fixosParaAbrir(comFrota, "2026-12-01").map((x) => x.nome)).toEqual(["Galpão", "Casa (Moreno)"]);
  });

  it("mês já aberto não recebe nada (não duplica)", () => {
    expect(fixosParaAbrir([...novembro, l("2026-12-01", "Galpão", 400000)], "2026-12-01")).toEqual([]);
  });

  it("usa o último mês com fixos, mesmo pulando um mês vazio", () => {
    expect(fixosParaAbrir(novembro, "2027-01-01").map((x) => x.mes)).toEqual(["2027-01-01", "2027-01-01"]);
  });

  it("não olha meses posteriores nem o próprio mês", () => {
    expect(fixosParaAbrir([l("2027-02-01", "Galpão", 1)], "2026-12-01")).toEqual([]);
  });

  it("aceita mês com hora (timestamp) vindo do banco", () => {
    expect(fixosParaAbrir([l("2026-11-01T00:00:00", "Galpão", "400000.00")], "2026-12-01")[0].valor).toBe(400000);
  });
});

describe("mesCorrente", () => {
  it("usa o fuso de Recife na virada do mês", () => {
    expect(mesCorrente(new Date("2026-12-01T02:00:00Z"))).toBe("2026-11-01");
    expect(mesCorrente(new Date("2026-12-01T03:00:00Z"))).toBe("2026-12-01");
  });
});

describe("linhasDeEquipamento (cópia do coletor)", () => {
  it("dá o mesmo resultado que a versão do app", () => {
    const eq = [
      { id: "1", nome: "Empilhadeira", setor: "Recebimento", quantidade: 1, custoUnitario: 6000 },
      { id: "2", nome: "Empilhadeira", setor: "Abastecimento", quantidade: 3, custoUnitario: 6000 },
      { id: "3", nome: "Patinha", setor: "Separação", quantidade: 32, custoUnitario: 77 },
      { id: "4", nome: "Patinha", setor: "Separação", quantidade: 4, custoUnitario: 0 },
      { id: "5", nome: "Transpaleteira", setor: "Recebimento", quantidade: 2, custoUnitario: 0 },
      { id: "6", nome: "Patinha Elétrica", setor: "Abastecimento", quantidade: 3, custoUnitario: 450 },
      { id: "7", nome: "Zerada", setor: "Recebimento", quantidade: 0, custoUnitario: 10 },
    ];
    expect(linhasDeEquipamento(eq)).toEqual(linhasTs(eq));
  });
});
