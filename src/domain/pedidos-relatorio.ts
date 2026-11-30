import { formatBRL, formatKg } from "./format";
import { estadoPedidoInfo, tipoVendaInfo, type PedidoConsulta } from "./pedidos-consulta";

// Tabela dos pedidos selecionados na Consulta de Pedidos, para imprimir ou
// salvar em PDF (botão "Imprimir tabela" da barra de seleção). Mesmo visual dos
// relatórios de Devoluções, em A4 deitado para caber a linha do pedido inteira.

const esc = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const dataBR = (iso: string | null): string =>
  iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : "—";

const fmtGerado = (d: Date): string =>
  `${d.toLocaleDateString("pt-BR")} ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;

// Fantasia só quando diz algo além da razão social (como na tela).
function fantasiaDe(p: PedidoConsulta): string | null {
  const f = p.fantasia?.trim();
  return f && f.toUpperCase() !== p.cliente.trim().toUpperCase() ? f : null;
}

function linha(p: PedidoConsulta): string {
  const fantasia = fantasiaDe(p);
  const cidade = p.cidade ? `${p.cidade}${p.uf ? `/${p.uf}` : ""}` : "—";
  return `<tr>
<td class="n">${p.numped}</td>
<td>${dataBR(p.data)}</td>
<td><b>${esc(p.cliente)}</b><br><span class="cod">Cód. ${p.codcli}${fantasia ? ` · ${esc(fantasia)}` : ""}</span></td>
<td>${esc(cidade)}</td>
<td>${esc(p.rca ?? "—")}${p.codRca != null ? ` <span class="cod">${p.codRca}</span>` : ""}</td>
<td class="nw">${esc(estadoPedidoInfo(p.posicao).label)}${p.temDevolucao ? '<br><span class="dev">devolução</span>' : ""}</td>
<td class="nw">${esc(tipoVendaInfo(p.condVenda).label)}</td>
<td class="n">${p.numcar ?? "—"}</td>
<td>${esc(p.motorista ?? "—")}</td>
<td class="n">${p.notaFiscal ?? "—"}</td>
<td class="n">${formatKg(p.peso)}</td>
<td class="n">${formatBRL(p.valor)}</td>
</tr>`;
}

/** Documento HTML completo (A4 deitado) com os pedidos na ordem dada e os totais. */
export function relatorioPedidosSelecionados(pedidos: PedidoConsulta[], geradoEm: Date): string {
  const qtd = pedidos.length;
  const valor = pedidos.reduce((t, p) => t + p.valor, 0);
  const peso = pedidos.reduce((t, p) => t + p.peso, 0);
  const comNota = pedidos.filter((p) => p.notaFiscal != null).length;
  const rotulo = `${qtd} ${qtd === 1 ? "pedido" : "pedidos"}`;
  const titulo = `Pedidos selecionados - ${rotulo} - ${geradoEm.toLocaleDateString("pt-BR")}`.replace(/[\\/:*?"<>|]/g, "-");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${CSS}</style></head><body>
<header><div><div class="marca">DIA · Centro de Controle Logístico</div><h1>Consulta de Pedidos — selecionados</h1></div>
<div class="meta"><b>${rotulo}</b> · ${comNota} com nota<br>Valor <b>${formatBRL(valor)}</b> · Peso <b>${formatKg(peso)}</b><br>Gerado em ${esc(fmtGerado(geradoEm))}</div></header>
<table>
<thead><tr><th>Pedido</th><th>Data</th><th>Cliente</th><th>Cidade</th><th>RCA</th><th>Posição</th><th>Tipo</th><th class="n">Carga</th><th>Motorista</th><th class="n">NF</th><th class="n">Peso</th><th class="n">Valor</th></tr></thead>
<tbody>
${pedidos.map(linha).join("\n")}
</tbody>
<tfoot><tr><td colspan="10">Total · ${rotulo}</td><td class="n">${formatKg(peso)}</td><td class="n">${formatBRL(valor)}</td></tr></tfoot>
</table>
</body></html>`;
}

const CSS = `
@page { size: A4 landscape; margin: 10mm 10mm 12mm; @bottom-right { content: "Página " counter(page) " de " counter(pages); font: 8pt Arial, sans-serif; color: #64748b; } }
* { box-sizing: border-box; }
body { font: 8.5pt/1.3 Arial, Helvetica, sans-serif; color: #141a4d; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
header { border-bottom: 2.5pt solid #1b2168; padding-bottom: 7pt; margin-bottom: 8pt; display: flex; justify-content: space-between; align-items: flex-end; gap: 12pt; }
header h1 { font-size: 15pt; margin: 0; letter-spacing: -.2pt; }
header .marca { font-size: 8pt; font-weight: bold; color: #b45309; text-transform: uppercase; letter-spacing: 1pt; margin-bottom: 2pt; }
header .meta { text-align: right; font-size: 8.5pt; color: #475569; }
header .meta b { color: #141a4d; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tfoot { display: table-row-group; }
tr { break-inside: avoid; }
th { background: #1b2168; color: #fff; font-size: 7pt; text-transform: uppercase; letter-spacing: .4pt; text-align: left; padding: 4pt 4pt; white-space: nowrap; }
td { padding: 3pt 4pt; border-bottom: .6pt solid #e2e8f0; vertical-align: top; }
tbody tr:nth-child(even) td { background: #f8fafc; }
tfoot td { font-weight: bold; background: #eef0fb; border-top: 1pt solid #1b2168; }
.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cod { color: #64748b; font-size: 7.5pt; font-weight: normal; }
.nw { white-space: nowrap; }
.dev { color: #be123c; font-size: 7pt; font-weight: bold; }
@media screen { body { max-width: 277mm; margin: 10mm auto; } }
`;
