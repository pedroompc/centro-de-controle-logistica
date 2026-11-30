import { describe, it, expect } from "vitest";
import { relatorioPedidosSelecionados } from "./pedidos-relatorio";
import type { PedidoConsulta } from "./pedidos-consulta";

const pedido = (over: Partial<PedidoConsulta> = {}): PedidoConsulta => ({
  numped: 2437002732, data: "2026-11-17", horaPedido: "17:57", diasNoSistema: 6,
  codcli: 35362, cliente: "ADELIA <R> & CIA", fantasia: "SUPERMERCADO MAGALHAES", condVenda: 1,
  endereco: null, bairro: null, cidade: "SAO JOSE DO BELMONTE", uf: "PE",
  codRca: 2437, rca: "D VANESSA", posicao: "F", codMotorista: 1, numcar: 405702,
  motorista: "JOSE MESSIAS", dataFaturamento: "2026-11-19", notaFiscal: 2566871,
  valor: 22.84, peso: 1.5, qtdItens: 1, temDevolucao: false, motivoDevolucao: null,
  emitente: null, emitidoPelaForcaDeVendas: false, emissao: null, liberadoPor: null, liberadoEm: null,
  faturadoEm: null, nfOrigemDevolucao: null, nfDevolucao: null, foneRca: null, obsPedido: null, obsEntrega: null,
  ...over,
});

describe("relatorioPedidosSelecionados", () => {
  const html = relatorioPedidosSelecionados(
    [pedido(), pedido({ numped: 2670000968, notaFiscal: null, posicao: "L", condVenda: 5, valor: 100, peso: 20, fantasia: null, temDevolucao: true })],
    new Date(2026, 10, 26, 9, 5),
  );

  it("uma linha por pedido, na ordem dada, com os totais", () => {
    expect(html.match(/<tr>\n<td class="n">/g)).toHaveLength(2);
    expect(html.indexOf("2437002732")).toBeLessThan(html.indexOf("2670000968"));
    expect(html).toContain("Total · 2 pedidos");
    expect(html).toContain("R$ 122,84");
    expect(html).toContain("2 pedidos</b> · 1 com nota");
  });

  it("cliente com código e fantasia, tipo de venda e posição por extenso", () => {
    expect(html).toContain("Cód. 35362 · SUPERMERCADO MAGALHAES");
    expect(html).toContain("Bonificação");
    expect(html).toContain("Faturado");
    expect(html).toContain("Liberado");
    expect(html).toContain("17/11/26");
    expect(html).toContain('<span class="dev">devolução</span>');
  });

  it("escapa o texto do banco e sai em A4 deitado", () => {
    expect(html).toContain("ADELIA &lt;R&gt; &amp; CIA");
    expect(html).not.toContain("ADELIA <R>");
    expect(html).toContain("size: A4 landscape");
    expect(html).toContain("<title>Pedidos selecionados - 2 pedidos - 26-11-2026</title>");
  });
});
