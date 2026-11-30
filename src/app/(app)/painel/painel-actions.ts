"use server";

import { precosPraticados, type PrecosPraticados } from "@/domain/receitas-metrics";
import { fracaoCustoDoMes } from "@/domain/custo-periodo";
import { assertAdmin, isAdmin } from "@/data/auth";
import { lerViagensMes, lerViagensPeriodo } from "@/data/winthor-entregas";
import { lerHodometroPeriodo } from "@/data/frota-km";
import { lerCadastroFrota } from "@/data/frota-custos";
import { mapaKmDia, resumoKm, type ResumoKm } from "@/domain/frota";
import { custoFrota } from "@/domain/frota-custo";
import { totaisEntregas } from "@/domain/motoristas";
import { getNucleoDevolucao, getResumoCoorteFaturamento, getDevolucaoPorBairro } from "@/data/devolucoes";
import type { BairroDevolucao } from "@/domain/devolucoes-mapa";
import { getResumoFaturamentoDashboard, getResumoFaturamentoPeriodo } from "@/data/faturamento-mensal";
import { getPedidosPendentes } from "@/data/pedidos-a-faturar";
import { lerEntregaRetira } from "@/data/telemetria";
import { abonadoDoPeriodo, listarReceitasDoMes, listarReceitasDoPeriodo, receitaTotalDoPeriodo, serieReceitasMensais } from "@/data/receitas";
import { listarTotaisDiariosDoMes, listarTotaisDiariosDoPeriodo } from "@/data/receitas-diario";
import { listarCarrosDia } from "@/data/carros-dia";
import { totalDiversasDoMes, serieDiversasPorMaterialMensal } from "@/data/receitas-diversas";
import { serieDescarregoMensal } from "@/data/descarregamento-mensal";
import { agregarPorMes, diariosDosLancamentos, type PontoDescarregoMensal } from "@/domain/descarregamento-tendencia";
import type { DescarregamentoTipo, Equipamento, Funcionario, Turno } from "@/domain/types";
import { taxaDevolucao, taxaDevolucaoNotas } from "@/domain/faturamento";
import { inicioFimDoMes, limitarAoHistorico, primeiroDiaDoMes, mesProximo, somarDias, periodoAnterior, periodoDoMes, INICIO_HISTORICO } from "@/domain/periodo";
import { listarFuncionarios } from "@/data/funcionarios";
import { listarSetores } from "@/data/setores";
import { listarFotosEquipeCargo, registrarFotoEquipeCargo } from "@/data/efetivo-mensal-cargo";
import { vendaLiquidaDasFotos } from "@/data/faturamento-mensal";
import { listarEquipamentos } from "@/data/equipamentos";
import { fatosDoMes, type FatoDescarrego } from "@/domain/bi-recebimento";
import {
  linhasEquipePorCargo,
  equipeDasLinhas,
  equipeDoMes,
  fracaoDoMes,
  calcularIndicadores,
  empilhadorDoCadastro,
  comEmpilhador,
  custoDosEquipamentos,
  ehSetorRecebimento,
  ehCargoEmpilhador,
  grupoDoCargo,
  CUSTO_EMPILHADEIRA_MENSAL,
  EQUIPE_VAZIA,
  type IndicadoresRecebimento,
} from "@/domain/recebimento";
import { classificarRegiao, ORDEM_REGIAO, type RegiaoPE } from "@/domain/pe-regioes";
import type { DevolucaoPorSetor, DevolucaoPorMotivo } from "@/domain/devolucoes";
import type { PedidoPendente } from "@/domain/pedidos-a-faturar/tipos";
import { lerTemposFaturamento } from "@/data/tempo-faturamento";
import { resumirTempos, type ResumoTempos } from "@/domain/tempo-faturamento";
import { lerCortes } from "@/data/cortes";
import { cortesParaTV, type CortesTV } from "@/domain/cortes";

/** Período no servidor a partir do mês (ISO) — nunca confia em datas do cliente. */
function periodo(mes: string) {
  return inicioFimDoMes(limitarAoHistorico(mes || primeiroDiaDoMes()));
}
function mesNorm(mes: string) {
  return limitarAoHistorico(mes || primeiroDiaDoMes());
}

