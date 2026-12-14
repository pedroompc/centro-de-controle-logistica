// Romaneio de carga: os clientes de cada carregamento (PCCARREG), agrupados por
// cidade, com valor, peso e volumes. Base das notas faturadas da carga
// (PCNFSAID), não dos pedidos — é o que de fato subiu no caminhão.

/** Uma linha vinda do banco: um cliente numa carga (notas já somadas). */
export interface LinhaRomaneio {
  numcar: number;
  dtSaida: string | null; // ISO yyyy-mm-dd
  codMotorista: number | null;
  motorista: string | null;
  placa: string | null;
  destino: string | null;
  cidade: string;
  uf: string | null;
  codcli: number;
  cliente: string;
  notas: number;
  valor: number;
  peso: number;
  volumes: number;
}

export interface Totais {
  clientes: number;
  notas: number;
  valor: number;
  peso: number;
  volumes: number;
}

export interface ClienteRomaneio {
  codcli: number;
  cliente: string;
  notas: number;
  valor: number;
  peso: number;
  volumes: number;
}

export interface CidadeRomaneio {
  cidade: string;
  uf: string | null;
  clientes: ClienteRomaneio[];
  total: Totais;
}

export interface CargaRomaneio {
  numcar: number;
  dtSaida: string | null;
  codMotorista: number | null;
  motorista: string | null;
  placa: string | null;
  destino: string | null;
  cidades: CidadeRomaneio[];
  total: Totais;
}

const ZERO: Totais = { clientes: 0, notas: 0, valor: 0, peso: 0, volumes: 0 };

// Soma sem acumular lixo de ponto flutuante (R$ com 2 casas, kg com 4 como no PCNFSAID.TOTPESO).
const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

function somar(a: Totais, b: Totais): Totais {
  return {
    clientes: a.clientes + b.clientes,
    notas: a.notas + b.notas,
    valor: r2(a.valor + b.valor),
    peso: r4(a.peso + b.peso),
    volumes: a.volumes + b.volumes,
  };
}

const deCliente = (c: ClienteRomaneio): Totais => ({ clientes: 1, notas: c.notas, valor: c.valor, peso: c.peso, volumes: c.volumes });

const comparar = (a: string, b: string) => a.localeCompare(b, "pt-BR");

/**
 * Monta as cargas a partir das linhas cliente×carga. Cargas da saída mais
 * recente para a mais antiga; dentro da carga, cidades e clientes em ordem
 * alfabética. Um mesmo cliente repetido na carga (linhas duplicadas) é somado.
 */
export function montarCargas(linhas: LinhaRomaneio[]): CargaRomaneio[] {
  const cargas = new Map<number, { base: LinhaRomaneio; cidades: Map<string, { uf: string | null; clientes: Map<number, ClienteRomaneio> }> }>();
  for (const l of linhas) {
    let carga = cargas.get(l.numcar);
    if (!carga) cargas.set(l.numcar, (carga = { base: l, cidades: new Map() }));
    let cidade = carga.cidades.get(l.cidade);
    if (!cidade) carga.cidades.set(l.cidade, (cidade = { uf: l.uf, clientes: new Map() }));
    const atual = cidade.clientes.get(l.codcli);
    cidade.clientes.set(
      l.codcli,
      atual
        ? { ...atual, notas: atual.notas + l.notas, valor: r2(atual.valor + l.valor), peso: r4(atual.peso + l.peso), volumes: atual.volumes + l.volumes }
        : { codcli: l.codcli, cliente: l.cliente, notas: l.notas, valor: l.valor, peso: l.peso, volumes: l.volumes },
    );
  }

  return [...cargas.values()]
    .map(({ base, cidades }) => {
      const listaCidades: CidadeRomaneio[] = [...cidades.entries()]
        .map(([nome, c]) => {
          const clientes = [...c.clientes.values()].sort((a, b) => comparar(a.cliente, b.cliente));
          return { cidade: nome, uf: c.uf, clientes, total: clientes.map(deCliente).reduce(somar, ZERO) };
        })
        .sort((a, b) => comparar(a.cidade, b.cidade));
      return {
        numcar: base.numcar,
        dtSaida: base.dtSaida,
        codMotorista: base.codMotorista,
        motorista: base.motorista,
        placa: base.placa,
        destino: base.destino,
        cidades: listaCidades,
        total: listaCidades.map((c) => c.total).reduce(somar, ZERO),
      };
    })
    .sort((a, b) => (b.dtSaida ?? "").localeCompare(a.dtSaida ?? "") || b.numcar - a.numcar);
}

/** Soma os totais das cargas escolhidas (um cliente em duas cargas conta duas vezes: são duas entregas). */
export function somarCargas(cargas: CargaRomaneio[]): Totais {
  return cargas.map((c) => c.total).reduce(somar, ZERO);
}
