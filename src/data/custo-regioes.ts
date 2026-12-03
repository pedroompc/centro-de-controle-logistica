// Base do "custo para atender cada região" (Relatório geral de custos): notas,
// peso, venda e viagens do mês por região, mais o km do rastreador.
//
// Venda = a mesma "venda entregue" do card Custo de entrega ÷ venda entregue
// (getFaturadoEntregaRetira): VIEW_VENDAS_RESUMO_FATURAMENTO líquida de ST/IPI,
// menos as devoluções que entraram no período (VIEW_DEVOL_RESUMO_FATURAMENTO),
// cada uma na região da venda de origem. A soma das regiões de entrega bate com a
// venda entregue do card; com a Retira, com entrega + retira. Nota em carga com
// motorista de verdade = entrega (vai para a região da cidade do cliente); senão
// = retira.
import { queryWinthor } from "@/lib/oracle/client";
import { getRotas } from "./calendario-rotas";
import { lerHodometroPeriodo } from "./frota-km";
import { filialIn } from "./filiais";
import { motoristaDeEntrega } from "./regras-winthor";
import { criarIndiceCalendario } from "@/domain/pedidos-a-faturar/calendario";
import { mapaKmDia, normalizarPlaca } from "@/domain/frota";
import { baseDasRegioes, descontarDevolucoes, regiaoDaCidade, type BaseRegiao, type TrechoRegiao } from "@/domain/custo-regioes";

const SQL = `
WITH v AS (
  SELECT a.NUMTRANSVENDA,
         SUM(NVL(a.VLVENDA, 0) - NVL(a.ICMSRETIDO, 0) - NVL(a.VLIPI, 0) - NVL(a.VLDEVOLCLI, 0)) VL
    FROM VIEW_VENDAS_RESUMO_FATURAMENTO a
   WHERE a.CONDVENDA IN (0, 1, 5, 7, 9, 11, 14)
     AND a.CODFISCAL NOT IN (522, 622, 722, 532, 632, 732)
     AND ${filialIn("a.CODFILIAL")}
     AND a.DTSAIDA >= TO_DATE(:ini, 'YYYY-MM-DD') AND a.DTSAIDA < TO_DATE(:fim, 'YYYY-MM-DD') + 1
   GROUP BY a.NUMTRANSVENDA
),
n AS (
  SELECT v.VL, TRUNC(nf.DTSAIDA) DIA, nf.CODCLI, NVL(nf.TOTPESO, 0) PESO,
         car.CODVEICULO, car.CODMOTORISTA,
         CASE WHEN ${motoristaDeEntrega("car.CODMOTORISTA")} THEN 1 ELSE 0 END ENTREGA
    FROM v
    LEFT JOIN PCNFSAID nf ON nf.NUMTRANSVENDA = v.NUMTRANSVENDA
    LEFT JOIN PCCARREG car ON car.NUMCAR = nf.NUMCAR
),
g AS (
  SELECT n.*, CASE WHEN ENTREGA = 1
                   THEN NVL(CODVEICULO, 0) || '-' || CODMOTORISTA || '-' || TO_CHAR(DIA, 'YYYYMMDD') END VIAGEM
    FROM n
)
SELECT g.VIAGEM, MAX(ve.PLACA) PLACA, TO_CHAR(MIN(g.DIA), 'YYYY-MM-DD') DIA,
       c.MUNICENT CIDADE, c.ESTENT UF,
       COUNT(*) NOTAS, SUM(g.PESO) PESO, SUM(g.VL) VALOR,
       COUNT(DISTINCT g.CODCLI || '-' || TO_CHAR(g.DIA, 'YYYYMMDD')) ENTREGAS
  FROM g
  LEFT JOIN PCVEICUL ve ON ve.CODVEICULO = g.CODVEICULO
  LEFT JOIN PCCLIENT c ON c.CODCLI = g.CODCLI
 GROUP BY g.VIAGEM, c.MUNICENT, c.ESTENT`;

