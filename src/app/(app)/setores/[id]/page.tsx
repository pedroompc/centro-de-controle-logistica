import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { listarSetores, renomearSetor, excluirSetor } from "@/data/setores";
import { listarFuncionarios } from "@/data/funcionarios";
import { listarEquipamentos } from "@/data/equipamentos";
import { custoMensalDoSetor, composicaoDoCusto } from "@/domain/custo-setor";
import { listarFaltas } from "@/data/faltas";
import { isAdmin } from "@/data/auth";
import { headcountPorStatus, faltasNoPeriodo, resumoPorTurno, ROTULO_TURNO } from "@/domain/metrics";
import { formatBRL } from "@/domain/format";
import {
  inicioFimMesAtual, INICIO_HISTORICO, PISO_HARPIA, lerPeriodo, deslocarPeriodo, paramsDoPeriodo, mesDoPeriodo, primeiroDiaDoMes, atalhosPeriodo,
} from "@/domain/periodo";
import { hojeISO } from "@/domain/fechamento";
import { PageHeader, StatCard, Card, SectionTitle, BackLink, StatusBadge } from "@/components/ui";
import { BotaoConfirmar } from "@/components/confirm-button";
import { ehSetorRecebimento } from "@/domain/recebimento";
import { carregarAnaliseRecebimento } from "./recebimento-dados";
import { RecebimentoDesempenho } from "./recebimento-desempenho";
import { RecebimentoProjecoes } from "./recebimento-projecoes";
import { ehSetorSeparacao } from "@/domain/separacao";
import { ehSetorAbastecimento } from "@/domain/abastecimento";
import { ehSetorMotoristas } from "@/domain/motoristas";
import { EsqueletoBI } from "./esqueleto-bi";
import { ConteudoBISeparacao, ConteudoBIAbastecimento, ConteudoBIMotoristas, ConteudoBIRecebimento } from "./conteudos-bi";
import type { HrefMes } from "./bi-shell";
import { EfetivoMesAMes } from "./efetivo-mes-a-mes";
import type { Funcionario, Setor } from "@/domain/types";

const ABAS_RECEBIMENTO = [
  { aba: "", label: "Visão geral" },
  { aba: "bi", label: "BI" },
  { aba: "desempenho", label: "Desempenho" },
  { aba: "projecoes", label: "Projeções" },
] as const;

const ABAS_SEPARACAO = [
  { aba: "", label: "Visão geral" },
  { aba: "bi", label: "BI" },
] as const;

const ABAS_ABASTECIMENTO = ABAS_SEPARACAO;
const ABAS_MOTORISTAS = ABAS_SEPARACAO;