/**
 * Mês anterior COMPARÁVEL — base de toda variação "vs mês anterior" do Painel:
 * mês na tela em andamento = mês anterior do dia 1 até o mesmo dia de hoje;
 * mês fechado = mês anterior inteiro.
 */
function anteriorEquivalente(mes: string): { inicio: string; fim: string } {
  const p = periodoAnterior(periodoDoMes(mesNorm(mes)));
  return { inicio: p.de, fim: p.ate };
}

// --- Devolução (placar + motivos) --------------------------------------------

export interface ResumoDevolucao {
  disponivel: boolean;
  total: number; // devolvido das notas faturadas no mês (base "Dia faturado")
  vendaFaturada: number;
  vendaLiquida: number; // faturamento LÍQUIDO
  pesoFaturado: number; // kg líquido (venda − devolução)
  pesoDevolucao: number; // kg devolvido das notas faturadas no mês
  valorDevolucaoAvulsa: number;
  devolvidasAvulsas: number;
  taxaValor: number;
  taxaNotas: number;
  taxaLogistica: number; // só motivos do setor Logística ÷ venda faturada
  devolvidas: number;
  emitidas: number;
  positivados: number; // clientes positivados no mês
  atendimentos: number; // PDVs atendidos da 111 (entrega + retira)
  // Entregas realizadas = cliente × dia que saiu de caminhão com motorista, a
  // mesma regra do card do Dashboard e da Telemetria; retira/balcão à parte.
  // null = leitura do Winthor falhou (o card volta aos PDVs atendidos).
  entregas: number | null;
  retira: number | null;
  porSetor: DevolucaoPorSetor[];
  porMotivo: DevolucaoPorMotivo[];
}

const DEV_VAZIO: ResumoDevolucao = {
  disponivel: false,
  total: 0,
  vendaFaturada: 0,
  vendaLiquida: 0,
  pesoFaturado: 0,
  pesoDevolucao: 0,
  valorDevolucaoAvulsa: 0,
  devolvidasAvulsas: 0,
  taxaValor: 0,
  taxaNotas: 0,
  taxaLogistica: 0,
  devolvidas: 0,
  emitidas: 0,
  positivados: 0,
  atendimentos: 0,
  entregas: null,
  retira: null,
  porSetor: [],
  porMotivo: [],
};

/**
 * Placar de devolução do painel, pela base "Dia faturado": das notas faturadas no
 * mês, o que voltou até hoje (mesma conta da página de Devoluções com
 * ?base=faturamento). Venda, peso e emitidas são do mês (denominadores); valor,
 * peso devolvido, notas devolvidas e a quebra por setor/motivo vêm da coorte.
 * O mês corrente ainda sobe conforme as devoluções das notas dele entram.
 */
export async function carregarResumoDevolucao(mes: string): Promise<ResumoDevolucao> {
  const { inicio, fim } = periodo(mes);
  return resumoDevolucaoDe(inicio, fim, getResumoFaturamentoDashboard(mesNorm(mes)));
}

/** Placar do mês anterior comparável (mês aberto = até o mesmo dia) — base do ▲▼ do cabeçalho. */
export async function carregarResumoDevolucaoAnterior(mes: string): Promise<ResumoDevolucao> {
  const { inicio, fim } = anteriorEquivalente(mes);
  return resumoDevolucaoDe(inicio, fim, getResumoFaturamentoPeriodo(inicio, fim));
}

