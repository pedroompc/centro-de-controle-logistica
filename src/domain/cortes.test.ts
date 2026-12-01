import { describe, it, expect } from "vitest";
import { lerMotivo, resumoCortes, taxaCorte, filtrarCortes, rotuloFiltro, cortesParaCsv, variacaoCorte, variacaoTaxaCorte, serieDiaria, serieHoraria, porProdutoDetalhado, cortesParaTV, serieSemanal, variacaoPct, PISO_CORTES, type LinhaCorte } from "./cortes";
import { lerPeriodo } from "./periodo";

describe("lerMotivo", () => {
  it("separa motivo e usuário do texto do Harpia", () => {
    expect(lerMotivo("1.HARPIA - FALTA DE MERCADORIA - Usuário: 27-CONF EDIVALDO")).toEqual({
      origem: "Separação (Harpia)",
      motivo: "Falta de mercadoria",
      usuario: "CONF EDIVALDO",
    });
  });
  it("Harpia sem motivo vira 'Sem justificativa'", () => {
    expect(lerMotivo("2.HARPIA -  - Usuário: 33-FAT RUBEN")).toEqual({ origem: "Separação (Harpia)", motivo: "Sem justificativa", usuario: "FAT RUBEN" });
  });
  it("texto digitado no Winthor fica como motivo, sem usuário", () => {
    expect(lerMotivo("ERRO DE DIGITACAO")).toEqual({ origem: "Winthor", motivo: "Erro de digitacao", usuario: null });
    expect(lerMotivo("falta de mercadoria").motivo).toBe("Falta de mercadoria");
    expect(lerMotivo(null)).toEqual({ origem: "Winthor", motivo: "Sem justificativa", usuario: null });
  });
});

const linha = (over: Partial<LinhaCorte>): LinhaCorte => ({
  dia: "2026-10-05", numped: 1, numcar: 10, codprod: 100, produto: "ARROZ", codfornec: 5, fornecedor: "FORN A",
  comprador: "JOAO", codcli: 7, cliente: "MERCADO X", qt: 2, valor: 50, custo: 30, kg: 10,
  motivo: "1.HARPIA - FALTA DE MERCADORIA - Usuário: 3-ADM GABRIEL", temPedido: true, hora: 22, ...over,
});

describe("resumoCortes", () => {
  const ls = [
    linha({}),
    linha({ numped: 2, codprod: 200, produto: "FEIJAO", valor: 30, motivo: "1.HARPIA - AVARIA - Usuário: 3-ADM GABRIEL" }),
    linha({ numped: 2, codprod: 100, valor: 20, dia: "2026-10-06", motivo: "ERRO DE DIGITACAO", codcli: 8, cliente: "LOJA Y" }),
  ];

  it("totais e agrupamentos ordenados pelo valor", () => {
    const r = resumoCortes(ls);
    expect(r).toMatchObject({ valor: 100, itens: 3, pedidos: 2, skus: 2, clientes: 2, kg: 30, harpia: 80 });
    expect(r.porMotivo.map((g) => [g.rotulo, g.valor])).toEqual([["Falta de mercadoria", 50], ["Avaria", 30], ["Erro de digitacao", 20]]);
    expect(r.porProduto[0]).toMatchObject({ rotulo: "100 · ARROZ", valor: 70, itens: 2, pedidos: 2 });
    expect(r.porUsuario).toEqual([expect.objectContaining({ rotulo: "ADM GABRIEL", valor: 80 })]);
    expect(r.porOrigem.map((g) => g.rotulo)).toEqual(["Separação (Harpia)", "Winthor"]);
  });

  it("recorte de um dia; o calendário continua com o mês todo", () => {
    const r = resumoCortes(ls, "2026-10-06");
    expect(r.valor).toBe(20);
    expect(r.porDia.get("2026-10-05")).toBe(80);
  });
});

describe("taxaCorte", () => {
  it("corte ÷ (corte + venda líquida)", () => {
    expect(taxaCorte(50, 950)).toBeCloseTo(0.05);
    expect(taxaCorte(10, null)).toBeNull();
    expect(taxaCorte(0, 0)).toBeNull();
  });
});

describe("filtrarCortes", () => {
  const ls = [
    linha({}),
    linha({ numped: 2, codprod: 200, produto: "FEIJAO", valor: 30, motivo: "1.HARPIA - AVARIA - Usuário: 3-ADM GABRIEL" }),
    linha({ numped: 3, valor: 20, motivo: "ERRO DE DIGITACAO", codfornec: 9, fornecedor: "FORN B" }),
  ];

  it("usa a mesma chave do agrupamento e combina filtros", () => {
    expect(filtrarCortes(ls, {}).length).toBe(3);
    expect(filtrarCortes(ls, { usuario: "ADM GABRIEL" }).map((l) => l.numped)).toEqual([1, 2]);
    expect(filtrarCortes(ls, { usuario: "ADM GABRIEL", motivo: "Avaria" }).map((l) => l.numped)).toEqual([2]);
    expect(filtrarCortes(ls, { fornecedor: "9" }).map((l) => l.numped)).toEqual([3]);
    expect(filtrarCortes(ls, { produto: "100" }).length).toBe(2);
  });

  it("rótulo do filtro vem do dado", () => {
    expect(rotuloFiltro(ls, "fornecedor", "9")).toBe("FORN B");
    expect(rotuloFiltro(ls, "produto", "200")).toBe("200 · FEIJAO");
    expect(rotuloFiltro(ls, "cliente", "999")).toBe("999");
  });
});

