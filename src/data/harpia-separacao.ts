import { queryWinthor } from "@/lib/oracle/client";
import { filialIn } from "./filiais";
import { inicioFimDoMes } from "@/domain/periodo";
import { CORTE_DIA_OPERACIONAL as C, configTurno, sqlDiaOperacional, sqlTurnoDaHora, type TurnoSep } from "@/domain/turnos-separacao";
import { aplicarPesoWinthor, type DiaSep, type ErroSep, type LinhaSep, type MapaSep, type PaginaSep, type ProdutoTurnoSep } from "@/domain/separacao";

/**
 * Separação no Harpia (WMS, esquema HARPIAW2 no mesmo Oracle do Winthor).
 * Fórmulas e consultas de validação: docs/bi-separacao/indicadores.md.
 *
 * O MAPA entra no dia operacional da sua 1ª conferência (− 07h): de dia o mapa
 * é conferido logo que a separação termina; à noite, separação e conferência
 * acontecem na mesma madrugada. Sem separador registrado, o turno sai da hora
 * em que o conferente do mapa começou a conferir naquele dia (ver CTE_MAPA).
 * Fontes:
 * - linhas: PLAN_SEP_MAPA_MERC_1196 — cada linha é um ENDEREÇO VISITADO (como a
 *   operação chama): mapa × página × endereço (PORTA_PALLET) é único na tabela
 * - separador: PLAN_SEP_MAPA_PAGINA_OS_1236 (quem separou cada página, início/fim)
 *   — só parte das páginas tem nome (a noite não registra); o resto fica sem separador
 * - pedidos/clientes: PLAN_SEP_MAPA_GUIAS_1198; carga: PLAN_SEP_MAPA_1195
 * - erro: PLAN_SEP_MAPA_MERC_ERRO_1199 (ORIGEM_ERRO S = separador, C = conferente)
 * - peso: o do WINTHOR — Σ PCPEDC.TOTPESO dos pedidos da carga do mapa (carga ↔
 *   mapa é 1 para 1 em toda a PLAN_SEP_MAPA_1195), repartido entre as linhas do
 *   mapa pelo peso estimado de cada uma (unidades × PCPRODUT.PESOBRUTO). Carga
 *   que não existe no PCPEDC (venda balcão, tipo 3) fica com a estimativa.
 */

const AVERIG = "HARPIAW2.PLAN_SEP_MAPA_AVERIG_1197";
const MERC = "HARPIAW2.PLAN_SEP_MAPA_MERC_1196";
const PAGINA = "HARPIAW2.PLAN_SEP_MAPA_PAGINA_OS_1236";
const GUIAS = "HARPIAW2.PLAN_SEP_MAPA_GUIAS_1198";
const MAPA = "HARPIAW2.PLAN_SEP_MAPA_1195";
const ERRO = "HARPIAW2.PLAN_SEP_MAPA_MERC_ERRO_1199";