async function resumoDevolucaoDe(
  inicio: string,
  fim: string,
  faturamento: Promise<Awaited<ReturnType<typeof getResumoFaturamentoDashboard>>>,
): Promise<ResumoDevolucao> {
  const [nucleo, coorte, fat, er] = await Promise.all([
    getNucleoDevolucao(inicio, fim, undefined, undefined, undefined, "faturamento"),
    getResumoCoorteFaturamento(inicio, fim),
    faturamento,
    lerEntregaRetira(inicio, fim).catch(() => null),
  ]);
  if (!nucleo && !fat) return DEV_VAZIO;
  const total = nucleo?.total ?? coorte?.valor ?? 0;
  const devolvidas = coorte?.notas ?? 0;
  const venda = fat?.vendaFaturada ?? 0;
  const emitidas = fat?.emitidas ?? 0;
  // Mesma base da taxa geral (venda faturada), só com os motivos logísticos.
  const valorLogistica = nucleo?.porSetor.find((s) => s.setor === "Logística")?.valor ?? 0;
  return {
    disponivel: true,
    total,
    vendaFaturada: venda,
    vendaLiquida: fat?.vendaLiquida ?? 0,
    pesoFaturado: fat?.pesoFaturado ?? 0,
    pesoDevolucao: nucleo?.peso ?? 0,
    // A avulsa não tem venda de origem (não tem dia faturado): segue pela data da devolução.
    valorDevolucaoAvulsa: fat?.valorDevolucaoAvulsa ?? 0,
    devolvidasAvulsas: fat?.devolvidasAvulsas ?? 0,
    taxaValor: taxaDevolucao({ valorDevolucao: total, vendaFaturada: venda }),
    taxaNotas: taxaDevolucaoNotas({ devolvidas, emitidas }),
    taxaLogistica: venda > 0 ? valorLogistica / venda : 0,
    devolvidas,
    emitidas,
    positivados: fat?.positivados ?? 0,
    atendimentos: fat?.atendimentos ?? 0,
    entregas: er?.entregas ?? null,
    retira: er?.retira ?? null,
    porSetor: nucleo?.porSetor ?? [],
    porMotivo: nucleo?.porMotivo ?? [],
  };
}

/** Devolução por bairro na RMR (cidade + bairro), pelo dia faturado, já ordenada por R$ devolvido. */
export async function carregarDevBairrosRMR(mes: string): Promise<BairroDevolucao[]> {
  const { inicio, fim } = periodo(mes);
  return (await getDevolucaoPorBairro(inicio, fim, "faturamento")).slice(0, 20);
}

// --- A faturar (pedidos parados) ---------------------------------------------

export interface GrupoAFaturar {
  chave: string;
  nome: string;
  clientes: number; // clientes distintos com pedido parado
  peso: number; // kg
  valor: number;
}

export interface ResumoAFaturar {
  disponivel: boolean; // false = Winthor fora da rede
  totalPedidos: number; // pedidos a faturar (carteira)
  totalClientes: number; // clientes distintos na carteira
  valorTotal: number; // R$ da carteira
  pesoTotal: number; // kg da carteira
  topCidades: GrupoAFaturar[];
  porRegiao: GrupoAFaturar[]; // RMR / Agreste / Sertão / Zona da Mata / Outras
}

/** Resumo do que ainda falta faturar — a "carteira" (liberados/montados sem NF). */
export async function carregarAFaturar(): Promise<ResumoAFaturar> {
  const pedidos = await getPedidosPendentes();
  if (pedidos === null) {
    return { disponivel: false, totalPedidos: 0, totalClientes: 0, valorTotal: 0, pesoTotal: 0, topCidades: [], porRegiao: [] };
  }

  const agrupar = (
    chave: (p: PedidoPendente) => { id: string; nome: string },
    ordenar: (itens: GrupoAFaturar[]) => GrupoAFaturar[],
  ) => {
    const mapa = new Map<string, GrupoAFaturar>();
    const clientes = new Map<string, Set<number>>();
    for (const p of pedidos) {
      const { id, nome } = chave(p);
      const atual = mapa.get(id) ?? { chave: id, nome, clientes: 0, peso: 0, valor: 0 };
      const vistos = clientes.get(id) ?? new Set<number>();
      vistos.add(p.codigoCliente);
      clientes.set(id, vistos);
      atual.clientes = vistos.size;
      atual.peso += p.pesoPedido;
      atual.valor += p.valorPedido;
      mapa.set(id, atual);
    }
    return ordenar([...mapa.values()]);
  };

  const topCidades = agrupar(
    (p) => ({
      id: p.cidadeCliente ?? "—",
      nome: p.cidadeCliente ? `${p.cidadeCliente}${p.ufCliente ? `/${p.ufCliente}` : ""}` : "Sem cidade",
    }),
    (itens) => itens.sort((a, b) => b.clientes - a.clientes || b.peso - a.peso).slice(0, 8),
  );

  const porRegiao = agrupar(
    (p) => {
      const r = classificarRegiao(p.cidadeCliente, p.ufCliente);
      return { id: r, nome: r };
    },
    (itens) => itens.sort((a, b) => ORDEM_REGIAO.indexOf(a.chave as RegiaoPE) - ORDEM_REGIAO.indexOf(b.chave as RegiaoPE)),
  );

  return {
    disponivel: true,
    totalPedidos: pedidos.length,
    totalClientes: new Set(pedidos.map((p) => p.codigoCliente)).size,
    valorTotal: pedidos.reduce((t, p) => t + p.valorPedido, 0),
    pesoTotal: pedidos.reduce((t, p) => t + p.pesoPedido, 0),
    topCidades,
    porRegiao,
  };
}

