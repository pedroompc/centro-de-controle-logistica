import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { folhasDeItens, renderDanfeHtml, renderDanfesHtml } from "./html";
import { parseNfe } from "@/domain/danfe/parse-nfe";
import type { DanfeWinthor } from "@/data/danfe";

// Reaproveita o XML de exemplo do teste do parser.
const fonte = readFileSync(resolve(process.cwd(), "src/domain/danfe/parse-nfe.test.ts"), "utf8");
const XML = fonte.slice(fonte.indexOf("<?xml"), fonte.indexOf("</nfeProc>") + "</nfeProc>".length);

const wt: DanfeWinthor = {
  numcar: 403183, numtrans: 14986120, codcli: 28975, rca: 718,
  placa: "RZI0E03", ufPlaca: "PE", dtSaidaVeiculo: null, volumes: 15,
};

describe("renderDanfeHtml", () => {
  const html = renderDanfeHtml(parseNfe(XML), wt);

  it("é uma página completa com título da nota", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>DANFE NF-e 2495812</title>");
  });

  it("traz os campos do Winthor no canhoto e a placa do XML", () => {
    expect(html).toContain(
      '<div class="cref"><div>NUMCAR: 403183</div><div>NUMTRANS: 14986120</div><div>CODCLI: 28975</div><div>RCA: 718</div></div>',
    );
    expect(html).toContain("VOLUMES 15");
    expect(html).toContain("ABC1D23"); // placa do XML tem prioridade sobre a do Winthor
    expect(html).toContain("Nº 002.495.812");
    expect(html).toContain("SÉRIE 003");
  });

  it("leiaute da NT 2026.010: logo da DIA, CRT e o bloco do IBS/CBS/IS", () => {
    expect(html).toContain('src="/logo-dia-danfe.png"');
    expect(html).toContain("3 - REGIME NORMAL");
    expect(html).toContain("TIPO DE REGIME DE APURAÇÃO DO IBS E DA CBS");
    expect(html.indexOf("TOTAL DO ICMS / IPI")).toBeLessThan(html.indexOf("TOTAL DO IBS / CBS / IS"));
    expect(html).toContain(">VALOR DA CBS</div><div class=\"v\">3,06</div>");
    expect(html).toContain(">VALOR DO IBS UF</div><div class=\"v\">0,49</div>");
    expect(html).toContain("[cClassTrib 200003]");
    expect(html).toContain("<span>CBS</span><span>0,36%</span>"); // alíquota efetiva (gRed)
    expect(html).toContain("<span>CBS</span><span>0,90%</span>");
    expect(html).toContain("<span>IBS UF</span><span>0,10%</span>");
    expect(html).toContain("CST 000");
    expect(html).toContain("LOTE 123");
  });

  it("quadros facultativos só com dado no XML", () => {
    expect(html).not.toContain("CÁLCULO DO ISSQN");
    expect(html).not.toContain("VALOR DO FCP");
    expect(html).not.toContain("MONOFÁSIC");
    expect(html).not.toContain("QR CODE");
    expect(html).toContain("FATURA / DUPLICATAS");
    expect(html).toContain("TRANSPORTADOR / VOLUMES TRANSPORTADOS");
    expect(html).toContain("<span>IPI</span>"); // item 1 tem IPITrib
    expect(html).not.toContain("<span>IS</span>"); // nenhum item tem IS
  });

  it("folha única: FOLHA 1/1", () => {
    expect(html.match(/<div class="dnf">/g)).toHaveLength(1);
    expect(html).toContain("FOLHA 1/1");
  });

  it("formata documentos, valores e a chave", () => {
    expect(html).toContain("12.345.678/0001-99");
    expect(html).toContain("502,50");
    expect(html).toContain("2626 0912 3456");
    expect(html).toContain("<svg"); // código de barras da chave
  });

  it("escapa texto vindo do XML", () => {
    // No XML o texto vem com entidades; o parser decodifica e o HTML precisa reescapar.
    const sujo = XML.replace("MERCADINHO DO JOAO LTDA", "JOAO &lt;script&gt;x&lt;/script&gt; &amp; CIA");
    const h = renderDanfeHtml(parseNfe(sujo), wt);
    expect(h).not.toContain("<script>x</script>");
    expect(h).toContain("JOAO &lt;script&gt;x&lt;/script&gt; &amp; CIA");
  });
});