// Mapas do período: 1ª conferência dentro dos dias operacionais [:ini, :fim].
// Lê 7 dias antes para o MIN não pegar um mapa que começou antes da janela
// (há mapa com conferência de mais de 24h; o script de validação checa > 7 dias).
// CONF = conferente que mais bipou o mapa; SESSAO_INI = hora em que ESSE
// conferente começou a conferir naquele dia operacional. É a referência de
// turno do mapa sem separador: quem começou de dia e passou das 20h (ex.: o
// conferente da tarde que fica até 21h) continua no Dia. A sessão só conta a
// partir das 12h: antes disso é o fim da noite anterior (bips até ~07h30 que já
// caem no dia operacional seguinte) ou abastecimento — sem esse corte o
// conferente da noite que bipou às 07h teria a noite inteira jogada no Dia.
const INICIO_SESSAO = 12;
// A noite não tem hora para acabar: vai até a demanda zerar (07h–09h é comum,
// e no sábado/feriado a turma do dia nem vem — quem bipa de manhã é a noite).
// Mapa com 1ª conferência entre 07h e 12h, por conferente que JÁ bipava na
// madrugada (04h–07h do mesmo dia), é a noite anterior continuando: vai para o
// dia operacional anterior e a sessão dele começa na madrugada (→ turno Noite).
// A turma do dia não bipa de madrugada, então não é afetada (Pedro, 26/11/2026).
const INICIO_MADRUGADA = 4;
// Turno HABITUAL do conferente, tirado das bipagens dele no Harpia (30 dias
// antes do período até o fim dele): quem bipa ≥ 60% das vezes na janela da
// noite é conferente da Noite. Mapa sem separador conferido por ele é da Noite
// a qualquer hora — a noite também trabalha de dia em domingo, feriado e
// Finados, e a hora jogava esses mapas no Dia (Pedro, 30/11/2026). Em out–nov
// a divisão é nítida: noite 92–98% das bipagens à noite, dia 0–28%.
// Conferente com pouco histórico (< 200 bipagens) segue a regra da hora.
const HABITO_DIAS = 30;
const HABITO_MIN_BIPS = 200;
const HABITO_PCT_NOITE = 0.6;
const INICIO_NOITE = configTurno("noite").inicio;
const sqlHora = (col: string) => `TO_NUMBER(TO_CHAR(${col}, 'HH24'))`;
const CTE_MAPA = `
conf AS (
  SELECT a.SEQ_PLANILHA_PF_1197 AS MAPA, a.USU_AVERIG_1197 AS USU, a.DTHR_AVERIG_1197 AS DTHR
    FROM ${AVERIG} a
   WHERE a.DTHR_AVERIG_1197 >= TO_DATE(:ini, 'YYYY-MM-DD') + ${C}/24 - 7
     AND a.DTHR_AVERIG_1197 < TO_DATE(:fim, 'YYYY-MM-DD') + 1 + ${INICIO_SESSAO}/24
), conf_noite AS (
  SELECT a.USU_AVERIG_1197 AS USU
    FROM ${AVERIG} a
   WHERE a.DTHR_AVERIG_1197 >= TO_DATE(:ini, 'YYYY-MM-DD') - ${HABITO_DIAS}
     AND a.DTHR_AVERIG_1197 < TO_DATE(:fim, 'YYYY-MM-DD') + 1 + ${INICIO_SESSAO}/24
   GROUP BY a.USU_AVERIG_1197
  HAVING COUNT(*) >= ${HABITO_MIN_BIPS}
     AND SUM(CASE WHEN ${sqlTurnoDaHora(sqlHora("a.DTHR_AVERIG_1197"))} = 'noite' THEN 1 ELSE 0 END) >= ${HABITO_PCT_NOITE} * COUNT(*)
), sessao AS (
  SELECT USU, ${sqlDiaOperacional("DTHR")} AS DIA, MIN(DTHR) AS INI
    FROM conf
   WHERE ${sqlHora("DTHR")} >= ${INICIO_SESSAO}
   GROUP BY USU, ${sqlDiaOperacional("DTHR")}
), madrugada AS (
  SELECT USU, TRUNC(DTHR) AS DIA, MIN(DTHR) AS INI
    FROM conf
   WHERE ${sqlHora("DTHR")} >= ${INICIO_MADRUGADA} AND ${sqlHora("DTHR")} < ${C}
   GROUP BY USU, TRUNC(DTHR)
), mapa0 AS (
  SELECT MAPA, MIN(DTHR) AS CONF_INI, STATS_MODE(USU) AS CONF
    FROM conf
   GROUP BY MAPA
  HAVING MIN(DTHR) >= TO_DATE(:ini, 'YYYY-MM-DD') + ${C}/24
     AND MIN(DTHR) < TO_DATE(:fim, 'YYYY-MM-DD') + 1 + ${INICIO_SESSAO}/24
), mapa1 AS (
  SELECT m.MAPA, m.CONF_INI, m.CONF,
         CASE WHEN ${sqlHora("m.CONF_INI")} >= ${C} AND ${sqlHora("m.CONF_INI")} < ${INICIO_SESSAO} THEN md.INI END AS MADRUG_INI,
         s.INI AS TARDE_INI,
         CASE WHEN cn.USU IS NOT NULL THEN 1 ELSE 0 END AS CONF_NOITE
    FROM mapa0 m
    LEFT JOIN sessao s ON s.USU = m.CONF AND s.DIA = ${sqlDiaOperacional("m.CONF_INI")}
    LEFT JOIN madrugada md ON md.USU = m.CONF AND md.DIA = TRUNC(m.CONF_INI)
    LEFT JOIN conf_noite cn ON cn.USU = m.CONF
), mapa2 AS (
  SELECT * FROM (
    SELECT MAPA, CONF_INI, CONF, CONF_NOITE,
           ${sqlDiaOperacional("CONF_INI")} - CASE WHEN MADRUG_INI IS NOT NULL THEN 1 ELSE 0 END AS DIA_OP,
           CASE WHEN MADRUG_INI IS NOT NULL THEN MADRUG_INI
                WHEN ${sqlHora("CONF_INI")} >= ${INICIO_SESSAO} THEN LEAST(NVL(TARDE_INI, CONF_INI), CONF_INI)
                ELSE CONF_INI END AS SESSAO_INI
      FROM mapa1)
   WHERE DIA_OP BETWEEN TO_DATE(:ini, 'YYYY-MM-DD') AND TO_DATE(:fim, 'YYYY-MM-DD')
), mapa AS (
  -- HORA_TURNO: hora que decide o turno do mapa sem separador. Conferente
  -- habitual da noite → início da noite; os demais → início da sessão.
  SELECT mapa2.*,
         CASE WHEN CONF_NOITE = 1 THEN ${INICIO_NOITE} ELSE ${sqlHora("SESSAO_INI")} END AS HORA_TURNO
    FROM mapa2
)`;

// Peso e valor do Winthor de cada mapa: pedidos não cancelados da carga (filiais 1 e 11).
// Valor = PCPEDC.VLATEND (o que foi atendido, já sem corte). A separação vem
// ANTES da nota (nenhuma carga tem NF no dia em que é separada), então o valor
// é o do pedido; a nota sai ~3% acima por imposto (ST/IPI).
const CTE_PESO_WT = `
peso_wt AS (
  SELECT mp.MAPA, SUM(NVL(p.TOTPESO, 0)) AS KG, SUM(NVL(p.VLATEND, 0)) AS VALOR
    FROM mapa mp
    JOIN ${MAPA} m ON m.SEQ_PLANILHA_PK_1195 = mp.MAPA
    JOIN PCPEDC p ON p.NUMCAR = m.CARGA_1195
   WHERE m.CARGA_1195 > 0 AND p.POSICAO <> 'C' AND ${filialIn("p.CODFILIAL")}
   GROUP BY mp.MAPA
)`;