// --- Tempo até faturar --------------------------------------------------------

export interface ResumoTempoFaturar extends ResumoTempos {
  /** Média de horas que o pedido bloqueado espera até ser liberado à mão. */
  liberacaoManualH: number | null;
  /** Mediana do mês anterior, para o ▲/▼ do card. */
  medianaAnteriorH: number | null;
}

/** Pedido liberado → nota emitida, no mês (calendário de rotas incluído), por região. */
export async function carregarTempoFaturar(mes: string): Promise<ResumoTempoFaturar> {
  const m = mesNorm(mes);
  const { inicio, fim } = inicioFimDoMes(m);
  const ant = anteriorEquivalente(m);
  const [atual, anterior] = await Promise.all([
    lerTemposFaturamento(inicio, fim),
    lerTemposFaturamento(ant.inicio, ant.fim).catch(() => null),
  ]);
  return {
    ...resumirTempos(atual.linhas),
    liberacaoManualH: atual.liberacaoManualH,
    medianaAnteriorH: anterior ? resumirTempos(anterior.linhas).medianaH : null,
  };
}

// --- Receitas -----------------------------------------------------------------

export interface ResumoReceitas {
  totalMes: number;
  descarregamento: number; // origem: lançamentos por fornecedor
  diarios: number; // origem: totais diários de descarregamento
  diversas: number; // origem: reciclagem etc.
  serie: { mes: string; valor: number }[]; // últimos meses (soma das 3 origens)
  totalAnterior: number | null; // mês anterior comparável (aberto = até o mesmo dia), com o abonado
  recebido: number; // só o que entrou de fato (sem o abonado)
  abonado: number; // isentas (FOB) ao preço praticado
}

/** Receitas do mês por origem + série mensal (mesmas fontes da página Receitas). */
export async function carregarReceitas(mes: string): Promise<ResumoReceitas> {
  await assertAdmin(); // R$ — fora da conta de leitura (TV)
  const m = mesNorm(mes);
  const ant = anteriorEquivalente(m);
  const { inicio, fim } = inicioFimDoMes(m);
  const [descLista, diariosLista, diversas, serie, totalAnterior, abonado] = await Promise.all([
    listarReceitasDoMes(m),
    listarTotaisDiariosDoMes(m),
    totalDiversasDoMes(m),
    serieReceitasMensais(6),
    receitaTotalDoPeriodo(ant.inicio, ant.fim).catch(() => null),
    abonadoDoPeriodo(inicio, fim).catch(() => 0),
  ]);
  const descarregamento = descLista.reduce((t, r) => t + r.receita, 0);
  const diarios = diariosLista.reduce((t, r) => t + r.receita, 0);
  return {
    totalMes: descarregamento + diarios + diversas + abonado,
    recebido: descarregamento + diarios + diversas,
    abonado,
    descarregamento,
    diarios,
    diversas,
    serie,
    totalAnterior,
  };
}

// --- Receitas · drivers por mês (o "porquê" do mês) --------------------------

export interface MesReceitaDetalhe {
  mes: string; // "yyyy-mm-01"
  receita: number; // receita total do mês (3 origens)
  carros: number; // carros descarregados no mês (batido+paletizado+pal-rem)
  caixas: number; // volume, em caixas (unidade separada de carros)
  porTipo: Record<DescarregamentoTipo, number>; // qtd por tipo (inclui volume)
  pesoPorTipo: Record<DescarregamentoTipo, number>; // kg por tipo (só lançamento por fornecedor)
  descargasVolume: number; // descargas de Volume (lançamentos), fora de `carros`
  pesoKg: number; // peso descarregado
  diversas: number; // total de receitas diversas
  materiais: { material: string; kg: number; valor: number }[]; // top materiais de diversas
}