describe("cortesParaCsv", () => {
  const csv = cortesParaCsv([
    linha({ dia: "2026-10-06", valor: 12.5, produto: 'BISCOITO "RECHEADO"' }),
    linha({ dia: "2026-10-05", valor: 1234.567, cliente: null, codcli: null }),
  ]);
  const [cab, l1, l2] = csv.replace("﻿", "").split("\n");

  it("abre com BOM e cabeçalho separado por ;", () => {
    expect(csv.startsWith("﻿")).toBe(true);
    expect(cab.split(";")).toHaveLength(17);
  });

  it("ordena por data, formata data/decimais e lê motivo e usuário", () => {
    expect(l1.startsWith("05/10/2026;22h;1;10;100;")).toBe(true);
    expect(l1).toContain(";1234,57;");
    expect(l1).toContain(';"Falta de mercadoria";"ADM GABRIEL"');
    expect(l2).toContain('"BISCOITO ""RECHEADO"""');
  });
});

describe("comparação com o mês anterior", () => {
  it("variação relativa: subir piora, cair não", () => {
    expect(variacaoCorte(50650, 92382, "set")).toEqual({ texto: "−45% vs set", piorou: false });
    expect(variacaoCorte(120, 100, "set")).toEqual({ texto: "+20% vs set", piorou: true });
    expect(variacaoCorte(100, 100, "set")).toEqual({ texto: "0% vs set", piorou: false });
    expect(variacaoCorte(10, 0, "set")).toBeNull();
  });

  it("taxa compara em pontos percentuais, não em %", () => {
    expect(variacaoTaxaCorte(0.0009, 0.002, "set")).toEqual({ texto: "−0,11 p.p. vs set", piorou: false });
    expect(variacaoTaxaCorte(0.003, 0.002, "set")).toEqual({ texto: "+0,10 p.p. vs set", piorou: true });
    expect(variacaoTaxaCorte(null, 0.002, "set")).toBeNull();
  });
});

describe("serieDiaria", () => {
  it("preenche os dias sem corte com zero, inclusive a virada de mês", () => {
    const s = serieDiaria(new Map([["2026-10-31", 5]]), "2026-10-30", "2026-11-01");
    expect(s).toEqual([
      { dia: "2026-10-30", valor: 0 },
      { dia: "2026-10-31", valor: 5 },
      { dia: "2026-11-01", valor: 0 },
    ]);
  });
});

describe("filtro de origem", () => {
  it("separa o que veio do Harpia do que foi digitado no Winthor", () => {
    const ls = [linha({}), linha({ numped: 9, motivo: "ERRO DE DIGITACAO", valor: 7 })];
    expect(filtrarCortes(ls, { origem: "Winthor" }).map((l) => l.numped)).toEqual([9]);
  });
});

describe("por hora", () => {
  it("filtra pela hora do corte e a série começa às 7h", () => {
    const ls = [linha({}), linha({ numped: 2, hora: 3, valor: 5 }), linha({ numped: 3, hora: null })];
    expect(filtrarCortes(ls, { hora: "03" }).map((l) => l.numped)).toEqual([2]);
    const s = serieHoraria(resumoCortes(ls).porHora);
    expect(s).toHaveLength(24);
    expect(s[0]).toEqual({ chave: "07", hora: 7, valor: 0 });
    expect(s.find((h) => h.hora === 22)?.valor).toBe(50);
    expect(s.find((h) => h.hora === 3)?.valor).toBe(5);
  });
});

describe("porProdutoDetalhado", () => {
  it("junta por produto com cargas, pedidos, clientes, último dia e motivo de maior valor", () => {
    const ls = [
      linha({}),
      linha({ numped: 2, numcar: 11, codcli: 8, dia: "2026-10-09", valor: 30, motivo: "ERRO DE DIGITACAO" }),
      linha({ numped: 2, numcar: 11, codprod: 200, produto: "FEIJAO", valor: 5 }),
    ];
    const [arroz, feijao] = porProdutoDetalhado(ls);
    expect(arroz).toMatchObject({ codprod: 100, valor: 80, itens: 2, pedidos: 2, clientes: 2, cargas: 2, ultimoDia: "2026-10-09", motivo: "Falta de mercadoria" });
    expect(feijao).toMatchObject({ codprod: 200, valor: 5, pedidos: 1 });
  });
});