const DIA = `TO_CHAR(mp.DIA_OP, 'YYYY-MM-DD')`;
const UNIDADES = `(NVL(x.QTD_FATURADA_CX_1196, 0) * NVL(pr.QTUNITCX, 1) + NVL(x.QTD_FATURADA_UN_1196, 0))`;
// Página com separador: chave (mapa, nº da OS da página) é única na 1236.
const JOIN_PAGINA = `LEFT JOIN ${PAGINA} pg ON pg.SEQ_PLANILHA_PF_1236 = x.SEQ_PLANILHA_PF_1196 AND pg.N_OS_PAGINA_1236 = x.N_OS_PAGINA_1196 AND pg.USU_SEP_FK_1236 IS NOT NULL`;
const HORA_REF = `NVL(TO_NUMBER(TO_CHAR(pg.DT_HR_INI_SEP_1236, 'HH24')), mp.HORA_TURNO)`;

export const SQL_LINHAS = `
WITH ${CTE_MAPA}
SELECT mp.MAPA, ${DIA} AS DIA, pg.USU_SEP_FK_1236 AS USU, ${HORA_REF} AS HORA,
       COUNT(*) AS LINHAS,
       SUM(NVL(x.QTD_FATURADA_CX_1196, 0)) AS CX,
       SUM(${UNIDADES}) AS UN,
       SUM(${UNIDADES} * NVL(pr.PESOBRUTO, 0)) AS KG
  FROM mapa mp
  JOIN ${MERC} x ON x.SEQ_PLANILHA_PF_1196 = mp.MAPA
  ${JOIN_PAGINA}
  LEFT JOIN PCPRODUT pr ON pr.CODPROD = x.MERC_PF_1196
 GROUP BY mp.MAPA, mp.DIA_OP, pg.USU_SEP_FK_1236, ${HORA_REF}`;

export const SQL_MAPAS = `
WITH ${CTE_MAPA}
SELECT mp.MAPA, ${DIA} AS DIA, MAX(m.TIPO_SEPARACAO_1195) AS TIPO,
       COUNT(DISTINCT g.NUM_PEDCONF_FK_1198) AS PEDIDOS,
       COUNT(DISTINCT NULLIF(g.CLI_FK_1198, 0)) AS CLIENTES
  FROM mapa mp
  JOIN ${MAPA} m ON m.SEQ_PLANILHA_PK_1195 = mp.MAPA
  LEFT JOIN ${GUIAS} g ON g.SEQ_PLANILHA_PF_1198 = mp.MAPA
 GROUP BY mp.MAPA, mp.DIA_OP`;

export const SQL_PESO_MAPA = `
WITH ${CTE_MAPA}, ${CTE_PESO_WT}
SELECT MAPA, KG, VALOR FROM peso_wt`;

// Distintos por dia e no mês (linha com DIA nulo = total do mês).
// Carga de venda balcão (mapa tipo 3) é carga de sistema, não carregamento: fica fora.
export const SQL_DIAS = `
WITH ${CTE_MAPA}
SELECT CASE WHEN GROUPING(mp.DIA_OP) = 1 THEN NULL ELSE ${DIA} END AS DIA,
       COUNT(DISTINCT g.NUM_PEDCONF_FK_1198) AS PEDIDOS,
       COUNT(DISTINCT NULLIF(g.CLI_FK_1198, 0)) AS CLIENTES,
       COUNT(DISTINCT CASE WHEN m.TIPO_SEPARACAO_1195 <> 3 THEN m.CARGA_1195 END) AS CARGAS,
       COUNT(DISTINCT mp.MAPA) AS MAPAS
  FROM mapa mp
  JOIN ${MAPA} m ON m.SEQ_PLANILHA_PK_1195 = mp.MAPA
  LEFT JOIN ${GUIAS} g ON g.SEQ_PLANILHA_PF_1198 = mp.MAPA
 GROUP BY GROUPING SETS ((mp.DIA_OP), ())`;

export const SQL_SKUS = `
WITH ${CTE_MAPA}
SELECT COUNT(DISTINCT x.MERC_PF_1196) AS SKUS
  FROM mapa mp JOIN ${MERC} x ON x.SEQ_PLANILHA_PF_1196 = mp.MAPA`;

// Produto distinto por (dia, separador, turno pela hora): o servidor resolve o
// turno (cadastro do separador vence a hora) e conta os SKUs de cada dia × turno.
export const SQL_PRODUTOS_TURNO = `
WITH ${CTE_MAPA}
SELECT DISTINCT ${DIA} AS DIA, pg.USU_SEP_FK_1236 AS USU, ${sqlTurnoDaHora(HORA_REF)} AS TURNO, x.MERC_PF_1196 AS PRODUTO
  FROM mapa mp
  JOIN ${MERC} x ON x.SEQ_PLANILHA_PF_1196 = mp.MAPA
  ${JOIN_PAGINA}`;