/**
 * Detalhe por mês para explicar POR QUE um mês rendeu mais que o outro: junta a
 * receita total com os drivers do descarrego (carros por tipo + peso) e a quebra
 * de diversas por material. Alinhado aos meses da série de receita.
 */
export async function carregarReceitasDrivers(qtdMeses = 6): Promise<MesReceitaDetalhe[]> {
  await assertAdmin();
  const [receita, desc, diversas] = await Promise.all([
    serieReceitasMensais(qtdMeses),
    serieDescarregoMensal(qtdMeses),
    serieDiversasPorMaterialMensal(),
  ]);
  const descPorMes = new Map(desc.map((d) => [d.mes, d]));
  const divPorMes = new Map<string, { material: string; kg: number; valor: number }[]>();
  const divTotalPorMes = new Map<string, number>();
  for (const d of diversas) {
    const arr = divPorMes.get(d.mes) ?? [];
    arr.push({ material: d.material, kg: d.kg, valor: d.valor });
    divPorMes.set(d.mes, arr);
    divTotalPorMes.set(d.mes, (divTotalPorMes.get(d.mes) ?? 0) + d.valor);
  }
  return receita.map((r) => {
    const d = descPorMes.get(r.mes);
    return {
      mes: r.mes,
      receita: r.valor,
      carros: d?.carros ?? 0,
      caixas: d?.caixas ?? 0,
      porTipo: d?.porTipo ?? { batido: 0, paletizado: 0, pal_rem: 0, volume: 0 },
      pesoPorTipo: d?.pesoPorTipo ?? { batido: 0, paletizado: 0, pal_rem: 0, volume: 0 },
      descargasVolume: d?.descargasVolume ?? 0,
      pesoKg: d?.pesoKg ?? 0,
      diversas: divTotalPorMes.get(r.mes) ?? 0,
      materiais: (divPorMes.get(r.mes) ?? []).sort((a, b) => b.valor - a.valor).slice(0, 3),
    };
  });
}

// --- Descarregamento (por dia / semana / mês) --------------------------------

export interface ResumoDescarregos {
  totalMes: number; // soma de carros descarregados no mês
  receitaMes: number; // receita de descarrego no mês (total do dia + por fornecedor)
  porDia: { data: string; descarregos: number }[]; // dias com lançamento, em ordem
  porSemana: { rotulo: string; descarregos: number }[]; // agrupado por semana do mês
  mes: PontoDescarregoMensal | null; // o mês na tela (carros, caixas, peso)
  anterior: PontoDescarregoMensal | null; // mês anterior comparável (aberto = até o mesmo dia)
}

/** Número da semana do mês (1ª..5ª) a partir do dia. */
function semanaDoMes(iso: string): number {
  const dia = Number(iso.slice(8, 10));
  return Math.floor((dia - 1) / 7) + 1;
}

/** Série mensal de descarrego (carros, tipo, peso) — comparação no slide da TV. */
export async function carregarSerieDescarrego(qtdMeses = 6): Promise<PontoDescarregoMensal[]> {
  return serieDescarregoMensal(qtdMeses);
}

/**
 * Descarregos (carros) por dia/semana/mês, somando total do dia e lançamento por
 * fornecedor — o mesmo dia pode ter os dois e vira uma barra só.
 */
