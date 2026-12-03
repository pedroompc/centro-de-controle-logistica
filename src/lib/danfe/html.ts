import { toSVG } from "bwip-js/node";
import type { DanfeData, DanfeItem } from "@/domain/danfe/parse-nfe";
import type { DanfeWinthor } from "@/data/danfe";

// DANFE em HTML no leiaute da NT 2026.010 (DANFE Reforma Tributária), modelo de
// referência principal — retrato (vertical), A4 de 595 × 842 pt com 18 pt de
// margem. Novidades da NT em relação ao DANFE antigo:
//  - quadro do emitente com o Código do Regime Tributário (CRT) e o campo
//    reservado "Tipo de Regime de Apuração do IBS e da CBS" (vazio até NT futura);
//  - bloco "Total do IBS / CBS / IS" logo depois do "Total do ICMS / IPI";
//  - itens com cClassTrib e bases, alíquotas e valores de ICMS, IBS UF, IBS
//    Município, CBS, IS e IPI (alíquota efetiva quando o XML traz gRed);
//  - quadros/campos facultativos (item 4.4) só aparecem quando o XML tem a
//    informação: FCP/DIFAL, monofásicos, ISSQN, fatura, transporte e QR Code.
// No lugar do nome do emitente vai a logo da DIA, com razão social e endereço
// embaixo (o DANFE precisa identificar o emitente).
//
// Cada linha tem altura fixa em pt, então dá para saber quantos itens cabem em
// cada folha. A 1ª folha leva canhoto, cabeçalho, todos os quadros e os dados
// adicionais; as seguintes repetem o cabeçalho e trazem só itens.
//
// Só <div> com flex (nada de tabela): o html2canvas do "Salvar PDF" recorta
// certo cada célula com overflow:hidden.

const esc = (v: unknown): string =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const n2 = (v: string | number | null | undefined): string =>
  Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Valor em R$ ou vazio quando o XML não traz o campo (campo não preenchido, NT item 4.4). */
const nv = (v: string | null | undefined): string => (v == null ? "" : n2(v));
const qtd = (v: string | null | undefined): string =>
  Number(v || 0).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
/** "0.3600" → "0,36%"; até 4 casas quando precisa (alíquotas do IBS/CBS). */
const pct = (v: string | null | undefined): string =>
  v == null ? "" : `${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`;
// "2026-09-14T08:30:00-03:00" → "14/09/2026" (lê o texto do XML, sem fuso).
const data = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const hora = (iso: string | null | undefined): string => (iso && iso.length >= 16 ? iso.slice(11, 16) : "");
const positivo = (...v: (string | null | undefined)[]) => v.some((x) => Number(x || 0) !== 0);

function doc(v: string | null | undefined): string {
  const x = String(v ?? "").replace(/\D/g, "");
  if (x.length === 14) return x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (x.length === 11) return x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return x;
}
const cep = (v: string | null | undefined): string => String(v ?? "").replace(/^(\d{5})(\d{3})$/, "$1-$2");
function fone(v: string | null | undefined): string {
  const x = String(v ?? "").replace(/\D/g, "");
  if (x.length === 10) return x.replace(/^(\d{2})(\d{4})(\d{4})$/, "($1) $2-$3");
  if (x.length === 11) return x.replace(/^(\d{2})(\d{5})(\d{4})$/, "($1) $2-$3");
  if (x.length === 8) return x.replace(/^(\d{4})(\d{4})$/, "$1-$2");
  if (x.length === 9) return x.replace(/^(\d{5})(\d{4})$/, "$1-$2");
  return x;
}
/** Nº da NF no padrão do DANFE: 000.000.001. */
const numeroNf = (v: string | null | undefined): string =>
  String(v ?? "").padStart(9, "0").replace(/^(\d{3})(\d{3})(\d{3})$/, "$1.$2.$3");
const serieNf = (v: string | null | undefined): string => String(v ?? "").padStart(3, "0");

const CRT: Record<string, string> = {
  "1": "1 - SIMPLES NACIONAL",
  "2": "2 - SIMPLES NACIONAL - EXCESSO DE SUBLIMITE",
  "3": "3 - REGIME NORMAL",
  "4": "4 - SIMPLES NACIONAL - MEI",
};
const MOD_FRETE: Record<string, string> = {
  "0": "0 - Remetente",
  "1": "1 - Destinatário",
  "2": "2 - Terceiros",
  "3": "3 - Próprio Remetente",
  "4": "4 - Próprio Destinatário",
  "9": "9 - Sem Frete",
};

// ---------------------------------------------------------------------------
// Medidas (pt)