// SKUs distintos por (dia, turno) já agregados no banco — para períodos longos,
// em que trazer cada (dia, separador, produto) passa de 1 milhão de linhas.
// O turno do separador ligado a um funcionário vem do cadastro (listas de
// binds); o resto, da hora — a mesma regra de skusPorTurnoDia.
const SQL_SKUS_TURNO_DIA = (dia: number, noite: number) => {
  const lista = (pre: string, n: number) => Array.from({ length: n }, (_, i) => `:${pre}${i}`).join(",");
  const turno = `CASE${dia ? ` WHEN pg.USU_SEP_FK_1236 IN (${lista("d", dia)}) THEN 'dia'` : ""}${noite ? ` WHEN pg.USU_SEP_FK_1236 IN (${lista("n", noite)}) THEN 'noite'` : ""} ELSE ${sqlTurnoDaHora(HORA_REF)} END`;
  return `
WITH ${CTE_MAPA}, base AS (
  SELECT ${DIA} AS DIA, ${turno} AS TURNO, x.MERC_PF_1196 AS PRODUTO
    FROM mapa mp
    JOIN ${MERC} x ON x.SEQ_PLANILHA_PF_1196 = mp.MAPA
    ${JOIN_PAGINA}
)
SELECT DIA, TURNO, COUNT(DISTINCT PRODUTO) AS SKUS FROM base GROUP BY DIA, TURNO`;
};

/** SKUs distintos por dia operacional e turno em [ini, fim] (agregado no Oracle). */
export async function lerSkusTurnoDia(ini: string, fim: string, turnoDoUsuario: Map<number, TurnoSep>): Promise<{ dia: string; turno: TurnoSep; skus: number }[]> {
  const dia = [...turnoDoUsuario].filter(([, t]) => t === "dia").map(([u]) => u);
  const noite = [...turnoDoUsuario].filter(([, t]) => t === "noite").map(([u]) => u);
  const binds: Record<string, string | number> = { ini, fim };
  dia.forEach((u, i) => (binds[`d${i}`] = u));
  noite.forEach((u, i) => (binds[`n${i}`] = u));
  const rows = await queryWinthor<Record<string, unknown>>(SQL_SKUS_TURNO_DIA(dia.length, noite.length), binds);
  return rows.map((r) => ({ dia: String(r.DIA), turno: String(r.TURNO) as TurnoSep, skus: num(r.SKUS) }));
}

// Erro → linha (mapa × produto × pedido) → página → separador. Só atribui
// quando TODAS as linhas da chave são do mesmo separador registrado.
export const SQL_ERROS = `
WITH ${CTE_MAPA},
lin AS (
  SELECT x.SEQ_PLANILHA_PF_1196 AS MAPA, x.MERC_PF_1196 AS MERC, x.NUM_PEDCONF_FK_1196 AS PED,
         COUNT(*) AS N, COUNT(pg.USU_SEP_FK_1236) AS NU,
         MIN(pg.USU_SEP_FK_1236) AS U1, MAX(pg.USU_SEP_FK_1236) AS U2, MIN(pg.DT_HR_INI_SEP_1236) AS PINI
    FROM mapa mp
    JOIN ${MERC} x ON x.SEQ_PLANILHA_PF_1196 = mp.MAPA
    ${JOIN_PAGINA}
   GROUP BY x.SEQ_PLANILHA_PF_1196, x.MERC_PF_1196, x.NUM_PEDCONF_FK_1196
), item AS (
  -- 1 linha por item (mapa × produto × pedido) e origem: assim o item com
  -- bloqueio de falta E de sobra conta 1 vez nos itens.
  SELECT e.SEQ_PLANILHA_PF_1199 AS MAPA, e.MERC_PF_1199 AS MERC, e.NUM_PEDCONF_FK_1199 AS PED,
         CASE e.ORIGEM_ERRO_1199 WHEN 'S' THEN 'separador' WHEN 'C' THEN 'conferente' ELSE 'sem_origem' END AS ORIGEM,
         COUNT(*) AS OCORR,
         SUM(CASE WHEN NVL(e.QTD_CARGA_UN_1199, 0) > NVL(e.QTD_BIPADA_UN_1199, 0) THEN 1 ELSE 0 END) AS FALTA,
         SUM(CASE WHEN NVL(e.QTD_CARGA_UN_1199, 0) < NVL(e.QTD_BIPADA_UN_1199, 0) THEN 1 ELSE 0 END) AS SOBRA,
         SUM(ABS(NVL(e.QTD_CARGA_UN_1199, 0) - NVL(e.QTD_BIPADA_UN_1199, 0))) AS UN
    FROM ${ERRO} e
   WHERE e.SEQ_PLANILHA_PF_1199 IN (SELECT MAPA FROM mapa)
   GROUP BY e.SEQ_PLANILHA_PF_1199, e.MERC_PF_1199, e.NUM_PEDCONF_FK_1199,
            CASE e.ORIGEM_ERRO_1199 WHEN 'S' THEN 'separador' WHEN 'C' THEN 'conferente' ELSE 'sem_origem' END
), e AS (
  SELECT i.*, mp.DIA_OP,
         CASE WHEN l.N = l.NU AND l.U1 = l.U2 THEN l.U1 END AS USU,
         CASE WHEN l.N = l.NU AND l.U1 = l.U2 THEN ${sqlHora("l.PINI")} ELSE mp.HORA_TURNO END AS HORA
    FROM item i
    JOIN mapa mp ON mp.MAPA = i.MAPA
    LEFT JOIN lin l ON l.MAPA = i.MAPA AND l.MERC = i.MERC AND l.PED = i.PED
)
SELECT e.MAPA, TO_CHAR(e.DIA_OP, 'YYYY-MM-DD') AS DIA,
       e.USU, e.HORA, e.ORIGEM,
       SUM(e.OCORR) AS OCORR, COUNT(*) AS ITENS, SUM(e.UN) AS UN, SUM(e.FALTA) AS FALTA, SUM(e.SOBRA) AS SOBRA
  FROM e
 GROUP BY e.MAPA, e.DIA_OP, e.USU, e.HORA, e.ORIGEM`;