export async function carregarDescarregos(mes: string): Promise<ResumoDescarregos> {
  const m = mesNorm(mes);
  const { inicio, fim } = inicioFimDoMes(m);
  const ant = anteriorEquivalente(m);
  const [totais, lancamentos, carros, totaisAnt, lancAnt, carrosAnt] = await Promise.all([
    listarTotaisDiariosDoMes(m),
    listarReceitasDoMes(m),
    listarCarrosDia(inicio, fim),
    listarTotaisDiariosDoPeriodo(ant.inicio, ant.fim),
    listarReceitasDoPeriodo(ant.inicio, ant.fim),
    listarCarrosDia(ant.inicio, ant.fim),
  ]);
  const linhas = [...totais, ...diariosDosLancamentos(lancamentos, carros)];
  const linhasAnt = [...totaisAnt, ...diariosDosLancamentos(lancAnt, carrosAnt)];

  const dias = new Map<string, number>();
  for (const l of linhas) dias.set(l.data, (dias.get(l.data) ?? 0) + l.descarregos);
  const porDia = [...dias.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([data, descarregos]) => ({ data, descarregos }));

  const semanas = new Map<number, number>();
  for (const l of linhas) {
    const s = semanaDoMes(l.data);
    semanas.set(s, (semanas.get(s) ?? 0) + l.descarregos);
  }
  const porSemana = [...semanas.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([s, descarregos]) => ({ rotulo: `${s}ª sem`, descarregos }));

  return {
    totalMes: linhas.reduce((t, l) => t + l.descarregos, 0),
    receitaMes: linhas.reduce((t, l) => t + l.receita, 0),
    porDia,
    porSemana,
    mes: agregarPorMes(linhas)[0] ?? null,
    anterior: agregarPorMes(linhasAnt)[0] ?? null,
  };
}

// --- Recebimento (equipe × descarrego) ---------------------------------------

/**
 * Indicadores do recebimento mês a mês, de julho/2026 até o mês corrente: kg por
 * ajudante, carros/kg por conferente, custo da equipe sobre o faturamento
 * líquido e sobre a receita de descarrego, dias de descarrego.
 *
 * Equipe de cada mês: a foto por cargo (efetivo_mensal_cargo) quando existe; no
 * mês corrente, o cadastro vivo (e grava a foto). Mês passado sem foto usa a
 * equipe de hoje inteira — `equipeEstimada` (ver equipeDoMes).
 *
 * Faturamento líquido vem só das fotos (sem Oracle); o do mês na tela a view
 * troca pelo valor ao vivo que o placar já buscou.
 */
/** Equipamentos do setor Recebimento; `null` = tabela ainda não migrada (usa o padrão). */
async function listarEquipamentosDoRecebimento() {
  const todos = await listarEquipamentos().catch(() => null);
  return todos === null ? null : todos.filter((e) => ehSetorRecebimento(e.setor));
}

export async function carregarRecebimento(): Promise<IndicadoresRecebimento[]> {
  const atual = primeiroDiaDoMes();
  const meses: string[] = [];
  for (let x = INICIO_HISTORICO; x <= atual; x = mesProximo(x)) meses.push(x);

  const [funcionarios, setores, fotosCargo, descarrego, vendas, equipamentos] = await Promise.all([
    listarFuncionarios().catch(() => []),
    listarSetores().catch(() => []),
    listarFotosEquipeCargo(),
    serieDescarregoMensal(24),
    vendaLiquidaDasFotos(meses.filter((x) => x < atual)),
    listarEquipamentosDoRecebimento(),
  ]);

  const vivo = linhasEquipePorCargo(funcionarios, setores);
  const equipeHoje = vivo.setor ? equipeDasLinhas(vivo.setor, vivo.linhas) : EQUIPE_VAZIA;
  if (vivo.setor) await registrarFotoEquipeCargo(vivo.setor, vivo.linhas);

  // 1 empilhador + 1 empilhadeira entram em todo mês (a foto por cargo não os
  // guarda — o operador costuma estar em outro setor; usa o cadastro de hoje).
  const empilhador = empilhadorDoCadastro(funcionarios, setores);
  const custoEquip = custoDosEquipamentos(equipamentos);
  const cargoPorMes = new Map(fotosCargo.map((f) => [f.mes, f]));
  const descPorMes = new Map(descarrego.map((d) => [d.mes, d]));

  return meses.map((x) => {
    const { equipe, estimada: equipeEstimada } = equipeDoMes(x, atual, cargoPorMes.get(x), equipeHoje);
    const d = descPorMes.get(x);
    return calcularIndicadores({
      mes: x,
      equipe: comEmpilhador(equipe, empilhador, custoEquip),
      equipeEstimada,
      diasDescarrego: d?.dias ?? 0,
      carros: d?.carros ?? 0,
      pesoKg: d?.pesoKg ?? 0,
      receitaDescarrego: d?.receita ?? 0,
      faturamentoLiquido: vendas.get(x) ?? null,
      fracaoMes: fracaoDoMes(x),
      fracaoCusto: fracaoCustoDoMes(x),
    });
  });
}