// Devoluções que entraram no período, pela venda de origem — mesma consulta do
// SQL_DEV_ENTREGA_RETIRA do card (src/data/faturamento.ts), aberta pela cidade do
// cliente da venda para cair na região certa.
const SQL_DEV = `
WITH d AS (
  SELECT v.NUMTRANSVENDA, SUM(v.VLDEVOLUCAO - (v.VLIPI + v.VLST)) VL
    FROM VIEW_DEVOL_RESUMO_FATURAMENTO v
   WHERE v.DTCANCEL IS NULL AND ${filialIn("v.CODFILIAL")}
     AND v.DTENT >= TO_DATE(:ini, 'YYYY-MM-DD') AND v.DTENT < TO_DATE(:fim, 'YYYY-MM-DD') + 1
     AND NVL(v.NUMTRANSVENDA, 0) > 0
   GROUP BY v.NUMTRANSVENDA
),
g AS (
  SELECT CASE WHEN ${motoristaDeEntrega("car.CODMOTORISTA")} THEN 1 ELSE 0 END ENTREGA, nf.CODCLI, d.VL
    FROM d
    LEFT JOIN PCNFSAID nf ON nf.NUMTRANSVENDA = d.NUMTRANSVENDA
    LEFT JOIN PCCARREG car ON car.NUMCAR = nf.NUMCAR
)
SELECT g.ENTREGA, c.MUNICENT CIDADE, c.ESTENT UF, SUM(g.VL) VALOR
  FROM g
  LEFT JOIN PCCLIENT c ON c.CODCLI = g.CODCLI
 GROUP BY g.ENTREGA, c.MUNICENT, c.ESTENT`;

const num = (v: unknown) => (v == null ? 0 : Number(v));
const str = (v: unknown) => (v == null || String(v).trim() === "" ? null : String(v).trim());

export interface BaseRegioesMes {
  regioes: BaseRegiao[];
  /** Placas com viagem no mês e sem rastreador (km estimado pela média da região). */
  viagensSemRastreador: number;
  viagens: number;
}

/** Base por região de [ini, fim]; `null` se o Winthor cair. */
export async function lerBaseRegioes(ini: string, fim: string): Promise<BaseRegioesMes | null> {
  try {
    const [rows, devs, rotas, hodometro] = await Promise.all([
      queryWinthor<Record<string, unknown>>(SQL, { ini, fim }),
      queryWinthor<Record<string, unknown>>(SQL_DEV, { ini, fim }),
      getRotas(),
      lerHodometroPeriodo(ini, fim),
    ]);
    const indice = criarIndiceCalendario(rotas ?? []);
    const regiaoOp = (c: string | null) => indice.buscar(c)?.regiaoOperacional ?? null;
    const trechos: TrechoRegiao[] = rows.map((r) => {
      const viagem = str(r.VIAGEM);
      return {
        viagem,
        placa: str(r.PLACA),
        dia: String(r.DIA),
        regiao: viagem === null ? "Retira" : regiaoDaCidade(str(r.CIDADE), str(r.UF), regiaoOp),
        notas: num(r.NOTAS),
        peso: num(r.PESO),
        valor: num(r.VALOR),
        entregas: num(r.ENTREGAS),
      };
    });
    const kmDia = mapaKmDia(hodometro ?? []);
    const rastreadas = new Set([...kmDia.keys()].map((k) => k.split("|")[0]));
    const viagens = new Map<string, string | null>();
    for (const t of trechos) if (t.viagem) viagens.set(t.viagem, t.placa);
    const semRastreador = [...viagens.values()].filter((p) => !rastreadas.has(normalizarPlaca(p))).length;
    const devolucoes = devs.map((d) => ({
      regiao: num(d.ENTREGA) === 1 ? regiaoDaCidade(str(d.CIDADE), str(d.UF), regiaoOp) : ("Retira" as const),
      valor: num(d.VALOR),
    }));
    return {
      regioes: descontarDevolucoes(baseDasRegioes(trechos, kmDia, fim), devolucoes),
      viagensSemRastreador: semRastreador,
      viagens: viagens.size,
    };
  } catch (erro) {
    console.error("[custo-regioes] indisponível:", (erro as Error).message);
    return null;
  }
}