// ROWNUM (e não FETCH FIRST): o Oracle de produção não aceita a sintaxe ANSI.
const SQL_PRODUTOS = `
WITH ${CTE_MAPA}
SELECT * FROM (
  SELECT e.MERC_PF_1199 AS PRODUTO, COUNT(*) AS OCORR,
         COUNT(DISTINCT e.SEQ_PLANILHA_PF_1199 || '-' || e.NUM_PEDCONF_FK_1199) AS ITENS,
         SUM(ABS(NVL(e.QTD_CARGA_UN_1199, 0) - NVL(e.QTD_BIPADA_UN_1199, 0))) AS UN
    FROM ${ERRO} e JOIN mapa mp ON mp.MAPA = e.SEQ_PLANILHA_PF_1199
   WHERE e.ORIGEM_ERRO_1199 = 'S'
   GROUP BY e.MERC_PF_1199
   ORDER BY COUNT(*) DESC
) WHERE ROWNUM <= 15`;

// Endereços (PORTA_PALLET = rua·prédio·nível·apto, 2+2+2+3 dígitos, mesmos graus da
// DEPOSIT_EMPRESA_END_179) × produto, pelas visitas no mês: os 10 mais e os 10 menos visitados.
const SQL_ENDERECOS = `
WITH ${CTE_MAPA},
e AS (
  SELECT x.PORTA_PALLET_1196 AS ENDERECO, x.MERC_PF_1196 AS PRODUTO, COUNT(*) AS VISITAS,
         SUM(NVL(x.QTD_FATURADA_CX_1196, 0)) AS CX, SUM(${UNIDADES}) AS UN
    FROM mapa mp
    JOIN ${MERC} x ON x.SEQ_PLANILHA_PF_1196 = mp.MAPA
    LEFT JOIN PCPRODUT pr ON pr.CODPROD = x.MERC_PF_1196
   GROUP BY x.PORTA_PALLET_1196, x.MERC_PF_1196
), r AS (
  SELECT e.*, ROW_NUMBER() OVER (ORDER BY e.VISITAS DESC, e.UN DESC, e.ENDERECO) AS RM,
         ROW_NUMBER() OVER (ORDER BY e.VISITAS, e.UN, e.ENDERECO) AS RN,
         COUNT(*) OVER () AS TOTAL, COUNT(CASE WHEN e.VISITAS = 1 THEN 1 END) OVER () AS UMA
    FROM e
)
SELECT * FROM r WHERE RM <= 10 OR RN <= 10`;

// Páginas com separador dos mapas do período (intervalos em ms, horário local).
const SQL_PAGINAS = `
WITH ${CTE_MAPA}
SELECT pg.USU_SEP_FK_1236 AS USU, TO_CHAR(${sqlDiaOperacional("pg.DT_HR_INI_SEP_1236")}, 'YYYY-MM-DD') AS DIA,
       (pg.DT_HR_INI_SEP_1236 - DATE '1970-01-01') * 86400000 AS INI,
       (pg.DT_HR_FIM_SEP_1236 - DATE '1970-01-01') * 86400000 AS FIM
  FROM mapa mp
  JOIN ${PAGINA} pg ON pg.SEQ_PLANILHA_PF_1236 = mp.MAPA
 WHERE pg.USU_SEP_FK_1236 IS NOT NULL AND pg.DT_HR_INI_SEP_1236 IS NOT NULL AND pg.DT_HR_FIM_SEP_1236 IS NOT NULL`;