/** Abas do setor (mesmo visual das abas de Tendências). */
function AbasSetor({ id, ativa, abas }: { id: string; ativa: string; abas: readonly { aba: string; label: string }[] }) {
  return (
    <nav className="mb-6 inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
      {abas.map((a) => (
        <Link
          key={a.aba}
          href={`/setores/${id}${a.aba ? `?aba=${a.aba}` : ""}`}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            ativa === a.aba ? "bg-white text-[#141a4d] shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:text-[#141a4d]"
          }`}
        >
          {a.label}
        </Link>
      ))}
    </nav>
  );
}

const inputFiltroCls =
  "rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-300/50";

function normalizarTexto(t: string) {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export default async function SetorDetalhe({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aba?: string; mes?: string; de?: string; ate?: string; q?: string; status?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const abaParam = sp.aba;
  const [setores, funcionarios, faltas, admin, equipamentos] = await Promise.all([
    listarSetores(),
    listarFuncionarios(),
    listarFaltas(),
    isAdmin(),
    listarEquipamentos().catch(() => null),
  ]);
  const setor = setores.find((s) => s.id === id);
  if (!setor) notFound();

  async function excluir() {
    "use server";
    await excluirSetor(id);
    redirect("/setores");
  }

  // Recebimento ganha Desempenho e Projeções; os outros setores seguem iguais.
  const recebimento = ehSetorRecebimento(setor.nome);
  const separacao = !recebimento && ehSetorSeparacao(setor.nome);
  const abastecimento = !recebimento && !separacao && ehSetorAbastecimento(setor.nome);
  const motoristas = !recebimento && !separacao && !abastecimento && ehSetorMotoristas(setor.nome);
  // Período do BI (?mes= ou ?de=&ate=) e a navegação ‹ período ›. Harpia vai
  // até out/2025; o Recebimento depende do histórico do Supabase (jul/2026).
  const piso = recebimento ? INICIO_HISTORICO : PISO_HARPIA;
  const periodoBI = lerPeriodo(sp, { piso });
  const hoje = hojeISO();
  const hrefBI = (q: Record<string, string>) => `/setores/${id}?${new URLSearchParams({ aba: "bi", ...q }).toString()}`;
  const ant = deslocarPeriodo(periodoBI, -1);
  const prox = deslocarPeriodo(periodoBI, 1);
  const hrefMes: HrefMes = {
    anterior: ant.ate >= piso ? hrefBI(paramsDoPeriodo(ant)) : null,
    proximo: prox.de <= hoje ? hrefBI(paramsDoPeriodo(prox)) : null,
    atual: mesDoPeriodo(periodoBI) === primeiroDiaDoMes() ? null : hrefBI({}),
    piso,
    hoje,
    atalhos: atalhosPeriodo().filter((a) => a.periodo.ate >= piso),
  };
  // Abas e períodos mudam só a query string — o loading.tsx não aparece nesse caso;
  // o Suspense com key mostra o esqueleto na hora a cada troca.
  const chave = `${abaParam ?? ""}|${periodoBI.de}|${periodoBI.ate}`;
  if (separacao && abaParam === "bi") {
    return (
      <Suspense key={chave} fallback={<EsqueletoBI />}>
        <ConteudoBISeparacao setor={setor} funcionarios={funcionarios} periodo={periodoBI} hrefMes={hrefMes} hrefSair={`/setores/${id}`} />
      </Suspense>
    );
  }
  if (abastecimento && abaParam === "bi") {
    return (
      <Suspense key={chave} fallback={<EsqueletoBI />}>
        <ConteudoBIAbastecimento setor={setor} funcionarios={funcionarios} periodo={periodoBI} hrefMes={hrefMes} hrefSair={`/setores/${id}`} />
      </Suspense>
    );
  }

  if (motoristas && abaParam === "bi") {
    return (
      <Suspense key={chave} fallback={<EsqueletoBI />}>
        <ConteudoBIMotoristas setor={setor} funcionarios={funcionarios} periodo={periodoBI} hrefMes={hrefMes} hrefSair={`/setores/${id}`} />
      </Suspense>
    );
  }

  const aba = recebimento && (abaParam === "bi" || abaParam === "desempenho" || abaParam === "projecoes") ? abaParam : "";
  if (aba === "bi") {
    return (
      <Suspense key={chave} fallback={<EsqueletoBI />}>
        <ConteudoBIRecebimento periodo={periodoBI} hrefMes={hrefMes} hrefSair={`/setores/${id}`} />
      </Suspense>
    );
  }
  if (aba) {
    return (
      <div>
        <BackLink href="/setores">Setores</BackLink>
        <PageHeader title={setor.nome} subtitle={aba === "desempenho" ? "Desempenho mês a mês da equipe de descarga" : "Projeções e cenários"} />
        <AbasSetor id={id} ativa={aba} abas={ABAS_RECEBIMENTO} />
        <Suspense key={chave} fallback={<div className="esqueleto h-96 rounded-2xl" />}>
          <ConteudoAnaliseRecebimento aba={aba} funcionarios={funcionarios} setores={setores} />
        </Suspense>
      </div>
    );
  }

  const doSetor = funcionarios.filter((f) => f.setorId === id);
  // Lista abre só com os ativos (afastados/desligados poluem a visão do dia a dia);
  // ?status=todos mostra todo mundo. Busca por nome ignora acento e caixa.
  const filtroStatus = sp.status === "todos" || sp.status === "afastado" || sp.status === "desligado" ? sp.status : "ativo";
  const busca = normalizarTexto(sp.q ?? "");
  const listados = doSetor.filter((f) => {
    if (filtroStatus !== "todos" && f.status !== filtroStatus) return false;
    if (busca && !normalizarTexto(f.nome).includes(busca)) return false;
    return true;
  });
  const vazio = doSetor.length === 0 ? "Nenhum funcionário neste setor." : "Nenhum funcionário com esses filtros.";
  const head = headcountPorStatus(funcionarios, id);
  const { inicio, fim } = inicioFimMesAtual();
  const totalFaltas = faltasNoPeriodo(faltas, doSetor.map((f) => f.id), inicio, fim);
  const custo = custoMensalDoSetor(setor, funcionarios, setores, equipamentos);

  return (
    <div>
      <BackLink href="/setores">Setores</BackLink>
      <PageHeader title={setor.nome} subtitle={`${doSetor.length} funcionários neste setor`} />
      {recebimento && <AbasSetor id={id} ativa="" abas={ABAS_RECEBIMENTO} />}
      {separacao && <AbasSetor id={id} ativa="" abas={ABAS_SEPARACAO} />}
      {abastecimento && <AbasSetor id={id} ativa="" abas={ABAS_ABASTECIMENTO} />}
      {motoristas && <AbasSetor id={id} ativa="" abas={ABAS_MOTORISTAS} />}

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Custo mensal"
          value={formatBRL(custo.total)}
          hint={composicaoDoCusto(custo)}
          accent="gold"
        />
        <StatCard
          label="Pessoas"
          value={`${head.ativo}`}
          hint={`ativos${head.afastado ? ` · ${head.afastado} afastados` : ""}`}
          accent="navy"
        />
        <StatCard label="Faltas no mês" value={`${totalFaltas}`} accent="red" />
      </div>

      <Card className="mt-6 p-6">
        <SectionTitle>Por turno</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-3">
          {resumoPorTurno(funcionarios, id).map((t) => (
            <div key={t.turno} className="rounded-xl border border-slate-100 bg-slate-50/60 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{ROTULO_TURNO[t.turno]}</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[#141a4d]">
                {t.ativos} <span className="text-sm font-medium text-slate-500">ativos</span>
              </p>
              <p className="text-sm tabular-nums text-slate-600">{formatBRL(t.custo)}</p>
            </div>
          ))}
        </div>
      </Card>

      <EfetivoMesAMes doSetor={doSetor} hoje={hoje} nomeSetor={setor.nome} />

      {admin && (
        <Card className="mt-6 p-6">
          <SectionTitle>Gerenciar setor</SectionTitle>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <form action={renomearSetor} className="flex w-full items-end gap-2 sm:w-auto">
              <input type="hidden" name="id" value={setor.id} />
              <label className="flex-1 text-sm sm:flex-none">
                <span className="mb-1 block text-xs font-medium text-slate-500">Nome do setor</span>
                <input
                  name="nome"
                  required
                  defaultValue={setor.nome}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-300/50"
                />
              </label>
              <button className="shrink-0 rounded-xl bg-[#181d55] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#10143f]">
                Salvar
              </button>
            </form>
            <form action={excluir}>
              <BotaoConfirmar
                confirmacao={`Excluir o setor "${setor.nome}"? Só é possível se não houver funcionários nele.`}
                className="rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-600 transition hover:bg-rose-50"
              >
                Excluir setor
              </BotaoConfirmar>
            </form>
          </div>
        </Card>
      )}

      <Card className="mt-6 overflow-hidden">
        <form method="get" className="grid grid-cols-2 gap-2 border-b border-slate-100 p-3 sm:flex sm:flex-wrap sm:items-center">
          <input
            name="q"
            defaultValue={sp.q ?? ""}
            placeholder="Buscar por nome"
            className={`${inputFiltroCls} col-span-2 sm:min-w-[12rem] sm:flex-1`}
          />
          <select name="status" defaultValue={filtroStatus} className={`${inputFiltroCls} w-full sm:w-auto`}>
            <option value="ativo">Só ativos</option>
            <option value="afastado">Afastados</option>
            <option value="desligado">Desligados</option>
            <option value="todos">Todos os status</option>
          </select>
          <button className="rounded-xl bg-[#181d55] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#10143f]">
            Filtrar
          </button>
          <p className="col-span-2 text-xs text-slate-500 sm:ml-auto">
            {listados.length} de {doSetor.length}
          </p>
        </form>

        {/* Desktop: tabela */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/70 text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3 font-semibold">Nome</th>
                <th className="px-5 py-3 font-semibold">Cargo</th>
                <th className="px-5 py-3 font-semibold">Turno</th>
                <th className="px-5 py-3 font-semibold">Custo mensal</th>
                <th className="px-5 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {listados.map((f) => (
                <tr key={f.id} className="border-b border-slate-50 transition last:border-0 hover:bg-slate-50/60">
                  <td className="px-5 py-3">
                    <Link href={`/funcionarios/${f.id}`} className="font-medium text-[#141a4d] hover:text-amber-600">
                      {f.nome}
                    </Link>
                  </td>
                  <td className="px-5 py-3 text-slate-500">{f.cargo}</td>
                  <td className="px-5 py-3 text-slate-500">{ROTULO_TURNO[f.turno]}</td>
                  <td className="px-5 py-3 tabular-nums text-slate-600">{formatBRL(f.custoMensal)}</td>
                  <td className="px-5 py-3"><StatusBadge status={f.status} /></td>
                </tr>
              ))}
              {listados.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-400">{vazio}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile: cards */}
        <ul className="divide-y divide-slate-100 md:hidden">
          {listados.map((f) => (
            <li key={f.id}>
              <Link
                href={`/funcionarios/${f.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3.5 transition active:bg-slate-50"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[#141a4d]">{f.nome}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">{f.cargo} · {ROTULO_TURNO[f.turno]}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <span className="tabular-nums text-sm font-semibold text-slate-700">{formatBRL(f.custoMensal)}</span>
                  <StatusBadge status={f.status} />
                </div>
              </Link>
            </li>
          ))}
          {listados.length === 0 && (
            <li className="px-4 py-8 text-center text-slate-400">{vazio}</li>
          )}
        </ul>
      </Card>
    </div>
  );
}

async function ConteudoAnaliseRecebimento({ aba, funcionarios, setores }: { aba: string; funcionarios: Funcionario[]; setores: Setor[] }) {
  const analise = await carregarAnaliseRecebimento(funcionarios, setores);
  return aba === "desempenho" ? (
    <RecebimentoDesempenho dados={analise} />
  ) : (
    <RecebimentoProjecoes serie={analise.serie} custoMedio={analise.custoMedio} perfil={analise.perfil} />
  );
}