// --- BI do recebimento: detalhes ao clicar nos quadros -----------------------

export interface PessoaRecebimento {
  id: string;
  nome: string;
  cargo: string;
  papel: "ajudante" | "conferente" | "empilhador" | "outros";
  custo: number;
  outroSetor: boolean; // empilhador cadastrado fora do setor Recebimento
  turno: Turno;
  // Composição da folha (null = rubrica não cadastrada para a pessoa).
  rubricas: Pick<Funcionario, "salarioBase" | "passagem" | "alimentacao" | "planoSaude" | "ajudaCusto" | "premiacao" | "adicionalNoturno">;
}

export interface DetalheCusto {
  pessoas: PessoaRecebimento[]; // cadastro ATUAL (não há histórico por pessoa)
  equipamentos: Equipamento[];
  equipamentosPadrao: boolean; // true = tabela 0023 ausente, usando a empilhadeira padrão
}

/** Quem compõe o custo do recebimento hoje: pessoas (com salário) e equipamentos. */
export async function carregarDetalheCusto(): Promise<DetalheCusto> {
  const [funcionarios, setores, equipamentos] = await Promise.all([
    listarFuncionarios(),
    listarSetores(),
    listarEquipamentosDoRecebimento(),
  ]);
  const idsRec = new Set(setores.filter((s) => ehSetorRecebimento(s.nome)).map((s) => s.id));
  const ativos = funcionarios.filter((f) => f.status === "ativo");
  const doSetor = ativos.filter((f) => idsRec.has(f.setorId));
  const opsFora = ativos.filter((f) => !idsRec.has(f.setorId) && ehCargoEmpilhador(f.cargo));
  const rubricas = (f: Funcionario) => ({
    salarioBase: f.salarioBase,
    passagem: f.passagem,
    alimentacao: f.alimentacao,
    planoSaude: f.planoSaude,
    ajudaCusto: f.ajudaCusto,
    premiacao: f.premiacao,
    adicionalNoturno: f.adicionalNoturno,
  });
  const pessoas: PessoaRecebimento[] = [
    ...doSetor.map((f) => ({
      rubricas: rubricas(f),
      id: f.id,
      nome: f.nome,
      cargo: f.cargo,
      papel: ehCargoEmpilhador(f.cargo) ? ("empilhador" as const) : grupoDoCargo(f.cargo),
      custo: f.custoMensal,
      outroSetor: false,
      turno: f.turno,
    })),
    // Operador de fora do setor só entra se não houver um no setor (mesma regra do custo).
    ...(doSetor.some((f) => ehCargoEmpilhador(f.cargo))
      ? []
      : opsFora.map((f) => ({ id: f.id, nome: f.nome, cargo: f.cargo, papel: "empilhador" as const, custo: f.custoMensal, outroSetor: true, turno: f.turno, rubricas: rubricas(f) }))),
  ];
  return {
    pessoas,
    equipamentos: equipamentos ?? [{ id: "padrao", nome: "Empilhadeira", setor: "Recebimento", quantidade: 1, custoUnitario: CUSTO_EMPILHADEIRA_MENSAL }],
    equipamentosPadrao: equipamentos === null,
  };
}

/**
 * Fatos do descarrego do mês (dia × fornecedor × tipo) para o filtro cruzado
 * do BI. Somados sem filtro, batem com o agregado oficial do mês.
 */
export async function carregarFatosDescarrego(mes: string): Promise<FatoDescarrego[]> {
  const m = mesNorm(mes);
  const { inicio, fim } = inicioFimDoMes(m);
  const [lancs, totais, carros, precos] = await Promise.all([listarReceitasDoMes(m), listarTotaisDiariosDoMes(m), listarCarrosDia(inicio, fim), precosDeReferencia(fim)]);
  return fatosDoMes(lancs, totais, carros, precos);
}

/** Fatos do descarrego de [de, ate] (BI do Recebimento por período). */
export async function carregarFatosDescarregoPeriodo(de: string, ate: string): Promise<FatoDescarrego[]> {
  const [lancs, totais, carros, precos] = await Promise.all([listarReceitasDoPeriodo(de, ate), listarTotaisDiariosDoPeriodo(de, ate), listarCarrosDia(de, ate), precosDeReferencia(ate)]);
  return fatosDoMes(lancs, totais, carros, precos);
}