// Conferência por conferente e dia operacional (horas = 1ª à última bipagem do dia).
// Mesma regra da noite continuando (ver CTE_MAPA): bipagem das 07h às 12h de
// quem já bipava na madrugada conta no dia operacional anterior.
const SQL_CONFERENTES = `
WITH b AS (
  SELECT a.USU_AVERIG_1197 AS USU, a.DTHR_AVERIG_1197 AS DTHR, a.SEQ_PLANILHA_PF_1197 AS MAPA,
         NVL(a.QTD_AVERIG_TOTAL_UN_1197, 0) AS UN,
         MAX(CASE WHEN ${sqlHora("a.DTHR_AVERIG_1197")} >= ${INICIO_MADRUGADA} AND ${sqlHora("a.DTHR_AVERIG_1197")} < ${C} THEN 1 ELSE 0 END)
           OVER (PARTITION BY a.USU_AVERIG_1197, TRUNC(a.DTHR_AVERIG_1197)) AS MADRUG
    FROM ${AVERIG} a
   WHERE a.DTHR_AVERIG_1197 >= TO_DATE(:ini, 'YYYY-MM-DD') + ${C}/24
     AND a.DTHR_AVERIG_1197 < TO_DATE(:fim, 'YYYY-MM-DD') + 1 + ${INICIO_SESSAO}/24
), d AS (
  SELECT b.*, ${sqlDiaOperacional("DTHR")}
           - CASE WHEN MADRUG = 1 AND ${sqlHora("DTHR")} >= ${C} AND ${sqlHora("DTHR")} < ${INICIO_SESSAO} THEN 1 ELSE 0 END AS DIA_OP
    FROM b
)
SELECT TO_CHAR(d.DIA_OP, 'YYYY-MM-DD') AS DIA,
       d.USU,
       MAX(u.DESCR_COMPLETO_754) AS NOME,
       COUNT(*) AS BIPAGENS,
       SUM(d.UN) AS UN,
       COUNT(DISTINCT d.MAPA) AS MAPAS,
       (MAX(d.DTHR) - MIN(d.DTHR)) * 24 AS HORAS
  FROM d
  LEFT JOIN HARPIAW2.USUARIO_754 u ON u.USU_PK_754 = d.USU
 WHERE d.DIA_OP BETWEEN TO_DATE(:ini, 'YYYY-MM-DD') AND TO_DATE(:fim, 'YYYY-MM-DD')
 GROUP BY d.DIA_OP, d.USU`;

const SQL_NOMES = (n: number) =>
  `SELECT USU_PK_754 AS USU, DESCR_COMPLETO_754 AS NOME FROM HARPIAW2.USUARIO_754 WHERE USU_PK_754 IN (${Array.from({ length: n }, (_, i) => `:u${i}`).join(",")})`;

// Mês a mês (dia operacional), do início do histórico ao mês na tela.
const SQL_MESES = `
WITH ${CTE_MAPA}, ${CTE_PESO_WT},
lin AS (
  SELECT mp.MAPA, TRUNC(mp.DIA_OP, 'MM') AS MES, mp.DIA_OP AS DIA,
         COUNT(*) AS LINHAS, SUM(${UNIDADES} * NVL(pr.PESOBRUTO, 0)) AS KG
    FROM mapa mp JOIN ${MERC} x ON x.SEQ_PLANILHA_PF_1196 = mp.MAPA
    LEFT JOIN PCPRODUT pr ON pr.CODPROD = x.MERC_PF_1196
   GROUP BY mp.MAPA, TRUNC(mp.DIA_OP, 'MM'), mp.DIA_OP
), ped AS (
  SELECT g.SEQ_PLANILHA_PF_1198 AS MAPA, COUNT(DISTINCT g.NUM_PEDCONF_FK_1198) AS PEDIDOS
    FROM ${GUIAS} g WHERE g.SEQ_PLANILHA_PF_1198 IN (SELECT MAPA FROM mapa) GROUP BY g.SEQ_PLANILHA_PF_1198
)
SELECT TO_CHAR(lin.MES, 'YYYY-MM-DD') AS MES, SUM(lin.LINHAS) AS LINHAS, SUM(NVL(pw.KG, lin.KG)) AS KG,
       SUM(NVL(ped.PEDIDOS, 0)) AS PEDIDOS, COUNT(DISTINCT lin.DIA) AS DIAS
  FROM lin LEFT JOIN ped ON ped.MAPA = lin.MAPA
  LEFT JOIN peso_wt pw ON pw.MAPA = lin.MAPA
 GROUP BY lin.MES`;

const num = (v: unknown) => Number(v) || 0;
const usu = (v: unknown) => (v == null ? null : num(v));
const linhaSep = (r: Record<string, unknown>): LinhaSep => ({
  mapa: num(r.MAPA),
  dia: String(r.DIA),
  usuario: usu(r.USU),
  hora: num(r.HORA),
  linhas: num(r.LINHAS),
  caixas: num(r.CX),
  unidades: num(r.UN),
  kg: num(r.KG),
});
const pesoDoMapa = (rows: Record<string, unknown>[]) => new Map(rows.map((r) => [num(r.MAPA), num(r.KG)]));

export interface ConferenteDia {
  dia: string;
  usuario: number;
  nome: string | null;
  bipagens: number;
  unidades: number;
  mapas: number;
  horas: number;
}

export interface ProdutoErro {
  produto: number;
  descricao: string | null;
  ocorrencias: number;
  itens: number;
  unidades: number;
}

export interface EnderecoVisitado {
  endereco: string; // "09.02.00.101"
  produto: number;
  descricao: string | null;
  visitas: number;
  caixas: number;
  unidades: number;
}

export interface MesProducao {
  mes: string;
  linhas: number;
  kg: number;
  pedidos: number;
  dias: number;
}

/** Produção agregada do mês — sem nada que identifique pessoa além do id do separador (o servidor agrega antes de mandar à tela). */
export interface DadosHarpiaSeparacao {
  linhas: LinhaSep[];
  mapas: MapaSep[];
  dias: DiaSep[];
  totalMes: { pedidos: number; clientes: number; cargas: number; mapas: number; skus: number };
  erros: ErroSep[];
  produtosComErro: ProdutoErro[];
  produtosTurno: ProdutoTurnoSep[];
  /** Endereço × produto no mês: total, quantos com 1 visita só e as duas pontas. */
  enderecos: { total: number; umaVisita: number; mais: EnderecoVisitado[]; menos: EnderecoVisitado[] };
  /** Separadores com página registrada e o nome no Harpia — SÓ para o servidor resolver o turno. */
  usuarios: { usuario: number; nome: string | null }[];
}

