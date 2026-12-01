import { toSVG } from "bwip-js/node";
import type { DanfeData, DanfeItem } from "@/domain/danfe/parse-nfe";
import type { DanfeWinthor } from "@/data/danfe";

// DANFE em HTML copiando o layout que o Winthor imprime (ReportBuilder): folha
// A4 de 595 × 842 pt e cada quadro/texto na MESMA posição, em pt, medida das
// notas do Winthor (NF 2499092 = 1 folha; NF 2532595 = 2 folhas). Rótulos em
// Courier New 5pt, valores em Arial 7pt, itens em Arial 6pt.
//
// Folhas como no Winthor: a 1ª leva até 26 itens e termina em "CONTINUA NA
// PRÓXIMA PÁGINA"; as seguintes repetem canhoto e cabeçalho e trazem só os
// itens (o quadro do tamanho deles) e "FIM DOS PRODUTOS". "FL x of N" em cada.
//
// Tudo em posição absoluta (nada de tabela): o html2canvas do "Salvar PDF"
// recorta certo cada caixa, e a impressão sai igual à tela.

const esc = (v: unknown): string =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const n2 = (v: string | number | null | undefined): string =>
  Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtd = (v: string | null | undefined): string =>
  Number(v || 0).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
// "2026-09-14T08:30:00-03:00" → "14/09/2026" (lê o texto do XML, sem fuso).
const data = (iso: string | null | undefined): string =>
  iso ? iso.slice(0, 10).split("-").reverse().join("/") : "";
const hora = (iso: string | null | undefined): string => (iso && iso.length >= 16 ? iso.slice(11, 16) : "");

function doc(v: string | null | undefined): string {
  const x = String(v ?? "").replace(/\D/g, "");
  if (x.length === 14) return x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (x.length === 11) return x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return x;
}

const cep = (v: string | null | undefined): string => String(v ?? "").replace(/^(\d{5})(\d{3})$/, "$1-$2");

// ---------------------------------------------------------------------------
// Primitivas (coordenadas em pt, origem no canto da folha)

const pt = (v: number) => `${Math.round(v * 100) / 100}pt`;

/** Quadro de borda fina. `r` = raio do canto (0 = canto vivo). */
const quadro = (x1: number, y1: number, x2: number, y2: number, r = 2.9): string =>
  `<div class="q" style="left:${pt(x1)};top:${pt(y1)};width:${pt(x2 - x1)};height:${pt(y2 - y1)};border-radius:${pt(r)}"></div>`;

type Fonte = "r" | "v" | "vb" | "c" | "cb"; // rótulo Courier, valor Arial, Arial negrito, Courier, Courier negrito
const FAMILIA: Record<Fonte, string> = { r: "c", v: "a", vb: "a b", c: "c", cb: "c b" };

/** Texto com o topo em `y`; `alinhar` decide se `x` é a esquerda, o centro ou a direita. */
function texto(
  x: number,
  y: number,
  tam: number,
  conteudo: string,
  { f = "v", alinhar = "e", larg }: { f?: Fonte; alinhar?: "e" | "c" | "d"; larg?: number } = {},
): string {
  // Topo da caixa a partir do topo do texto medido no PDF do Winthor (Arial e Courier têm ascendentes diferentes).
  const topo = pt(y + tam * (FAMILIA[f].startsWith("a") ? 0.06 : -0.08));
  const base = `top:${topo};font-size:${pt(tam)}`;
  const classe = `t ${FAMILIA[f]}`;
  if (alinhar === "d") return `<div class="${classe}" style="${base};right:${pt(595 - x)};text-align:right">${conteudo}</div>`;
  if (alinhar === "c") return `<div class="${classe}" style="${base};left:${pt(x - 150)};width:300pt;text-align:center">${conteudo}</div>`;
  return `<div class="${classe}" style="${base};left:${pt(x)}${larg ? `;width:${pt(larg)}` : ""}">${conteudo}</div>`;
}

/** Rótulo Courier 5pt em caixa alta. */
const rotulo = (x: number, y: number, t: string) => texto(x, y, 5, t, { f: "r" });