const ALT_FOLHA = 842 - 2 * 18; // área útil
const GAP = 2.5; // entre quadros
const BORDA = 1.5; // borda de cima + de baixo de cada quadro
const H_TIT = 9; // faixa do título do quadro
const H_LINHA = 17; // linha de campos (rótulo + valor)
const H_CAB_ITENS = 12; // cabeçalho das colunas dos produtos
const LINHA_ITEM = 5.9; // cada linha de texto dentro do item
const PAD_ITEM = 2.4;
const FOLGA = 3; // arredondamentos do navegador

type Bloco = { html: string; h: number };

// ---------------------------------------------------------------------------
// Primitivas

type Cel = { r?: string; v?: string; w: number; d?: boolean; b?: boolean; html?: string };

/** Célula de campo: rótulo pequeno em cima, valor embaixo. `w` = peso da largura na linha. */
function celula(c: Cel): string {
  const corpo =
    c.html ??
    `<div class="r">${c.r ?? ""}</div><div class="v${c.d ? " d" : ""}${c.b ? " b" : ""}">${c.v ?? ""}</div>`;
  return `<div class="cl" style="flex:${c.w} 1 0">${corpo}</div>`;
}

const linha = (h: number, celulas: Cel[]): string =>
  `<div class="ln" style="height:${h}pt">${celulas.map(celula).join("")}</div>`;

/** Quadro com título (opcional) e linhas de campos de altura H_LINHA. */
function quadro(titulo: string | null, linhas: Cel[][], extra: { html: string; h: number }[] = []): Bloco {
  const h = BORDA + (titulo ? H_TIT : 0) + linhas.length * H_LINHA + extra.reduce((t, e) => t + e.h, 0);
  const html = `<div class="bl" style="height:${h}pt">${titulo ? `<div class="tit">${titulo}</div>` : ""}${linhas
    .map((l) => linha(H_LINHA, l))
    .join("")}${extra.map((e) => e.html).join("")}</div>`;
  return { html, h };
}

function codigoDeBarras(chave: string): string {
  if (!/^\d{44}$/.test(chave)) return "";
  try {
    // Code 128 (o bwip-js usa o subconjunto C sozinho para só dígitos, como pede o manual do DANFE).
    return toSVG({ bcid: "code128", text: chave, height: 12, includetext: false }).replace("<svg ", '<svg preserveAspectRatio="none" ');
  } catch {
    return "";
  }
}