/** Só para admin: o que identifica e mede cada pessoa. */
export interface DadosIndividuaisHarpia {
  paginas: PaginaSep[];
  conferentes: ConferenteDia[];
}

/** Produção, pedidos e erros dos dias operacionais [ini, fim] no Harpia. Lança erro (sem acesso, rede) — quem chama mostra. */
export async function lerSeparacaoHarpia(ini: string, fim: string, { produtosTurno = true }: { produtosTurno?: boolean } = {}): Promise<DadosHarpiaSeparacao> {
  const binds = { ini, fim };
  const [lin, maps, dias, skus, erros, prods, ends, prodTurno, pesoWt] = await Promise.all([
    queryWinthor<Record<string, unknown>>(SQL_LINHAS, binds),
    queryWinthor<Record<string, unknown>>(SQL_MAPAS, binds),
    queryWinthor<Record<string, unknown>>(SQL_DIAS, binds),
    queryWinthor<Record<string, unknown>>(SQL_SKUS, binds),
    queryWinthor<Record<string, unknown>>(SQL_ERROS, binds),
    queryWinthor<Record<string, unknown>>(SQL_PRODUTOS, binds),
    queryWinthor<Record<string, unknown>>(SQL_ENDERECOS, binds),
    produtosTurno ? queryWinthor<Record<string, unknown>>(SQL_PRODUTOS_TURNO, binds) : Promise.resolve([] as Record<string, unknown>[]),
    queryWinthor<Record<string, unknown>>(SQL_PESO_MAPA, binds),
  ]);
  const ids = [...new Set(lin.map((r) => usu(r.USU)).filter((u): u is number => u !== null))];
  const [descricoes, nomes] = await Promise.all([descricoesProdutos([...new Set([...prods, ...ends].map((r) => num(r.PRODUTO)).filter((c) => c > 0))]), nomesUsuarios(ids)]);
  const total = dias.find((r) => r.DIA == null);
  // R$ separado por dia: valor da carga de cada mapa no dia operacional do mapa.
  const diaDoMapa = new Map(maps.map((r) => [num(r.MAPA), String(r.DIA)]));
  const valorDia = new Map<string, number>();
  for (const r of pesoWt) {
    const d = diaDoMapa.get(num(r.MAPA));
    if (d) valorDia.set(d, (valorDia.get(d) ?? 0) + num(r.VALOR));
  }
  const endereco = (r: Record<string, unknown>): EnderecoVisitado => {
    const c = String(r.ENDERECO ?? "");
    return {
      endereco: c.length === 9 ? `${c.slice(0, 2)}.${c.slice(2, 4)}.${c.slice(4, 6)}.${c.slice(6)}` : c || "—",
      produto: num(r.PRODUTO),
      descricao: descricoes.get(num(r.PRODUTO)) ?? null,
      visitas: num(r.VISITAS),
      caixas: num(r.CX),
      unidades: num(r.UN),
    };
  };
  return {
    linhas: aplicarPesoWinthor(lin.map(linhaSep), pesoDoMapa(pesoWt)),
    mapas: maps.map((r) => ({ mapa: num(r.MAPA), dia: String(r.DIA), tipo: num(r.TIPO), pedidos: num(r.PEDIDOS), clientes: num(r.CLIENTES) })),
    dias: dias
      .filter((r) => r.DIA != null)
      .map((r) => ({ dia: String(r.DIA), pedidos: num(r.PEDIDOS), clientes: num(r.CLIENTES), cargas: num(r.CARGAS), mapas: num(r.MAPAS), valor: valorDia.get(String(r.DIA)) ?? 0 }))
      .sort((a, b) => a.dia.localeCompare(b.dia)),
    totalMes: {
      pedidos: num(total?.PEDIDOS),
      clientes: num(total?.CLIENTES),
      cargas: num(total?.CARGAS),
      mapas: num(total?.MAPAS),
      skus: num(skus[0]?.SKUS),
    },
    erros: erros.map((r) => ({
      mapa: num(r.MAPA),
      dia: String(r.DIA),
      usuario: usu(r.USU),
      hora: num(r.HORA),
      origem: String(r.ORIGEM) as ErroSep["origem"],
      ocorrencias: num(r.OCORR),
      itens: num(r.ITENS),
      unidades: num(r.UN),
      falta: num(r.FALTA),
      sobra: num(r.SOBRA),
    })),
    produtosComErro: prods.map((r) => ({
      produto: num(r.PRODUTO),
      descricao: descricoes.get(num(r.PRODUTO)) ?? null,
      ocorrencias: num(r.OCORR),
      itens: num(r.ITENS),
      unidades: num(r.UN),
    })),
    produtosTurno: prodTurno.map((r) => ({ dia: String(r.DIA), usuario: usu(r.USU), turnoHora: String(r.TURNO) as TurnoSep, produto: num(r.PRODUTO) })),
    enderecos: {
      total: num(ends[0]?.TOTAL),
      umaVisita: num(ends[0]?.UMA),
      mais: ends.filter((r) => num(r.RM) <= 10).sort((a, b) => num(a.RM) - num(b.RM)).map(endereco),
      menos: ends.filter((r) => num(r.RN) <= 10).sort((a, b) => num(a.RN) - num(b.RN)).map(endereco),
    },
    usuarios: ids.map((u) => ({ usuario: u, nome: nomes.get(u) ?? null })),
  };
}

