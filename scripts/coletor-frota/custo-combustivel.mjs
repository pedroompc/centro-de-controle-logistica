// Diesel da frota no custo logístico: o que foi PAGO, lido do contas a pagar do
// Winthor (PCLANC), não mais estimado pelo GPS (decisão do Pedro, 01/12/2026).
//
//   Combustível · Diesel   conta 155 (COMBUSTIVEL FROTA) da filial 2 — DIA LOG
//                          Transportadora, a empresa da frota. As notas dos
//                          postos (Multi Posto Outlet, Faro) entram semanais,
//                          como "1 UN de Z-COMBUSTIVEL" pelo total: não há litros.
//
// Pela DATA DO LANÇAMENTO, como os terceiros. Fora: filiais 1/11 (outros carros),
// troca de óleo (401015) e ARLA (401016). Cancelado fica fora; estorno abate.
// Todo ciclo recalcula desde julho/2026: nota lançada atrasada corrige o mês dela.
//
// O prefixo NÃO é "Frota · ": essas linhas são do ciclo da frota, que apaga as
// que não reconhece. "Combustível" cai na Logística Entrega (grupoDoLancamento).

export const PREFIXO_COMBUSTIVEL = "Combustível · ";
export const LINHA_DIESEL = `${PREFIXO_COMBUSTIVEL}Diesel`;

export const SQL_COMBUSTIVEL = `
SELECT TO_CHAR(TRUNC(DTLANC, 'MM'), 'YYYY-MM-DD') MES, SUM(VALOR) VALOR
FROM PCLANC
WHERE CODFILIAL = '2' AND CODCONTA = 155 AND DTCANCEL IS NULL
  AND DTLANC >= TO_DATE(:desde, 'YYYY-MM-DD')
GROUP BY TRUNC(DTLANC, 'MM') ORDER BY 1`;

const centavos = (v) => Math.round(v * 100) / 100;

/**
 * Linha do diesel por mês. Todo mês de `meses` sai com a linha (zero quando não
 * teve nota), para o valor antigo sumir se a nota for cancelada no Winthor.
 * @returns Map mes → [{nome, tipo, valor}]
 */
export function linhasCustoCombustivel(rows, meses) {
  const soma = new Map();
  for (const r of rows) {
    const mes = String(r.MES).slice(0, 10);
    soma.set(mes, (soma.get(mes) ?? 0) + Number(r.VALOR || 0));
  }
  return new Map(meses.map((mes) => [mes, [{ nome: LINHA_DIESEL, tipo: "variavel", valor: centavos(soma.get(mes) ?? 0) }]]));
}