function qrCode(texto: string): string {
  try {
    return toSVG({ bcid: "qrcode", text: texto });
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Canhoto (1ª folha)

function canhoto(d: DanfeData, wt: DanfeWinthor): Bloco {
  // Referências do Winthor que a expedição usa no canhoto devolvido: carga,
  // transação, código do cliente e do RCA num quadro próprio, em negrito.
  const refs = [
    wt.numcar != null ? `NUMCAR: ${wt.numcar}` : "",
    wt.numtrans != null ? `NUMTRANS: ${wt.numtrans}` : "",
    wt.codcli != null ? `CODCLI: ${wt.codcli}` : "",
    wt.rca != null ? `RCA: ${wt.rca}` : "",
  ].filter(Boolean);
  const volumes = wt.volumes != null ? `VOLUMES ${wt.volumes}` : "";
  const h = 36;
  const html = `<div class="bl canhoto" style="height:${h}pt">
<div class="cesq">
  <div class="ln" style="height:13pt"><div class="cl" style="flex:1 1 0"><div class="rb">RECEBEMOS DE ${esc(d.emitente.nome)} OS PRODUTOS/SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO</div></div></div>
  <div class="ln" style="height:${h - BORDA - 13}pt">${celula({ r: "DATA DE RECEBIMENTO", w: 1.3 })}${celula({
    w: 4,
    html: `<div class="r">IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR</div><div class="refs">${esc(volumes)}</div>`,
  })}</div>
</div>
${refs.length ? `<div class="cref">${refs.map((r) => `<div>${esc(r)}</div>`).join("")}</div>` : ""}
<div class="cnf"><div class="nfe">NF-e</div><div>Nº ${numeroNf(d.ide.numero)}</div><div>SÉRIE ${serieNf(d.ide.serie)}</div></div>
</div>`;
  return { html: `${html}<div class="corte"></div>`, h: h + 8 };
}

// ---------------------------------------------------------------------------
// Cabeçalho (toda folha)

function cabecalho(d: DanfeData, folha: number, totalFolhas: number): Bloco {
  const emit = d.emitente;
  const end = emit.endereco;
  const numero = !end.numero || end.numero === "0" ? "S/N" : end.numero;
  const linha1 = [end.logradouro, numero, end.complemento].filter(Boolean).join(", ");
  const linha2 = [end.bairro, `${end.municipio ?? ""}/${end.uf ?? ""}`, end.cep ? `CEP ${cep(end.cep)}` : ""].filter(Boolean).join(" – ");
  const chaveFmt = d.chave.replace(/(\d{4})(?=\d)/g, "$1 ");
  const prot = d.protocolo ? `${esc(d.protocolo)} – ${data(d.dataAutorizacao)} ${esc((d.dataAutorizacao ?? "").slice(11, 19))}` : "";

  const H_TOPO = 80;
  const topo = `<div class="ln" style="height:${H_TOPO}pt">
<div class="cl emit" style="flex:210 1 0">
  <img class="logo" src="/logo-dia-danfe.png" alt="DIA Distribuição">
  <div class="enome">${esc(emit.nome)}</div>
  <div class="eend">${esc(linha1)}<br>${esc(linha2)}<br>Fone: ${esc(fone(end.fone))} · dia@diadistribuicao.com.br</div>
</div>
<div class="cl danfe" style="flex:95 1 0">
  <div class="dt">DANFE</div>
  <div class="dsub">DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRÔNICA</div>
  <div class="dtipo"><div class="dtl">0 - ENTRADA<br>1 - SAÍDA</div><div class="dbox">${esc(d.ide.tipo)}</div></div>
  <div class="dnum">Nº ${numeroNf(d.ide.numero)}</div>
  <div class="dser">SÉRIE ${serieNf(d.ide.serie)} &nbsp;FOLHA ${folha}/${totalFolhas}</div>
</div>
<div class="cl chave" style="flex:254 1 0">
  <div class="barras">${codigoDeBarras(d.chave)}</div>
  <div class="chv"><div class="r">CHAVE DE ACESSO</div><div class="v b">${chaveFmt}</div></div>
  <div class="cons">Consulte a autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal ou no site da SEFAZ autorizadora</div>
</div>
</div>`;
  return quadro(
    null,
    [],
    [
      { html: topo, h: H_TOPO },
      { html: linha(H_LINHA, [{ r: "NATUREZA DA OPERAÇÃO", v: esc(d.ide.naturezaOperacao), w: 314 }, { r: "PROTOCOLO DE AUTORIZAÇÃO DE USO", v: prot, w: 245, d: true }]), h: H_LINHA },
      {
        html: linha(H_LINHA, [
          { r: "INSCRIÇÃO ESTADUAL", v: esc(emit.ie), w: 205 },
          { r: "INSCRIÇÃO ESTADUAL DO SUBSTITUTO TRIBUTÁRIO", v: esc(emit.iest), w: 150 },
          { r: "CNPJ / CPF", v: doc(emit.documento), w: 204, d: true },
        ]),
        h: H_LINHA,
      },
      {
        html: linha(H_LINHA, [
          { r: "CÓDIGO DO REGIME TRIBUTÁRIO", v: esc(emit.crt ? (CRT[emit.crt] ?? emit.crt) : ""), w: 314 },
          // Campo reservado: não imprimir conteúdo enquanto não houver tag publicada (NT item 4.4).
          { r: "TIPO DE REGIME DE APURAÇÃO DO IBS E DA CBS", v: "", w: 245 },
        ]),
        h: H_LINHA,
      },
    ],
  );
}

// ---------------------------------------------------------------------------
// Quadros da 1ª folha

function destinatario(d: DanfeData): Bloco {
  const dest = d.destinatario;
  const de = dest.endereco;
  const endereco = [de.logradouro, de.numero, de.complemento].filter(Boolean).join(", ");
  const saida = d.ide.dataSaida;
  return quadro("DESTINATÁRIO / REMETENTE", [
    [
      { r: "NOME / RAZÃO SOCIAL", v: esc(dest.nome), w: 330 },
      { r: "CNPJ / CPF", v: doc(dest.documento), w: 135 },
      { r: "DATA DE EMISSÃO", v: data(d.ide.dataEmissao), w: 94 },
    ],
    [
      { r: "ENDEREÇO", v: esc(endereco), w: 245 },
      { r: "BAIRRO / DISTRITO", v: esc(de.bairro), w: 130 },
      { r: "CEP", v: cep(de.cep), w: 90 },
      { r: "DATA DE ENTRADA / SAÍDA", v: data(saida), w: 94 },
    ],
    [
      { r: "MUNICÍPIO", v: esc(de.municipio), w: 190 },
      { r: "FONE / FAX", v: fone(de.fone), w: 100 },
      { r: "UF", v: esc(de.uf), w: 30 },
      { r: "INSCRIÇÃO ESTADUAL", v: esc(dest.ie), w: 145 },
      { r: "HORA DE SAÍDA", v: hora(saida), w: 94 },
    ],
  ]);
}

/** Fatura / duplicatas: três por linha, como no modelo. Sem duplicata, o quadro some. */
function fatura(d: DanfeData): Bloco | null {
  if (!d.duplicatas.length) return null;
  const linhas: Cel[][] = [];
  for (let i = 0; i < d.duplicatas.length; i += 3) {
    const grupo = d.duplicatas.slice(i, i + 3);
    const cels: Cel[] = [];
    for (let k = 0; k < 3; k++) {
      const p = grupo[k];
      cels.push(
        { r: "FATURA/DUPLICATA", v: esc(p?.numero), w: 70 },
        { r: "VENCIMENTO", v: p ? data(p.vencimento) : "", w: 56 },
        { r: "VALOR", v: p ? n2(p.valor) : "", w: 60 },
      );
    }
    linhas.push(cels);
  }
  return quadro("FATURA / DUPLICATAS", linhas);
}

function totalNota(d: DanfeData): Bloco {
  const t = d.totais;
  return quadro("TOTAL DOS PRODUTOS E TOTAL DA NOTA", [
    [
      { r: "VALOR TOTAL DOS PRODUTOS", v: nv(t.valorProdutos), w: 1 },
      { r: "VALOR DO FRETE", v: nv(t.valorFrete), w: 1 },
      { r: "VALOR DO SEGURO", v: nv(t.valorSeguro), w: 1 },
      { r: "DESCONTO", v: nv(t.desconto), w: 1 },
      { r: "OUTRAS DESPESAS ACESSÓRIAS", v: nv(t.outras), w: 1 },
    ],
    [{ r: "VALOR TOTAL DA NOTA", v: nv(t.valorNota), w: 1, b: true }],
  ]);
}

function totalIcms(d: DanfeData): Bloco {
  const t = d.totais;
  const linhas: Cel[][] = [
    [
      { r: "BASE DE CÁLCULO DO ICMS", v: nv(t.baseIcms), w: 1 },
      { r: "VALOR DO ICMS", v: nv(t.valorIcms), w: 1 },
      { r: "BASE DE CÁLCULO DO ICMS ST", v: nv(t.baseIcmsSt), w: 1 },
      { r: "VALOR DO ICMS ST", v: nv(t.valorIcmsSt), w: 1 },
      { r: "VALOR DO IPI", v: nv(t.valorIpi), w: 1 },
    ],
  ];
  // Facultativos: só quando a nota tem o valor (item 4.4).
  if (positivo(t.valorFcp, t.valorFcpSt, t.valorDifal, t.valorFcpUfDest)) {
    linhas.push([
      { r: "VALOR DO FCP", v: nv(t.valorFcp), w: 1 },
      { r: "VALOR DO FCP RETIDO POR ST", v: nv(t.valorFcpSt), w: 1 },
      { r: "VALOR DO DIFAL NA UF DE DESTINO", v: nv(t.valorDifal), w: 1 },
      { r: "VALOR DO FCP NA UF DE DESTINO", v: nv(t.valorFcpUfDest), w: 1 },
    ]);
  }
  if (positivo(t.baseIcmsMono, t.valorIcmsMono, t.baseIcmsMonoReten, t.valorIcmsMonoReten)) {
    linhas.push([
      { r: "BC DO ICMS MONOFÁSICO", v: nv(t.baseIcmsMono), w: 1 },
      { r: "VALOR DO ICMS MONOFÁSICO", v: nv(t.valorIcmsMono), w: 1 },
      { r: "BC DO ICMS MONOFÁSICO POR RETENÇÃO", v: nv(t.baseIcmsMonoReten), w: 1 },
      { r: "VALOR DO ICMS MONOFÁSICO POR RETENÇÃO", v: nv(t.valorIcmsMonoReten), w: 1 },
    ]);
  }
  return quadro("TOTAL DO ICMS / IPI", linhas);
}

function totalIbsCbs(d: DanfeData): Bloco {
  const t = d.totaisRtc;
  const linhas: Cel[][] = [
    [
      { r: "VALOR DA CBS", v: nv(t?.valorCbs), w: 1 },
      { r: "VALOR DO IBS UF", v: nv(t?.valorIbsUf), w: 1 },
      { r: "VALOR DO IBS MUNICÍPIO", v: nv(t?.valorIbsMun), w: 1 },
      { r: "VALOR DO IMPOSTO SELETIVO", v: nv(t?.valorIs), w: 1 },
    ],
  ];
  if (t?.mono) {
    linhas.push([
      { r: "VALOR DO IBS MONOFÁSICO", v: nv(t.mono.ibs), w: 1 },
      { r: "VALOR DA CBS MONOFÁSICA", v: nv(t.mono.cbs), w: 1 },
      { r: "VALOR DO IBS MONOFÁSICO POR RETENÇÃO", v: nv(t.mono.ibsReten), w: 1 },
      { r: "VALOR DA CBS MONOFÁSICA POR RETENÇÃO", v: nv(t.mono.cbsReten), w: 1 },
    ]);
  }
  return quadro("TOTAL DO IBS / CBS / IS", linhas);
}

function issqn(d: DanfeData): Bloco | null {
  if (!d.issqn) return null;
  return quadro("CÁLCULO DO ISSQN", [
    [
      { r: "INSCRIÇÃO MUNICIPAL", v: esc(d.emitente.im), w: 1 },
      { r: "VALOR TOTAL DOS SERVIÇOS", v: nv(d.issqn.valorServicos), w: 1 },
      { r: "BASE DE CÁLCULO DO ISSQN", v: nv(d.issqn.base), w: 1 },
      { r: "VALOR DO ISSQN", v: nv(d.issqn.valor), w: 1 },
    ],
  ]);
}

function transporte(d: DanfeData, wt: DanfeWinthor): Bloco | null {
  const tr = d.transporte;
  const t = tr.transportadora;
  const vol = tr.volumes;
  const placa = tr.veiculo?.placa || wt.placa || "";
  const ufPlaca = tr.veiculo?.uf || wt.ufPlaca || "";
  if (!t && !vol && !placa) return null;
  return quadro("TRANSPORTADOR / VOLUMES TRANSPORTADOS", [
    [
      { r: "RAZÃO SOCIAL", v: esc(t?.nome), w: 175 },
      { r: "FRETE POR CONTA", v: esc(tr.modalidade ? (MOD_FRETE[tr.modalidade] ?? tr.modalidade) : ""), w: 90 },
      { r: "CÓDIGO ANTT", v: esc(tr.veiculo?.rntc), w: 65 },
      { r: "PLACA DO VEÍCULO", v: esc(placa), w: 70 },
      { r: "UF", v: esc(ufPlaca), w: 25 },
      { r: "CNPJ / CPF", v: doc(t?.documento), w: 134 },
    ],
    [
      { r: "ENDEREÇO", v: esc(t?.endereco), w: 265 },
      { r: "MUNICÍPIO", v: esc(t?.municipio), w: 135 },
      { r: "UF", v: esc(t?.uf), w: 25 },
      { r: "INSCRIÇÃO ESTADUAL", v: esc(t?.ie), w: 134 },
    ],
    [
      { r: "QUANTIDADE", v: esc(vol?.quantidade), w: 70 },
      { r: "ESPÉCIE", v: esc(vol?.especie), w: 110 },
      { r: "MARCA", v: esc(vol?.marca), w: 100 },
      { r: "NUMERAÇÃO", v: "", w: 110 },
      { r: "PESO BRUTO", v: vol?.pesoBruto ? `${n2(vol.pesoBruto)} kg` : "", w: 85 },
      { r: "PESO LÍQUIDO", v: vol?.pesoLiquido ? `${n2(vol.pesoLiquido)} kg` : "", w: 84 },
    ],
  ]);
}

function dadosAdicionais(d: DanfeData): Bloco {
  // O XML separa as linhas com "//" e às vezes repete a linha do RCA.
  const linhasInf = [
    ...new Set(
      String(d.informacoesComplementares ?? "")
        .split("//")
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
  const H = 80;
  const inf = `<div class="r">INFORMAÇÕES COMPLEMENTARES</div><div class="inf">${linhasInf.map((l) => `<div>${esc(l)}</div>`).join("")}</div>
<div class="aviso">Nossos boletos são anexados às notas fiscais, e nosso e-mail possui a extensão @diadistribuicao.com.br. Caso receba qualquer outro tipo de cobrança ou solicitação de substituição de boleto, favor contatar-nos imediatamente.</div>`;
  const fisco = `<div class="r">RESERVADO AO FISCO</div><div class="inf">${esc(d.informacoesFisco)}</div>`;
  const cels: Cel[] = [
    { w: 380, html: inf },
    { w: d.qrCode ? 100 : 179, html: fisco },
  ];
  // QR Code: só quando o XML traz (grupo ZX, NT item 4.5).
  if (d.qrCode) cels.push({ w: 79, html: `<div class="r">QR CODE</div><div class="qr">${qrCode(d.qrCode)}</div>` });
  return quadro("DADOS ADICIONAIS", [], [{ html: linha(H, cels), h: H }]);
}

// ---------------------------------------------------------------------------
// Produtos

// Colunas (pesos = largura em pt da área útil de 559).
const COLS: { t: string; w: number }[] = [
  { t: "DESCRIÇÃO DO PRODUTO / SERVIÇO", w: 150 },
  { t: "CST / CFOP", w: 36 },
  { t: "QTD / UN", w: 50 },
  { t: "VLR UNIT", w: 48 },
  { t: "VLR TOTAL", w: 50 },
  { t: "BASES DE CÁLCULO", w: 68 },
  { t: "ALÍQUOTAS", w: 70 },
  { t: "VALOR DOS TRIBUTOS", w: 87 },
];

/** Linhas que a nota imprime em cada item: IS e IPI só se algum item tiver o grupo no XML. */
interface FormatoItens {
  temIs: boolean;
  temIpi: boolean;
  linhas: number;
  altura: number;
}

function formatoItens(itens: DanfeItem[]): FormatoItens {
  const temIs = itens.some((i) => i.is);
  const temIpi = itens.some((i) => i.temIpi);
  const linhas = Math.max(3, 2 + (temIs ? 1 : 0) + (temIpi ? 1 : 0));
  return { temIs, temIpi, linhas, altura: linhas * LINHA_ITEM + PAD_ITEM };
}

/** "ICMS ........ 250,00": rótulo à esquerda, valor à direita. */
const par = (r: string, v: string) => `<div class="pp"><span>${r}</span><span>${v}</span></div>`;
/** Duas metades numa linha ("ICMS 18,00% / CBS 0,90%"); a da direita some quando não se aplica. */
const duplo = (a: string, b: string | null) => `<div class="pd">${a}${b === null ? "" : `<i>/</i>${b}`}</div>`;

function celulasItem(i: DanfeItem, f: FormatoItens): string[] {
  const ib = i.ibsCbs;
  const cst = i.cst ? `${i.origem ?? ""}${i.cst}` : "";
  const ncm = [i.ncm ? `[NCM ${esc(i.ncm)}]` : "", ib?.classTrib ? `[cClassTrib ${esc(ib.classTrib)}]` : ""].filter(Boolean).join(" ");
  const bases = [
    par("ICMS", nv(i.baseIcms)),
    par("IBS / CBS", nv(ib?.base)),
    f.temIs ? par("IS", nv(i.is?.base)) : "",
    f.temIpi ? par("IPI", i.temIpi ? nv(i.baseIpi) : "") : "",
  ].join("");
  const ipiAliq = i.temIpi ? pct(i.aliqIpi) : "";
  const aliquotas = [
    duplo(par("ICMS", pct(i.aliqIcms)), par("CBS", pct(ib?.aliqCbs))),
    duplo(par("IBS UF", pct(ib?.aliqIbsUf)), f.temIpi ? par("IPI", ipiAliq) : null),
    duplo(par("IBS MUN", pct(ib?.aliqIbsMun)), f.temIs ? par("IS", pct(i.is?.aliquota)) : null),
  ].join("");
  const valores = [
    duplo(par("ICMS", nv(i.valorIcms)), par("CBS", nv(ib?.valorCbs))),
    duplo(par("IBS UF", nv(ib?.valorIbsUf)), f.temIpi ? par("IPI", i.temIpi ? nv(i.valorIpi) : "") : null),
    duplo(par("IBS MUN", nv(ib?.valorIbsMun)), f.temIs ? par("IS", nv(i.is?.valor)) : null),
  ].join("");
  return [
    `<div>${esc(i.codigo)} - ${esc(i.descricao)}</div><div class="cz">${esc(i.infAdicional)}</div><div class="cz">${ncm}</div>`,
    `<div>CST ${esc(cst)}</div><div>CFOP ${esc(i.cfop)}</div>`,
    `<div class="d">${qtd(i.quantidade)}</div><div class="d cz">${esc(i.unidade)}</div>`,
    `<div class="d">${n2(i.valorUnitario)}</div>`,
    `<div class="d">${n2(i.valorTotal)}</div>`,
    bases,
    aliquotas,
    valores,
  ];
}

const H_PROD_FIXO = BORDA + H_TIT + H_CAB_ITENS;

/** Quadro de produtos ocupando `altura` pt (as colunas descem até o fundo). */
function produtos(itens: DanfeItem[], f: FormatoItens, altura: number): string {
  const cab = `<div class="ln ch" style="height:${H_CAB_ITENS}pt">${COLS.map((c) => `<div class="cl" style="flex:${c.w} 1 0">${c.t}</div>`).join("")}</div>`;
  const linhas = itens
    .map((i, n) => {
      const cels = celulasItem(i, f);
      return `<div class="ln it${n % 2 ? " zb" : ""}" style="height:${f.altura}pt">${cels.map((c, k) => `<div class="cl" style="flex:${COLS[k].w} 1 0">${c}</div>`).join("")}</div>`;
    })
    .join("");
  const resto = altura - H_PROD_FIXO - itens.length * f.altura;
  const vazio = resto > 0 ? `<div class="ln it vz" style="height:${resto}pt">${COLS.map((c) => `<div class="cl" style="flex:${c.w} 1 0"></div>`).join("")}</div>` : "";
  return `<div class="bl" style="height:${altura}pt"><div class="tit">DADOS DOS PRODUTOS / SERVIÇOS</div>${cab}${linhas}${vazio}</div>`;
}

// ---------------------------------------------------------------------------
// Folhas

/** Itens de cada folha dado quanto cabe na 1ª e nas demais (sempre ao menos uma folha). */
export function folhasDeItens<T>(itens: T[], naPrimeira: number, nasDemais: number): T[][] {
  const folhas: T[][] = [itens.slice(0, naPrimeira)];
  for (let i = naPrimeira; i < itens.length; i += nasDemais) folhas.push(itens.slice(i, i + nasDemais));
  return folhas;
}

const somaAlturas = (blocos: Bloco[]) => blocos.reduce((t, b) => t + b.h, 0) + GAP * Math.max(0, blocos.length - 1);

// Folhas de um DANFE (cada uma um <div class="dnf"> do tamanho de um A4).
function montarDanfe(d: DanfeData, wt: DanfeWinthor): { titulo: string; serie: string; folhas: string[] } {
  const f = formatoItens(d.itens);
  // O cabeçalho tem a mesma altura em toda folha; FOLHA x/y não muda a medida.
  const hCab = cabecalho(d, 1, 1).h;
  const antes = [canhoto(d, wt), { html: "", h: hCab }, destinatario(d), fatura(d), totalNota(d), totalIcms(d), totalIbsCbs(d), issqn(d), transporte(d, wt)].filter(
    (b): b is Bloco => b !== null,
  );
  const adicionais = dadosAdicionais(d);
  // Altura do quadro de produtos: o que sobra da folha depois dos outros quadros (e dos 2 gaps em volta dele).
  const altProd1 = ALT_FOLHA - somaAlturas(antes) - adicionais.h - 2 * GAP;
  const altProdN = ALT_FOLHA - hCab - GAP;
  const cabe = (alt: number) => Math.max(1, Math.floor((alt - H_PROD_FIXO - FOLGA) / f.altura));
  const grupos = folhasDeItens(d.itens, cabe(altProd1), cabe(altProdN));
  const total = grupos.length;

  const folhas = grupos.map((itens, i) => {
    const cab = cabecalho(d, i + 1, total).html;
    const partes =
      i === 0
        ? [...antes.map((b, k) => (k === 1 ? cab : b.html)), produtos(itens, f, altProd1 - FOLGA), adicionais.html]
        : [cab, produtos(itens, f, altProdN - FOLGA)];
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
    opcoes.imprimir
      ? `
  // Aberta pelo botão "Imprimir notas" da consulta: já chama a impressão.
  window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 300); });`
      : ""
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

/* Folha A4 (595 x 842 pt) com 18 pt de margem desenhada dentro dela */
.dnf { position: relative; width: 595pt; height: 842pt; margin: 0 auto; padding: 18pt; box-sizing: border-box; background: #fff; color: #000;
  overflow: hidden; display: flex; flex-direction: column; gap: ${GAP}pt; font-family: Arial, Helvetica, sans-serif;
  box-shadow: 0 1px 3px rgba(0,0,0,.12); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.dnf * { box-sizing: border-box; }
.dnf .bl { flex: none; border: .75pt solid #000; display: flex; flex-direction: column; overflow: hidden; }
.dnf .tit { flex: none; height: ${H_TIT}pt; padding: 1.7pt 3pt 0; border-bottom: .75pt solid #000; font-size: 5.8pt; font-weight: bold; white-space: nowrap; }
.dnf .ln { flex: none; display: flex; min-width: 0; }
.dnf .ln + .ln { border-top: .75pt solid #000; }
.dnf .cl { min-width: 0; padding: 1.3pt 2.5pt; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between; }
.dnf .cl + .cl { border-left: .75pt solid #000; }
.dnf .r { font-size: 4.6pt; line-height: 1.1; white-space: nowrap; overflow: hidden; color: #222; }
.dnf .rb { font-size: 5.2pt; font-weight: bold; line-height: 1.2; white-space: nowrap; overflow: hidden; }
.dnf .canhoto .rb { white-space: normal; font-size: 5pt; line-height: 1.15; }
.dnf .v { font-size: 7pt; line-height: 1.15; white-space: nowrap; overflow: hidden; min-height: 8pt; }
.dnf .d { text-align: right; }
.dnf .b { font-weight: bold; }

/* Canhoto */
.dnf .canhoto { flex-direction: row; }
.dnf .cesq { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; }
.dnf .cnf { flex: none; width: 86pt; border-left: .75pt solid #000; display: flex; flex-direction: column; align-items: center; justify-content: center;
  font-size: 6.5pt; line-height: 1.3; }
.dnf .cnf .nfe { font-size: 9pt; font-weight: bold; }
.dnf .cref { flex: none; width: 82pt; border-left: .75pt solid #000; display: flex; flex-direction: column; justify-content: center;
  align-items: flex-end; padding: 0 4pt; font-size: 6.5pt; line-height: 1.3; font-weight: bold; white-space: nowrap; overflow: hidden; }
.dnf .refs { font-size: 5pt; text-align: right; white-space: nowrap; overflow: hidden; }
.dnf .corte { flex: none; height: 3pt; margin-bottom: 2.5pt; border-bottom: .75pt dashed #000; }

/* Cabeçalho */
.dnf .emit { justify-content: flex-start; align-items: center; text-align: center; padding-top: 3pt; }
.dnf .logo { display: block; height: 34pt; width: auto; max-width: 100%; margin-bottom: 3pt; }
.dnf .enome { font-size: 7pt; font-weight: bold; line-height: 1.2; white-space: nowrap; overflow: hidden; max-width: 100%; }
.dnf .eend { font-size: 5.5pt; line-height: 1.3; }
.dnf .danfe { align-items: center; justify-content: flex-start; text-align: center; padding-top: 3pt; gap: 1.6pt; }
.dnf .dt { font-size: 11pt; font-weight: bold; line-height: 1; }
.dnf .dsub { font-size: 4.6pt; line-height: 1.2; }
.dnf .dtipo { display: flex; align-items: center; gap: 4pt; margin-top: 1pt; }
.dnf .dtl { font-size: 5pt; line-height: 1.25; text-align: left; }
.dnf .dbox { width: 14pt; height: 14pt; border: .75pt solid #000; font-size: 9pt; font-weight: bold; display: flex; align-items: center; justify-content: center; }
.dnf .dnum { font-size: 7pt; font-weight: bold; }
.dnf .dser { font-size: 6pt; }
.dnf .chave { padding: 0; justify-content: flex-start; }
.dnf .barras { height: 34pt; padding: 3pt 14pt; flex: none; }
.dnf .barras svg { display: block; width: 100%; height: 100%; }
.dnf .chv { flex: none; height: 18pt; border-top: .75pt solid #000; border-bottom: .75pt solid #000; padding: 1.3pt 2.5pt; display: flex; flex-direction: column; justify-content: space-between; }
.dnf .chv .v { font-size: 7.5pt; letter-spacing: .2pt; }
.dnf .cons { flex: 1; display: flex; align-items: center; justify-content: center; text-align: center; padding: 0 6pt; font-size: 5.3pt; line-height: 1.3; }

/* Dados adicionais */
.dnf .inf { font-size: 5pt; line-height: 5.6pt; white-space: normal; text-transform: uppercase; flex: 1; overflow: hidden; padding-top: 1pt; }
.dnf .aviso { font-size: 5pt; line-height: 5.6pt; }
.dnf .qr { flex: 1; display: flex; align-items: center; justify-content: center; }
.dnf .qr svg { width: 60pt; height: 60pt; }

/* Produtos */
.dnf .ch .cl { justify-content: center; align-items: center; text-align: center; font-size: 4.6pt; font-weight: bold; line-height: 1.1; padding: 0 1.5pt; }
.dnf .it .cl { justify-content: flex-start; padding: 1.2pt 2pt; font-size: 5pt; line-height: ${LINHA_ITEM}pt; }
.dnf .it .cl > div { flex: none; height: ${LINHA_ITEM}pt; white-space: nowrap; overflow: hidden; }
.dnf .zb { background: #f3f4f6; }
.dnf .cz { color: #333; }
.dnf .pp { display: flex; justify-content: space-between; gap: 2pt; min-width: 0; }
.dnf .pp span:first-child { white-space: nowrap; }
.dnf .pd { display: flex; gap: 2pt; }
.dnf .pd > .pp { flex: 1 1 0; }
.dnf .pd > i { font-style: normal; padding: 0 .8pt; }

/* Impressão: só as folhas, uma por A4, sem margem (as margens estão na folha) */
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