/** Páginas por separador, conferência por conferente e nomes do Harpia. CHAMAR SÓ PARA ADMIN. */
export async function lerIndividuaisHarpia(ini: string, fim: string): Promise<DadosIndividuaisHarpia> {
  const binds = { ini, fim };
  const [pags, conf] = await Promise.all([
    queryWinthor<Record<string, unknown>>(SQL_PAGINAS, binds),
    queryWinthor<Record<string, unknown>>(SQL_CONFERENTES, binds),
  ]);
  return {
    paginas: pags.map((r) => ({ usuario: num(r.USU), dia: String(r.DIA), ini: num(r.INI), fim: num(r.FIM) })),
    conferentes: conf.map((r) => ({
      dia: String(r.DIA),
      usuario: num(r.USU),
      nome: r.NOME == null ? null : String(r.NOME),
      bipagens: num(r.BIPAGENS),
      unidades: num(r.UN),
      mapas: num(r.MAPAS),
      horas: num(r.HORAS),
    })),
  };
}

/** Período anterior para a evolução individual (admin): só linhas, erros e páginas. */
export async function lerProducaoIndividual(ini: string, fim: string): Promise<{ linhas: LinhaSep[]; erros: ErroSep[]; paginas: PaginaSep[] }> {
  const binds = { ini, fim };
  const [lin, erros, pags, pesoWt] = await Promise.all([
    queryWinthor<Record<string, unknown>>(SQL_LINHAS, binds),
    queryWinthor<Record<string, unknown>>(SQL_ERROS, binds),
    queryWinthor<Record<string, unknown>>(SQL_PAGINAS, binds),
    queryWinthor<Record<string, unknown>>(SQL_PESO_MAPA, binds),
  ]);
  return {
    linhas: aplicarPesoWinthor(lin.map(linhaSep), pesoDoMapa(pesoWt)),
    erros: erros.map((r) => ({
      mapa: num(r.MAPA), dia: String(r.DIA), usuario: usu(r.USU), hora: num(r.HORA),
      origem: String(r.ORIGEM) as ErroSep["origem"],
      ocorrencias: num(r.OCORR), itens: num(r.ITENS), unidades: num(r.UN), falta: num(r.FALTA), sobra: num(r.SOBRA),
    })),
    paginas: pags.map((r) => ({ usuario: num(r.USU), dia: String(r.DIA), ini: num(r.INI), fim: num(r.FIM) })),
  };
}

/** Linhas, kg e pedidos por mês operacional, de `inicio` (yyyy-mm-01) ao fim de `ate`. */
export async function lerMesesSeparacaoHarpia(inicio: string, ate: string): Promise<MesProducao[]> {
  const { fim } = inicioFimDoMes(ate);
  const rows = await queryWinthor<Record<string, unknown>>(SQL_MESES, { ini: inicio, fim });
  return rows
    .map((r) => ({ mes: String(r.MES), linhas: num(r.LINHAS), kg: num(r.KG), pedidos: num(r.PEDIDOS), dias: num(r.DIAS) }))
    .sort((a, b) => a.mes.localeCompare(b.mes));
}

/** Totais de [ini, fim] (soma dos meses operacionais do intervalo). */
export async function lerTotaisSeparacaoHarpia(ini: string, fim: string): Promise<Omit<MesProducao, "mes">> {
  const rows = await queryWinthor<Record<string, unknown>>(SQL_MESES, { ini, fim });
  return rows.reduce<Omit<MesProducao, "mes">>(
    (t, r) => ({ linhas: t.linhas + num(r.LINHAS), kg: t.kg + num(r.KG), pedidos: t.pedidos + num(r.PEDIDOS), dias: t.dias + num(r.DIAS) }),
    { linhas: 0, kg: 0, pedidos: 0, dias: 0 },
  );
}

async function nomesUsuarios(ids: number[]): Promise<Map<number, string>> {
  const m = new Map<number, string>();
  if (!ids.length) return m;
  const rows = await queryWinthor<Record<string, unknown>>(SQL_NOMES(ids.length), Object.fromEntries(ids.map((u, i) => [`u${i}`, u])));
  for (const r of rows) if (r.NOME != null) m.set(num(r.USU), String(r.NOME));
  return m;
}

async function descricoesProdutos(codigos: number[]): Promise<Map<number, string>> {
  const m = new Map<number, string>();
  if (!codigos.length) return m;
  try {
    const rows = await queryWinthor<{ CODPROD: number; DESCRICAO: string }>(
      `SELECT CODPROD, DESCRICAO FROM PCPRODUT WHERE CODPROD IN (${codigos.map((_, i) => `:c${i}`).join(",")})`,
      Object.fromEntries(codigos.map((c, i) => [`c${i}`, c])),
    );
    for (const r of rows) m.set(num(r.CODPROD), String(r.DESCRICAO));
  } catch {
    // sem descrição; segue com o código
  }
  return m;
}
