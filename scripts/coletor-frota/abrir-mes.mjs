// Abertura do mês: os custos fixos do mês novo entram sozinhos (coletor, a
// cada hora) ou pelo botão "Abrir mês" — a mesma regra nos dois (este módulo é
// JS puro de propósito: o coletor roda em node sem TypeScript e o app importa
// daqui também).
//
// Regra (Pedro, 07/12/2026): o mês novo REPETE os fixos lançados à mão no mês
// anterior (Galpão, casas…). O cadastro de fixos não é o molde: ele já estava
// fora da realidade (Galpão encerrado lá, mas pago todo mês). Ficam de fora as
// linhas que têm fonte própria — Frota (coletor), Equipamento (cadastro de
// equipamentos), Terceiros e Combustível (Winthor).

export const PREFIXOS_AUTOMATICOS = ["Frota · ", "Equipamento · ", "Terceiros · ", "Combustível · "];

/** Fixo lançado à mão (não vem de outra fonte). */
export const ehFixoManual = (l) =>
  l.tipo === "fixo" && !PREFIXOS_AUTOMATICOS.some((p) => String(l.nome).startsWith(p));

const mesDe = (l) => String(l.mes).slice(0, 10);

/** Mês aberto = já tem algum fixo lançado à mão (linhas de Frota/Equipamento não contam). */
export const mesAberto = (lancamentos, mes) => lancamentos.some((l) => mesDe(l) === mes && ehFixoManual(l));

/**
 * Linhas a inserir para abrir `mes`: os fixos manuais do último mês anterior que
 * os tem. Mês já aberto, ou sem nenhum mês anterior com fixos → [].
 */
export function fixosParaAbrir(lancamentos, mes) {
  if (mesAberto(lancamentos, mes)) return [];
  const manuais = lancamentos.filter((l) => ehFixoManual(l) && mesDe(l) < mes);
  if (!manuais.length) return [];
  const base = manuais.reduce((m, l) => (mesDe(l) > m ? mesDe(l) : m), "");
  return manuais
    .filter((l) => mesDe(l) === base)
    .map((l) => ({ mes, nome: String(l.nome), tipo: "fixo", valor: Number(l.valor) || 0 }));
}

/** "yyyy-mm-01" do mês corrente em Recife. */
export function mesCorrente(agora = new Date()) {
  return `${agora.toLocaleDateString("sv-SE", { timeZone: "America/Recife" }).slice(0, 7)}-01`;
}

export const PREFIXO_EQUIPAMENTO = "Equipamento · ";

/**
 * Cópia de linhasDeEquipamento (src/domain/equipamentos-custo.ts) para o coletor,
 * que não lê TypeScript; o teste garante que as duas dão o mesmo resultado.
 */
export function linhasDeEquipamento(equipamentos) {
  const porNome = new Map();
  for (const e of equipamentos) {
    if (e.quantidade <= 0) continue;
    const t = porNome.get(e.nome) ?? { quantidade: 0, gratis: 0, valor: 0 };
    t.quantidade += e.quantidade;
    if (e.custoUnitario > 0) t.valor += e.quantidade * e.custoUnitario;
    else t.gratis += e.quantidade;
    porNome.set(e.nome, t);
  }
  return [...porNome.entries()]
    .map(([nome, t]) => {
      const gratis = t.gratis === t.quantidade ? "grátis" : t.gratis ? `${t.gratis} grátis` : "";
      const qtd = [t.quantidade > 1 ? `${t.quantidade} un` : "", gratis].filter(Boolean).join(" · ");
      return { nome: `${PREFIXO_EQUIPAMENTO}${nome}${qtd ? ` (${qtd})` : ""}`, valor: Math.round(t.valor * 100) / 100 };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}