/** Preço praticado (base do "abonado" FOB): notas cobradas dos 90 dias até `ate`. Mesma regra da tela de Receitas. */
async function precosDeReferencia(ate: string): Promise<PrecosPraticados | null> {
  return listarReceitasDoPeriodo(somarDias(ate, -90), ate).then(precosPraticados).catch(() => null);
}

// --- Frota (telemetria Fulltrack) ---------------------------------------------

export interface ResumoFrotaTV {
  km: number;
  rastreados: number;
  veiculos: number;
  kmPorVeiculoDia: number | null;
  porDia: { data: string; km: number }[];
  top: { placa: string; descricao: string | null; km: number; diasRodados: number }[];
  anterior: { km: number; kmPorVeiculoDia: number | null } | null;
  /** Custo ESTIMADO (Custos › Frota) — só admin; null para a conta de leitura da TV. */
  custo: { total: number; diesel: number; porKm: number | null; porEntrega: number | null } | null;
}

const fimDoMes = (m: string) => inicioFimDoMes(m).fim;

async function kmDoMes(m: string): Promise<{ r: ResumoKm; entregas: number } | null> {
  const [vs, hod] = await Promise.all([lerViagensMes(m), lerHodometroPeriodo(m, fimDoMes(m))]);
  if (!hod) return null;
  return { r: resumoKm(vs, mapaKmDia(hod), null), entregas: totaisEntregas(vs).entregas };
}

/** KM de um intervalo qualquer (mês anterior comparável). */
async function kmDoPeriodo(inicio: string, fim: string): Promise<{ r: ResumoKm; entregas: number } | null> {
  const [vs, hod] = await Promise.all([lerViagensPeriodo(inicio, fim), lerHodometroPeriodo(inicio, fim)]);
  if (!hod) return null;
  return { r: resumoKm(vs, mapaKmDia(hod), null), entregas: totaisEntregas(vs).entregas };
}

/** KM real da frota de entrega no mês, vs o mês anterior. `null` = sem telemetria. */
export async function carregarFrotaTV(mes: string): Promise<ResumoFrotaTV | null> {
  const m = mesNorm(mes);
  const pAnt = anteriorEquivalente(m);
  const [atual, ant, admin] = await Promise.all([kmDoMes(m), m > INICIO_HISTORICO ? kmDoPeriodo(pAnt.inicio, pAnt.fim).catch(() => null) : null, isAdmin()]);
  if (!atual || atual.r.rastreados === 0) return null;
  const { r, entregas } = atual;
  const cadastro = admin ? await lerCadastroFrota().catch(() => null) : null;
  const c = cadastro ? custoFrota(r, cadastro, fracaoCustoDoMes(m)) : null;
  return {
    km: r.km,
    rastreados: r.rastreados,
    veiculos: r.veiculos,
    kmPorVeiculoDia: r.kmPorVeiculoDia,
    porDia: [...r.porDia.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([data, km]) => ({ data, km })),
    top: r.porVeiculo
      .filter((v) => v.km !== null)
      .slice(0, 8)
      .map((v) => ({ placa: v.placa, descricao: v.descricao, km: v.km!, diasRodados: v.diasRodados })),
    anterior: ant && ant.r.rastreados > 0 ? { km: ant.r.km, kmPorVeiculoDia: ant.r.kmPorVeiculoDia } : null,
    custo: c ? { total: c.total, diesel: c.diesel, porKm: c.custoPorKm, porEntrega: entregas > 0 ? c.total / entregas : null } : null,
  };
}

// --- Cortes ---------------------------------------------------------------------

/**
 * Cortes do mês para a TV: agregados prontos (as linhas não vão ao navegador) e
 * o valor do mês anterior só para a taxa — a tela não mostra R$.
 */
export async function carregarCortesTV(mes: string): Promise<CortesTV> {
  const { inicio, fim } = periodo(mes);
  const ant = anteriorEquivalente(mes);
  const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Recife" });
  const [linhas, linhasAnt] = await Promise.all([lerCortes(inicio, fim), lerCortes(ant.inicio, ant.fim)]);
  return cortesParaTV(linhas, linhasAnt, inicio, hoje < fim ? hoje : fim);
}