describe("cortesParaTV", () => {
  const base = { numcar: null, codfornec: null, fornecedor: null, comprador: null, cliente: null, kg: 0, temPedido: true, hora: 10, produto: "P", custo: 0 };
  const l = (dia: string, valor: number, motivo: string, codprod = 1, numped = 1, codcli: number | null = 9) => ({ ...base, dia, valor, qt: 1, motivo, codprod, numped, codcli });
  it("agrega sem R$ nos rankings e preenche os dias sem corte", () => {
    const tv = cortesParaTV(
      [
        l("2026-11-01", 75, "1.HARPIA - FALTA DE MERCADORIA - Usuário: 27-CONF EDIVALDO"),
        l("2026-11-03", 25, "ERRO DE DIGITACAO", 2, 2),
      ],
      [l("2026-10-05", 40, "X")],
      "2026-11-01",
      "2026-11-03",
    );
    expect(tv.valor).toBe(100);
    expect(tv.valorAnt).toBe(40);
    expect(tv.itens).toBe(2);
    expect(tv.pedidos).toBe(2);
    expect(tv.harpia).toBe(0.75);
    expect(tv.porDia).toEqual([
      { dia: "2026-11-01", itens: 1 },
      { dia: "2026-11-02", itens: 0 },
      { dia: "2026-11-03", itens: 1 },
    ]);
    expect(tv.motivos[0]).toEqual({ rotulo: "Falta de mercadoria", parte: 0.75, itens: 1 });
    expect(tv.usuarios).toEqual([{ rotulo: "CONF EDIVALDO", parte: 0.75, itens: 1 }]);
  });
});

import { serieMensalCortes } from "./cortes";

describe("serieMensalCortes", () => {
  it("agrupa por mês do período, com zero nos meses sem corte", () => {
    const porDia = new Map([["2026-07-03", 10], ["2026-07-20", 5], ["2026-09-01", 7]]);
    expect(serieMensalCortes(porDia, { de: "2026-07-01", ate: "2026-09-30" })).toEqual([
      { mes: "2026-07-01", valor: 15 }, { mes: "2026-08-01", valor: 0 }, { mes: "2026-09-01", valor: 7 },
    ]);
  });
});

describe("layout Flask: custo, conferente, semanas", () => {
  it("resumo soma o custo", () => {
    expect(resumoCortes([linha({}), linha({ custo: 12.5 })]).custo).toBe(42.5);
  });

  it("produto: conferente de maior valor e cliente só quando único", () => {
    const [p] = porProdutoDetalhado([
      linha({ valor: 10, motivo: "1.HARPIA - FALTA - Usuário: 1-CONF ANA" }),
      linha({ valor: 30, numped: 2, motivo: "1.HARPIA - FALTA - Usuário: 2-CONF BIA" }),
    ]);
    expect(p.conferente).toBe("CONF BIA");
    expect(p.cliente).toBe("MERCADO X");
    const [q] = porProdutoDetalhado([linha({}), linha({ codcli: 8, cliente: "OUTRO", motivo: "ERRO" })]);
    expect(q.cliente).toBeNull();
    const [w] = porProdutoDetalhado([linha({ motivo: "ERRO DE DIGITACAO" })]);
    expect(w.conferente).toBeNull();
  });

  it("semana do mês: 1–7, 8–14…; vários meses levam o mês no rótulo", () => {
    const um = serieSemanal(new Map([["2026-10-01", 5], ["2026-10-07", 5], ["2026-10-08", 2], ["2026-10-31", 1]]));
    expect(um).toEqual([
      { chave: "2026-10-1", rotulo: "Semana 1", valor: 10 },
      { chave: "2026-10-2", rotulo: "Semana 2", valor: 2 },
      { chave: "2026-10-5", rotulo: "Semana 5", valor: 1 },
    ]);
    const dois = serieSemanal(new Map([["2026-09-30", 1], ["2026-10-01", 1]]));
    expect(dois.map((s) => s.rotulo)).toEqual(["Semana 5 · 09/26", "Semana 1 · 10/26"]);
  });

  it("variação %", () => {
    expect(variacaoPct(120, 100)).toBeCloseTo(0.2);
    expect(variacaoPct(5, 0)).toBeNull();
  });
});

describe("PISO_CORTES", () => {
  it("deixa escolher meses de 2026 antes de julho (ex.: maio)", () => {
    const hoje = new Date(2026, 11, 1);
    expect(lerPeriodo({ mes: "2026-05" }, { piso: PISO_CORTES, hoje })).toEqual({ de: "2026-05-01", ate: "2026-05-31" });
    expect(lerPeriodo({ de: "2026-05-01", ate: "2026-05-31" }, { piso: PISO_CORTES, hoje })).toEqual({ de: "2026-05-01", ate: "2026-05-31" });
    expect(lerPeriodo({ de: "2025-11-01", ate: "2026-02-10" }, { piso: PISO_CORTES, hoje })).toEqual({ de: "2026-01-01", ate: "2026-02-10" });
  });
});