function codigoDeBarras(chave: string): string {
  if (!/^\d{44}$/.test(chave)) return "";
  try {
    // Code 128 (o bwip-js usa o subconjunto C sozinho para só dígitos, como pede o manual do DANFE).
    return toSVG({ bcid: "code128", text: chave, height: 12, includetext: false }).replace("<svg ", '<svg preserveAspectRatio="none" ');
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Produtos

// Colunas (bordas em pt) e onde cada valor encosta.
const COL = [18, 48.2, 248.8, 281.5, 300.2, 324.4, 352.1, 383.8, 424.1, 472, 505.8, 532.8, 557.6, 577.8];
const CABECALHO = ["Código", "DESCRIÇÃO DO PRODUTO/SERVIÇO", "NCM/SH", "CST", "CFOP", "UND", "QTD", "V. UN.", "V. TOTAL", "V. ICMS", "V.ICMS ST", "ALIQ.<br>ICMS", "ALIQ.<br>IPI"];
// Recuo à direita de cada coluna numérica (medido no Winthor).
const RECUO_DIR = [0, 0, 0, 0, 0, 0, 4.3, 4.2, 4.9, 3.4, 2.6, 4.9, 4.9];

const ITENS_FOLHA_1 = 26;
const ITENS_DEMAIS = 72;
const PASSO_ITEM = 8.24; // altura de cada linha de item, em pt

function celulasItem(i: DanfeItem): string[] {
  return [
    esc(i.codigo), esc(i.descricao), esc(i.ncm), esc(i.cst), esc(i.cfop), esc(i.unidade),
    qtd(i.quantidade), n2(i.valorUnitario), n2(i.valorTotal), n2(i.valorIcms), n2(i.valorIcmsSt), n2(i.aliqIcms), n2(i.aliqIpi),
  ];
}

/** Quadro de produtos: cabeçalho em `topo`, itens a partir de `topoItens` com passo `passo`, fundo em `fundo`. */
function quadroProdutos(itens: DanfeItem[], topo: number, fimCab: number, topoItens: number, passo: number, fundo: number): string {
  // Linhas pares com fundo cinza claro (#F0F0F0), como no Winthor; por baixo das linhas das colunas.
  const zebra = itens
    .map((_, n) => (n % 2 === 1 ? `<div class="zebra" style="left:${pt(COL[0])};top:${pt(topoItens + n * passo - 0.5)};width:${pt(COL[COL.length - 1] - COL[0])};height:${pt(passo)}"></div>` : ""))
    .join("");
  const partes: string[] = [zebra, quadro(COL[0], topo, COL[COL.length - 1], fundo, 2.9)];
  partes.push(`<div class="lh" style="left:${pt(COL[0])};top:${pt(fimCab)};width:${pt(COL[COL.length - 1] - COL[0])}"></div>`);
  for (let c = 1; c < COL.length - 1; c++) {
    partes.push(`<div class="lv" style="left:${pt(COL[c])};top:${pt(topo)};height:${pt(fundo - topo)}"></div>`);
  }
  CABECALHO.forEach((cab, c) => {
    const y = topo + 2.7;
    if (c === 0) partes.push(rotulo(21, y, cab));
    else if (c === 1) partes.push(rotulo(52.5, y, cab));
    else partes.push(texto((COL[c] + COL[c + 1]) / 2, y, 5, cab, { f: "r", alinhar: "c" }).replace("width:300pt", `width:300pt;line-height:0.9`));
  });
  itens.forEach((item, n) => {
    const y = topoItens + n * passo;
    const v = celulasItem(item);
    partes.push(texto(COL[0] + 3.8, y, 6, v[0], { larg: COL[1] - COL[0] - 4.5 }));
    partes.push(texto(56.3, y, 6, v[1], { larg: COL[2] - 56.3 - 1 }));
    partes.push(texto(COL[2] + 1, y, 6, v[2], { larg: COL[3] - COL[2] - 1.5 }));
    for (let c = 3; c <= 5; c++) partes.push(texto((COL[c] + COL[c + 1]) / 2, y, 6, v[c], { alinhar: "c" }));
    for (let c = 6; c <= 12; c++) partes.push(texto(COL[c + 1] - RECUO_DIR[c], y, 6, v[c], { alinhar: "d" }));
  });
  return partes.join("");
}

// ---------------------------------------------------------------------------
// Blocos que se repetem em toda folha (canhoto + cabeçalho)

function canhotoECabecalho(d: DanfeData, wt: DanfeWinthor, folha: number, totalFolhas: number): string {
  const emit = d.emitente;
  const end = emit.endereco;
  const numero = !end.numero || end.numero === "0" ? "S/N" : esc(end.numero);
  const chaveFmt = d.chave.replace(/(\d{4})(?=\d)/g, "$1 ");
  // O Winthor usa Arial Unicode negrito aqui: a linha desce ~2,6 pt em relação ao topo medido.
  const ref = (y: number, r: string, v: unknown) => texto(433, y + 2.6, 8, r, { f: "vb", alinhar: "d" }) + texto(438.6, y + 2.6, 8, esc(v));

  return [
    // Canhoto
    quadro(18, 18, 499.7, 64.1),
    texto(21, 21.7, 8, `RECEBEMOS DE ${esc(emit.nome)}`),
    texto(21.8, 33.7, 8, "OS PRODUTOS CONSTANTES DA NOTA FISCAL INDICADA AO LADO"),
    quadro(18, 43.2, 79.9, 64.1),
    quadro(79.9, 43.2, 499.7, 64.1),
    rotulo(20.3, 45.1, "DATA DE RECEBIMENTO"),
    rotulo(82, 45.1, `IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR DA RAZAO&nbsp;&nbsp; ${esc(d.destinatario.nome)}`),
    ref(20.2, "NUMCAR:", wt.numcar),
    ref(31.4, "NUMTRANS:", wt.numtrans),
    ref(42.7, "CODCLI:", wt.codcli),
    ref(53.2, "RCA:", wt.rca),
    quadro(499.7, 18, 577.8, 63),
    texto(526.5, 22, 10, "NF-e"),
    texto(506.3, 37, 10, `Nº. <span style="font-size:8pt">${esc(d.ide.numero)}</span>`),
    texto(505.5, 51.2, 10, `SÉRIE ${esc(d.ide.serie)}`),
    `<div class="corte"></div>`,

    // Emitente
    quadro(18, 73.8, 236.2, 149.4, 0),
    `<img class="logo" src="/logo-dia-danfe-winthor.jpg" alt="DIA Distribuição">`,
    texto(98.2, 76.2, 7, "Identificação do Emitente", { f: "cb" }),
    texto(98.2, 85.2, 6, esc(emit.nome)),
    `<div class="t a" style="left:98.2pt;top:93.9pt;width:137pt;font-size:6pt;line-height:1.17;white-space:normal">${esc(end.logradouro)} - ${numero} - ${esc(end.bairro)} - ${esc(end.municipio)} - ${esc(end.uf)} - ${esc(cep(end.cep))}</div>`,
    texto(98.2, 127.7, 8, "Telefone:"),
    texto(135.4, 130, 7.5, esc(end.fone)),
    texto(98.2, 139.5, 8, `E-mail:&nbsp; <span class="link">dia@diadistribuicao.com.br</span>`),

    // DANF-e
    texto(284.7, 76.6, 14, "DANF-e", { f: "cb", alinhar: "c" }),
    texto(283.9, 89.7, 7, "Documento Auxíliar da", { f: "c", alinhar: "c" }),
    texto(283.9, 97.4, 7, "Nota Fiscal", { f: "c", alinhar: "c" }),
    texto(237.5, 109.2, 7, "0 - ENTRADA", { f: "c" }),
    texto(237.2, 119.7, 7, "1 - SAÍDA", { f: "c" }),
    quadro(294.5, 108.4, 314.3, 127.4, 0),
    texto(304.4, 114.6, 10, esc(d.ide.tipo), { alinhar: "c" }),
    texto(237.8, 129.6, 7.5, `Nº.&nbsp; ${esc(d.ide.numero)}`),
    texto(237.8, 139.3, 7.5, `SÉRIE ${esc(d.ide.serie)}`),
    texto(270, 137.9, 14.6, `FL ${folha} of ${totalFolhas}`),

    // Chave
    quadro(333.7, 74.5, 577.8, 113.4, 0),
    `<div class="barras">${codigoDeBarras(d.chave)}</div>`,
    quadro(333.7, 113.4, 577.8, 133.2),
    rotulo(336.8, 114.8, "CHAVE DE ACESSO"),
    texto(336, 123.6, 7, chaveFmt),
    quadro(333.7, 133.2, 577.8, 172.1),
    texto(455.7, 142.3, 8, "Consulta de autenticidade no portal nacional da", { f: "c", alinhar: "c" }),
    texto(455.7, 150.8, 8, "NF-e www.nfe.fazenda.gov.br/portal", { f: "c", alinhar: "c" }),

    // Natureza + inscrições + protocolo
    quadro(18, 150.5, 333.7, 172.1),
    rotulo(21.8, 153.1, "NATUREZA DE OPERAÇÃO"),
    texto(22.5, 160.3, 7, esc(d.ide.naturezaOperacao)),
    quadro(18, 172.1, 123.8, 191.9),
    quadro(123.8, 172.1, 228.6, 191.9),
    quadro(228.6, 172.1, 333.7, 191.9),
    quadro(333.7, 172.1, 577.8, 191.9),
    rotulo(21.8, 173.3, "INSCRIÇÃO ESTADUAL"),
    texto(21, 180.6, 7, esc(emit.ie)),
    rotulo(126, 173.3, "INSC. EST. DO SUBST. TRIBUTARIO"),
    texto(126, 180.6, 7, esc(emit.iest)),
    rotulo(232.5, 173.3, "CNPJ"),
    texto(231.7, 180.6, 7, doc(emit.documento)),
    texto(340.5, 173.3, 5, "Protocolo de Autorização(Data e Hora)", { f: "c" }),
    texto(340.5, 181.3, 7, esc(d.protocolo)),
    texto(474, 181.3, 7, `${data(d.dataAutorizacao)} ${esc((d.dataAutorizacao ?? "").slice(11, 19))}`),
  ].join("");
}

// ---------------------------------------------------------------------------
// Resto da 1ª folha

function corpoPrimeiraFolha(d: DanfeData, wt: DanfeWinthor): string {
  const dest = d.destinatario;
  const de = dest.endereco;
  const tot = d.totais;
  const tr = d.transporte;
  const transp = tr.transportadora;
  const vol = tr.volumes;
  const placa = tr.veiculo?.placa || wt.placa || "";
  const ufPlaca = tr.veiculo?.uf || wt.ufPlaca || "";
  const saidaVeiculo = wt.dtSaidaVeiculo ? wt.dtSaidaVeiculo.toLocaleDateString("pt-BR") : "";
  const dataSaida = d.ide.dataSaida;

  // Fatura: até 4 parcelas por linha, como no Winthor (passo de 147 pt).
  const parcelas = d.duplicatas.map((p, i) => {
    const [a, m, dia] = String(p.vencimento ?? "").split("-");
    const venc = dia ? `${dia}/${m}/${a.slice(2)}` : "";
    const x = 23 + (i % 4) * 147;
    const y = 273.9 + Math.floor(i / 4) * 12.5;
    const t = d.duplicatas.length > 4 ? 6.5 : 8;
    return [
      texto(x + 6.2, y, 4, "Venc."),
      texto(x + 52.6, y, 4, "VALOR"),
      texto(x, y + (d.duplicatas.length > 4 ? 4.5 : 5.5), t, venc),
      texto(x + 45.9, y + (d.duplicatas.length > 4 ? 4.5 : 5.7), t, n2(p.valor)),
    ].join("");
  });

  // Informações complementares: o XML separa as linhas com "//" e às vezes repete a linha do RCA.
  const linhasInf = [
    ...new Set(
      String(d.informacoesComplementares ?? "")
        .split("//")
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];

  const val = (xDir: number, y: number, v: string) => texto(xDir, y, 7, v, { alinhar: "d" });

  return [
    // Destinatário
    texto(20.3, 195.5, 7, "DESTINATÁRIO/REMETENTE", { f: "c" }),
    quadro(18, 202.7, 363.6, 223.2), quadro(363.6, 202.7, 469.1, 223.2), quadro(471.6, 202.7, 577.8, 223.2),
    rotulo(23.2, 204.8, "NOME/RAZÃO SOCIAL"), texto(24.7, 212.8, 7, esc(dest.nome), { larg: 337 }),
    rotulo(367.5, 205.6, "CNPJ/CPF"), texto(367.5, 212.8, 7, doc(dest.documento)),
    rotulo(476.3, 204.8, "DATA DA EMISSÃO"), texto(477, 212.8, 7, data(d.ide.dataEmissao)),

    quadro(18, 223.2, 297.4, 243.7), quadro(297.4, 223.2, 469.1, 243.7), quadro(471.6, 223.2, 577.8, 243.7),
    rotulo(23.2, 225.1, "LOGRADOURO"), texto(20.3, 233.8, 7, esc(de.logradouro), { larg: 155 }),
    rotulo(177.7, 225.1, "NÚMERO"), texto(177.7, 233.8, 7, esc(de.numero), { larg: 29 }),
    rotulo(210, 225.1, "COMPLEMENTO"), texto(207.8, 233.8, 7, esc(de.complemento), { larg: 88 }),
    rotulo(301.5, 225.8, "BAIRRO/DISTRITO"), texto(298.5, 233.8, 7, esc(de.bairro), { larg: 169 }),
    rotulo(476.3, 225.1, "DATA DA ENTRADA/SAÍDA"), texto(477, 233.8, 7, data(dataSaida)),

    quadro(18, 243.7, 84.6, 263.9), quadro(84.6, 243.7, 231.5, 263.9), quadro(231.5, 243.7, 335.2, 263.9),
    quadro(335.2, 243.7, 363.2, 263.9), quadro(363.2, 243.7, 469.1, 263.9), quadro(471.6, 243.7, 577.8, 263.9),
    rotulo(24, 246.1, "CEP"), texto(22.5, 253.3, 7, esc(de.cep)),
    rotulo(87.7, 245.3, "MUNICÍPIO"), texto(87, 253.3, 7, esc(de.municipio), { larg: 143 }),
    texto(235.5, 246.1, 5, "Telefone/Fax", { f: "c" }), texto(234, 253.3, 7, esc(de.fone)),
    rotulo(339, 245.3, "UF"), texto(341.3, 253.3, 7, esc(de.uf)),
    rotulo(366.7, 245.3, "INSCRIÇÃO ESTADUAL"), texto(366.7, 253.3, 7, esc(dest.ie)),
    rotulo(476.3, 245.3, "HORA DE SAÍDA"), texto(478.5, 252.6, 7, hora(dataSaida || d.ide.dataEmissao)),

    // Fatura
    texto(20.3, 266.7, 7, "FATURA", { f: "c" }),
    quadro(18, 273.6, 573.1, 299.5),
    ...parcelas,

    // Cálculo do imposto
    texto(20.3, 301.2, 7, "CÁLCULO DO IMPOSTO", { f: "c" }),
    quadro(18, 307.1, 130.3, 326.9), quadro(130.3, 307.1, 241.9, 326.9), quadro(241.9, 307.1, 353.9, 326.9),
    quadro(353.9, 307.1, 465.5, 326.9), quadro(465.5, 307.1, 577.8, 326.9),
    rotulo(23.2, 309.6, "BASE DE CÁLCULO DE ICMS"), val(127.1, 317.1, n2(tot.baseIcms)),
    rotulo(134.2, 309.6, "VALOR DO ICMS"), val(232.8, 317.1, n2(tot.valorIcms)),
    rotulo(247.5, 310.1, "BASE DE CÁLCULO DO ICMS ST."), val(345.2, 317.1, n2(tot.baseIcmsSt)),
    rotulo(358.5, 310.1, "VALOR DO ICMS SUBSTITUIÇÃO"), val(459.2, 317.1, n2(tot.valorIcmsSt)),
    rotulo(471, 310.1, "VALOR TOTAL DOS PRODUTOS"), val(571.8, 317.1, n2(tot.valorProdutos)),

    quadro(18, 326.9, 112.7, 347), quadro(112.7, 326.9, 205.6, 347), quadro(205.6, 326.9, 298.8, 347),
    quadro(298.8, 326.9, 392, 347), quadro(392, 326.9, 484.9, 347), quadro(484.9, 326.9, 577.8, 347),
    rotulo(23.2, 328.6, "VALOR DO FRETE"), val(107.5, 336.6, n2(tot.valorFrete)),
    rotulo(116.2, 328.6, "VALOR DO SEGURO"), val(200.6, 336.6, "R$ " + n2(tot.valorSeguro)),
    rotulo(209.3, 328.6, "VALOR DO DESCONTO"), val(296.5, 336.6, n2(tot.desconto)),
    rotulo(302.2, 328.6, "OUTRAS DESPESAS ACESSÓRIAS"), val(385.7, 336.6, n2(tot.outras)),
    rotulo(396.8, 328.6, "VALOR DO IPI"), val(480.2, 336.6, n2(tot.valorIpi)),
    rotulo(489.8, 328.6, "VALOR TOTAL DA NOTA"), val(572.6, 336.6, n2(tot.valorNota)),

    // Transportador / volumes
    texto(20.3, 349.2, 7, "TRANSPORTADOR/VOLUMES TRANSPORTADOS", { f: "c" }),
    texto(222.7, 350.3, 5, esc(saidaVeiculo), { f: "c" }),
    quadro(18, 356, 262.1, 376.6), quadro(262.1, 356, 315.7, 376.6), quadro(315.7, 356, 376.6, 376.6),
    quadro(376.6, 356, 444.2, 376.6), quadro(444.2, 356, 472.3, 376.6), quadro(472.3, 356, 577.8, 376.6),
    rotulo(21.8, 360.1, "RAZÃO SOCIAL"), texto(21.8, 367.3, 7, esc(transp?.nome), { larg: 238 }),
    rotulo(265.5, 360.1, "FRETE POR CONTA"),
    texto(265.5, 367.5, 4, "0 - EMITENTE", { f: "c" }),
    texto(265.5, 372.7, 4, "1 - DESTINATÁRIO", { f: "c" }),
    quadro(304.2, 364.7, 313.2, 375.5, 0),
    texto(308.7, 367.3, 7, esc(tr.modalidade), { alinhar: "c" }),
    rotulo(320.2, 358.6, "CÓDIGO ANTT"), texto(318.5, 367.3, 7, esc(tr.veiculo?.rntc)),
    rotulo(380.3, 358.6, "PLACA DO VEÍCULO"), texto(378.8, 367.3, 7, esc(placa)),
    rotulo(447.8, 358.6, "UF"), texto(449.3, 367.3, 7, esc(ufPlaca)),
    rotulo(476.3, 358.6, "CNPJ/CPF"), texto(476.3, 367.3, 7, doc(transp?.documento)),

    quadro(18, 376.6, 297.4, 397.1), quadro(297.4, 376.6, 444.2, 397.1), quadro(444.2, 376.6, 472.3, 397.1), quadro(472.3, 376.6, 577.8, 397.1),
    rotulo(21.8, 378.8, "LOGRADOURO"), texto(21.8, 386, 7, esc(transp?.endereco), { larg: 273 }),
    rotulo(301.5, 378.8, "MUNICÍPIO"), texto(301.5, 386, 7, esc(transp?.municipio), { larg: 141 }),
    rotulo(447.8, 378.8, "UF"), texto(449.3, 386, 7, esc(transp?.uf)),
    rotulo(475.5, 378.8, "INSCRIÇÃO ESTADUAL"), texto(476.3, 386, 7, esc(transp?.ie)),

    quadro(18, 397.1, 112.7, 417.6), quadro(112.7, 397.1, 205.6, 417.6), quadro(205.6, 397.1, 297.4, 417.6),
    quadro(297.4, 397.1, 367.2, 417.6), quadro(367.2, 397.1, 472.3, 417.6), quadro(472.3, 397.1, 577.8, 417.6),
    rotulo(23.2, 399.1, "QUANTIDADE"), texto(23.2, 407.8, 7, esc(vol?.quantidade)),
    rotulo(78.7, 399.8, "VOLUMES"), texto(81.8, 407.8, 7, esc(wt.volumes)),
    rotulo(116.2, 399.1, "ESPÉCIE"), texto(116.2, 407.8, 7, esc(vol?.especie), { larg: 88 }),
    rotulo(209.3, 399.1, "MARCA"), texto(209.3, 407.8, 7, esc(vol?.marca), { larg: 86 }),
    rotulo(303, 399.8, "NUMERAÇÃO"),
    rotulo(378, 399.1, "PESO BRUTO"), texto(375, 406.3, 7, vol?.pesoBruto ? n2(vol.pesoBruto) : ""),
    rotulo(477.8, 399.1, "PESO LÍQUIDO"), texto(480, 407.1, 7, vol?.pesoLiquido ? n2(vol.pesoLiquido) : ""),

    // ISSQN
    texto(20.3, 675.9, 7, "CÁLCULO DO ISSQN", { f: "c" }),
    quadro(18, 684, 136.1, 705.6), quadro(136.1, 684, 283.3, 705.6), quadro(283.3, 684, 430.2, 705.6), quadro(430.2, 684, 577.8, 705.6),
    rotulo(23.2, 686.7, "INSCRIÇÃO MUNICIPAL"),
    rotulo(141, 686.7, "VALOR TOTAL DOS SERVIÇOS"),
    rotulo(288, 686.7, "BASE DE CÁLCULO DE ISSQN"),
    rotulo(435, 686.7, "VALOR DO ISSQN"),

    // Dados adicionais
    texto(19.5, 706.6, 7, "DADOS ADICIONAIS", { f: "c" }),
    rotulo(27.8, 716, "INFORMAÇÕES COMPLEMENTARES"),
    rotulo(388.5, 716, "RESERVADO AO FISCO"),
    quadro(18, 721, 381.6, 824, 14),
    quadro(381.6, 721, 577.8, 824, 14),
    `<div class="t c inf" style="left:22.5pt;top:722.8pt;width:356pt">${linhasInf.map((l) => `<div>${esc(l)}</div>`).join("")}</div>`,
    texto(21, 803.5, 7.5, "Nossos boletos são anexados às notas fiscais, e nosso e-mail possui a extensão @diadistribuicao.com.br."),
    texto(21, 813.2, 7.5, "Caso receba qualquer outro tipo de cobrança ou solicitação de substituição de boleto, favor contatar-nos imediatamente."),
    d.informacoesFisco ? `<div class="t c inf" style="left:386pt;top:722.8pt;width:188pt">${esc(d.informacoesFisco)}</div>` : "",
  ].join("");
}

// ---------------------------------------------------------------------------

/** Itens de cada folha: 26 na 1ª, 72 nas seguintes (sempre ao menos uma folha). */
export function folhasDeItens<T>(itens: T[]): T[][] {
  const folhas: T[][] = [itens.slice(0, ITENS_FOLHA_1)];
  for (let i = ITENS_FOLHA_1; i < itens.length; i += ITENS_DEMAIS) folhas.push(itens.slice(i, i + ITENS_DEMAIS));
  return folhas;
}

// Folhas de um DANFE (cada uma um <div class="dnf"> do tamanho de um A4).
function montarDanfe(d: DanfeData, wt: DanfeWinthor): { titulo: string; serie: string; folhas: string[] } {
  const grupos = folhasDeItens(d.itens);
  const total = grupos.length;
  const folhas = grupos.map((itens, i) => {
    const partes = [canhotoECabecalho(d, wt, i + 1, total)];
    if (i === 0) {
      partes.push(corpoPrimeiraFolha(d, wt));
      partes.push(texto(18, 422.7, 7, "DADOS DO PRODUTO/SERVIÇOS", { f: "c" }));
      partes.push(quadroProdutos(itens, 432.4, 445, 446.4, PASSO_ITEM, 663.8));
      partes.push(total > 1 ? texto(176.3, 665.3, 15, "CONTINUA NA PRÓXIMA PÁGINA") : texto(176.2, 668, 15, "FIM DOS PRODUTOS"));
    } else {
      const fundo = 218.7 + itens.length * PASSO_ITEM + 0.6;
      partes.push(texto(18, 194.1, 7, "DADOS DO PRODUTO/SERVIÇOS", { f: "c" }));
      partes.push(quadroProdutos(itens, 204.6, 218.7, 219.1, PASSO_ITEM, fundo));
      if (i === total - 1) partes.push(texto(210.7, fundo + 0.2, 15, "FIM DOS PRODUTOS"));
      else partes.push(texto(176.2, fundo + 0.2, 15, "CONTINUA NA PRÓXIMA PÁGINA"));
    }
    return `<div class="dnf">${partes.join("")}</div>`;
  });
  return { titulo: `DANFE NF-e ${d.ide.numero ?? ""}`, serie: d.ide.serie ?? "", folhas };
}

function pagina(titulo: string, rotuloBarra: string, folhas: string[], opcoes: { avisos?: string[]; imprimir?: boolean } = {}): string {
  const avisos = opcoes.avisos ?? [];
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="barra" id="barra">
  <span>${esc(rotuloBarra)}</span>
  <button type="button" onclick="window.print()">Imprimir / Salvar PDF</button>
</div>
${avisos.length ? `<div class="avisos">${avisos.map((a) => `<p>${esc(a)}</p>`).join("")}</div>` : ""}
<div class="folha">${folhas.join("")}</div>
<script>
  // Dentro do modal (iframe) quem imprime é o botão do modal; a barra só aparece com a página aberta direto.
  if (window.self !== window.top) document.getElementById("barra").style.display = "none";${
    opcoes.imprimir ? `
  // Aberta pelo botão "Imprimir notas" da consulta: já chama a impressão.
  window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 300); });` : ""
  }
</script>
</body>
</html>`;
}

/** DANFE de uma nota, pronto para imprimir / salvar PDF em A4. */
export function renderDanfeHtml(d: DanfeData, wt: DanfeWinthor): string {
  const { titulo, serie, folhas } = montarDanfe(d, wt);
  return pagina(titulo, `${titulo} · Série ${serie}`, folhas);
}

/**
 * Vários DANFEs numa página só, cada folha num A4 (imprimir as notas selecionadas
 * na consulta de pedidos). `avisos` lista o que ficou de fora (só na tela).
 */
export function renderDanfesHtml(notas: { d: DanfeData; wt: DanfeWinthor }[], avisos: string[] = [], imprimir = false): string {
  const folhas = notas.flatMap(({ d, wt }) => montarDanfe(d, wt).folhas);
  const qtdNotas = `${notas.length} ${notas.length === 1 ? "nota" : "notas"}`;
  return pagina(`DANFEs - ${qtdNotas}`, `DANFEs · ${qtdNotas}`, folhas, { avisos, imprimir: imprimir && notas.length > 0 });
}

const CSS = `
html, body { margin: 0; background: #f1f5f9; }
.barra { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 16px; background: #fff; border-bottom: 1px solid #e2e8f0; font: 600 14px system-ui, sans-serif; color: #1e293b; }
.barra button { background: #181d55; color: #fff; border: 0; border-radius: 8px; padding: 7px 14px; font: 600 12px system-ui, sans-serif; cursor: pointer; }
.barra button:hover { background: #10143f; }
.folha { overflow-x: auto; padding: 12px 0; }
.folha > .dnf + .dnf { margin-top: 12px; }
.avisos { margin: 12px auto 0; max-width: 780px; padding: 8px 12px; border-radius: 8px; background: #fff7ed; color: #9a3412;
  font: 13px system-ui, sans-serif; }
.avisos p { margin: 2px 0; }

/* Folha A4 em pt: as posições são as do Winthor */
.dnf { position: relative; width: 595pt; height: 842pt; margin: 0 auto; background: #fff; color: #000; overflow: hidden;
  box-shadow: 0 1px 3px rgba(0,0,0,.12); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.dnf * { box-sizing: border-box; }
.dnf .q { position: absolute; border: .75pt solid #000; }
.dnf .lv { position: absolute; border-left: .75pt solid #000; width: 0; }
.dnf .lh { position: absolute; border-top: .75pt solid #000; height: 0; }
.dnf .zebra { position: absolute; background: #f0f0f0; }
.dnf .t { position: absolute; line-height: 1; white-space: pre; overflow: hidden; }
.dnf .a { font-family: Arial, Helvetica, sans-serif; }
.dnf .c { font-family: 'Courier New', Courier, monospace; }
.dnf .b { font-weight: bold; }
.dnf .link { color: #00f; text-decoration: underline; }
.dnf .inf { font-size: 5pt; line-height: 5.4pt; white-space: normal; text-transform: uppercase; }
.dnf .corte { position: absolute; left: 18pt; top: 65.2pt; width: 559pt; border-top: 1.5pt dotted #000; }
.dnf .logo { position: absolute; left: 21.8pt; top: 76.3pt; width: 74.3pt; height: 68.3pt; }
.dnf .barras { position: absolute; left: 343.8pt; top: 79.2pt; width: 209.5pt; height: 27pt; }
.dnf .barras svg { display: block; width: 100%; height: 100%; }

/* Impressão: só as folhas, uma por A4, sem margem (as do Winthor já estão na folha) */
@page { size: A4 portrait; margin: 0; }
@media print {
  html, body { background: #fff; }
  .barra, .avisos { display: none !important; }
  .folha { padding: 0; overflow: visible; }
  .folha > .dnf { box-shadow: none; margin: 0; break-after: page; }
  .folha > .dnf + .dnf { margin-top: 0; }
  .folha > .dnf:last-child { break-after: auto; }
}
`;
