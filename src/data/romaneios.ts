import { cache } from "react";
import { queryWinthor } from "@/lib/oracle/client";
import { filialIn } from "./filiais";
import { montarCargas, type CargaRomaneio, type LinhaRomaneio } from "@/domain/romaneios";

const num = (v: unknown): number => Number(v) || 0;
const str = (v: unknown): string | null => (v == null || String(v).trim() === "" ? null : String(v).trim());

function toISO(v: unknown): string | null {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Teto de linhas cliente×carga: um motorista num mês dá algumas centenas.
const TETO = 5000;

/** Busca por motorista (código ou parte do nome) no período, ou por nº da carga (qualquer data). */
export type FiltroRomaneio =
  | { tipo: "motorista"; motorista: string; ini: string; fim: string }
  | { tipo: "carga"; numcar: number };

/**
 * Romaneio: clientes de cada carga com valor, peso e volumes, das notas não
 * canceladas das filiais 1 e 11 ligadas ao carregamento (PCNFSAID.NUMCAR).
 *
 * - Período: data de saída da carga (PCCARREG.DTSAIDA), inclusive nas pontas.
 * - Cidade: cadastro do cliente (PCCLIENT.CODCIDADE → PCCIDADE.NOMECIDADE).
 * - Volumes: caixas fechadas de cada nota, CEIL(Σ QT / QTUNITCX) — o mesmo
 *   número do canhoto do DANFE —, somadas por cliente.
 */
function sqlRomaneio(f: FiltroRomaneio): string {
  const porMotorista = f.tipo === "motorista";
  const codigo = porMotorista && /^\d+$/.test(f.motorista.trim());
  const filtro = !porMotorista
    ? "n.NUMCAR = :numcar"
    : [
        "car.DTSAIDA >= TO_DATE(:ini,'YYYY-MM-DD') AND car.DTSAIDA < TO_DATE(:fim,'YYYY-MM-DD') + 1",
        codigo ? "car.CODMOTORISTA = :mot" : "UPPER(emp.NOME) LIKE :mot",
      ].join(" AND ");
  return `
WITH nf AS (
  SELECT n.NUMCAR, n.NUMTRANSVENDA, n.CODCLI, n.TOTPESO, n.VLTOTAL
    FROM PCNFSAID n
    JOIN PCCARREG car ON car.NUMCAR = n.NUMCAR
    LEFT JOIN PCEMPR emp ON emp.MATRICULA = car.CODMOTORISTA
   WHERE ${filialIn("n.CODFILIAL")} AND n.DTCANCEL IS NULL AND n.NUMCAR > 0
     AND ${filtro}
),
vol AS (
  SELECT m.NUMTRANSVENDA, CEIL(SUM(m.QT / NULLIF(p.QTUNITCX, 0))) CX
    FROM PCMOV m JOIN PCPRODUT p ON p.CODPROD = m.CODPROD
   WHERE m.NUMTRANSVENDA IN (SELECT NUMTRANSVENDA FROM nf)
   GROUP BY m.NUMTRANSVENDA
)
SELECT * FROM (
  SELECT nf.NUMCAR, car.DTSAIDA, car.CODMOTORISTA, emp.NOME MOTORISTA, vei.PLACA, car.DESTINO,
         NVL(ci.NOMECIDADE, 'Sem cidade') CIDADE, ci.UF,
         nf.CODCLI, cli.CLIENTE,
         COUNT(*) NOTAS, SUM(NVL(nf.VLTOTAL, 0)) VALOR, SUM(NVL(nf.TOTPESO, 0)) PESO, SUM(NVL(vol.CX, 0)) VOLUMES
    FROM nf
    JOIN PCCARREG car ON car.NUMCAR = nf.NUMCAR
    LEFT JOIN vol ON vol.NUMTRANSVENDA = nf.NUMTRANSVENDA
    LEFT JOIN PCEMPR emp ON emp.MATRICULA = car.CODMOTORISTA
    LEFT JOIN PCVEICUL vei ON vei.CODVEICULO = car.CODVEICULO
    LEFT JOIN PCCLIENT cli ON cli.CODCLI = nf.CODCLI
    LEFT JOIN PCCIDADE ci ON ci.CODCIDADE = cli.CODCIDADE
   GROUP BY nf.NUMCAR, car.DTSAIDA, car.CODMOTORISTA, emp.NOME, vei.PLACA, car.DESTINO, ci.NOMECIDADE, ci.UF, nf.CODCLI, cli.CLIENTE
   ORDER BY car.DTSAIDA DESC, nf.NUMCAR DESC
) WHERE ROWNUM <= ${TETO + 1}`;
}

interface Linha {
  NUMCAR: number; DTSAIDA: unknown; CODMOTORISTA: number | null; MOTORISTA: string | null; PLACA: string | null; DESTINO: string | null;
  CIDADE: string; UF: string | null; CODCLI: number; CLIENTE: string | null;
  NOTAS: number; VALOR: number; PESO: number; VOLUMES: number;
}

export type ResultadoRomaneio = { cargas: CargaRomaneio[]; cortado: boolean } | { erro: string };

export const getRomaneios = cache(async (f: FiltroRomaneio): Promise<ResultadoRomaneio> => {
  const binds: Record<string, string | number> =
    f.tipo === "carga"
      ? { numcar: f.numcar }
      : {
          ini: f.ini,
          fim: f.fim,
          mot: /^\d+$/.test(f.motorista.trim()) ? Number(f.motorista.trim()) : `%${f.motorista.trim().toUpperCase()}%`,
        };
  try {
    const rows = await queryWinthor<Linha>(sqlRomaneio(f), binds);
    const cortado = rows.length > TETO;
    const linhas: LinhaRomaneio[] = rows.slice(0, TETO).map((r) => ({
      numcar: num(r.NUMCAR),
      dtSaida: toISO(r.DTSAIDA),
      codMotorista: r.CODMOTORISTA == null ? null : num(r.CODMOTORISTA),
      motorista: str(r.MOTORISTA),
      placa: str(r.PLACA),
      destino: str(r.DESTINO),
      cidade: str(r.CIDADE) ?? "Sem cidade",
      uf: str(r.UF),
      codcli: num(r.CODCLI),
      cliente: str(r.CLIENTE) ?? `Cliente ${num(r.CODCLI)}`,
      notas: num(r.NOTAS),
      valor: num(r.VALOR),
      peso: num(r.PESO),
      volumes: num(r.VOLUMES),
    }));
    // Cortado no teto: a última carga pode ter vindo pela metade — melhor tirá-la.
    const cargas = montarCargas(linhas);
    return { cargas: cortado ? cargas.slice(0, -1) : cargas, cortado };
  } catch (e) {
    console.error("[romaneios] Winthor indisponível:", e);
    return { erro: e instanceof Error ? e.message : String(e) };
  }
});