describe("renderDanfesHtml", () => {
  const nota = { d: parseNfe(XML), wt };

  it("um DANFE por folha, com o total no título", () => {
    const html = renderDanfesHtml([nota, nota]);
    expect(html.match(/<div class="dnf">/g)).toHaveLength(2);
    expect(html).toContain("<title>DANFEs - 2 notas</title>");
    expect(html).toContain("break-after: page;");
    expect(html).not.toContain("window.print(); }, 300)");
  });

  it("lista o que ficou de fora (só na tela) e chama a impressão quando pedido", () => {
    const html = renderDanfesHtml([nota], ["Pedido 9 sem NF-e"], true);
    expect(html).toContain('<div class="avisos"><p>Pedido 9 sem NF-e</p></div>');
    expect(html).toContain("window.print(); }, 300)");
  });

  it("sem nota nenhuma não chama a impressão", () => {
    expect(renderDanfesHtml([], ["nada"], true)).not.toContain("window.print(); }, 300)");
  });
});

describe("folhas do DANFE", () => {
  it("divide os itens pelo que cabe na 1ª folha e nas demais", () => {
    const n = (q: number) => folhasDeItens(Array.from({ length: q }, (_, i) => i), 12, 30).map((f) => f.length);
    expect(n(0)).toEqual([0]);
    expect(n(12)).toEqual([12]);
    expect(n(13)).toEqual([12, 1]);
    expect(n(12 + 30 + 1)).toEqual([12, 30, 1]);
  });

  it("nota longa: repete o cabeçalho, numera FOLHA x/N e o canhoto e os totais ficam só na 1ª", () => {
    const d = parseNfe(XML);
    const longa = { ...d, itens: Array.from({ length: 40 }, (_, i) => ({ ...d.itens[0], codigo: String(1000 + i) })) };
    const html = renderDanfeHtml(longa, wt);
    const folhas = html.match(/<div class="dnf">/g)?.length ?? 0;
    expect(folhas).toBeGreaterThanOrEqual(2);
    expect(html).toContain(`FOLHA 1/${folhas}`);
    expect(html).toContain(`FOLHA ${folhas}/${folhas}`);
    expect(html.match(/CHAVE DE ACESSO/g)).toHaveLength(folhas);
    expect(html.match(/RECEBEMOS DE/g)).toHaveLength(1);
    expect(html.match(/TOTAL DO IBS \/ CBS \/ IS/g)).toHaveLength(1);
    for (let i = 0; i < 40; i++) expect(html).toContain(`>${1000 + i} - ARROZ`);
  });
});

describe("quadros condicionados (NT 2026.010, item 4.4)", () => {
  it("QR Code, ISSQN, FCP e monofásicos aparecem quando o XML traz", () => {
    const d = parseNfe(XML);
    const cheia = {
      ...d,
      qrCode: "https://www.sefaz.pe.gov.br/nfce?p=26260912345678000199550030024958121136106610|2|1",
      issqn: { valorServicos: "10.00", base: "10.00", valor: "0.50" },
      totais: { ...d.totais, valorFcp: "1.50" },
      totaisRtc: { ...d.totaisRtc!, mono: { ibs: "1.00", cbs: "2.00", ibsReten: null, cbsReten: null } },
    };
    const html = renderDanfeHtml(cheia, wt);
    expect(html).toContain(">QR CODE</div>");
    expect(html.match(/<svg/g)?.length).toBeGreaterThanOrEqual(2); // barras + QR
    expect(html).toContain("CÁLCULO DO ISSQN");
    expect(html).toContain(">VALOR DO FCP</div><div class=\"v\">1,50</div>");
    expect(html).toContain(">VALOR DA CBS MONOFÁSICA</div><div class=\"v\">2,00</div>");
  });
});
