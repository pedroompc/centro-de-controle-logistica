import type { ReactNode } from "react";
import Link from "next/link";
import { ehSetorAfastamento, presencaNoMes, type PresencaNoMes } from "@/domain/efetivo";
import { formatBRL, formatDataBR } from "@/domain/format";
import { formatMesAno, INICIO_HISTORICO, mesesDoPeriodo } from "@/domain/periodo";
import { Card, SectionTitle } from "@/components/ui";
import type { Funcionario } from "@/domain/types";

type Pessoa = { f: Funcionario; p: PresencaNoMes };

/**
 * Efetivo do setor mês a mês (mais novo primeiro): quantos eram, quanto custou a
 * folha e, ao abrir o mês, quem eram. Mesma regra do total de Custos
 * (`presencaNoMes`), então a soma dos nomes bate com o mês de lá.
 */
export function EfetivoMesAMes({ doSetor, hoje, nomeSetor }: { doSetor: Funcionario[]; hoje: string; nomeSetor: string }) {
  const setorAfastamento = ehSetorAfastamento(nomeSetor);
  const meses = mesesDoPeriodo({ de: INICIO_HISTORICO, ate: hoje }).reverse();
  const porMes = meses.map((mes) => {
    const pessoas: Pessoa[] = doSetor
      .map((f) => ({ f, p: presencaNoMes(f, mes, hoje, { setorAfastamento }) }))
      .filter((x): x is Pessoa => x.p !== null)
      .sort((a, b) => a.f.nome.localeCompare(b.f.nome, "pt-BR"));
    return {
      mes,
      aberto: mes === meses[0],
      pessoas,
      ativos: pessoas.filter((x) => x.p.situacao === "ativo").length,
      afastados: pessoas.filter((x) => x.p.situacao === "afastado").length,
      entradas: pessoas.filter((x) => x.p.entrou).length,
      saidas: pessoas.filter((x) => x.p.saiu).length,
      folha: pessoas.reduce((t, x) => t + x.p.custoFimDoMes, 0),
    };
  });
  const semDataSaida = doSetor.filter((f) => f.status === "desligado" && !f.dataDesligamento).length;

  return (
    <Card className="mt-6 overflow-hidden">
      <div className="px-6 pt-6">
        <SectionTitle>Efetivo mês a mês</SectionTitle>
        <p className="-mt-1 mb-4 max-w-3xl text-sm text-slate-500">
          Clique no mês para ver quem estava no setor. Pessoas = quem estava na empresa no último dia do mês (no mês em aberto, hoje). Folha =
          custo mensal cheio dessas pessoas (a equipe do fim do mês): quem saiu no meio do mês não entra, quem entrou entra com o mês cheio. O setor considerado é o atual de cada pessoa: quem foi transferido aparece
          aqui também nos meses em que estava em outro setor.
        </p>
      </div>
      <div className="hidden grid-cols-[1fr_repeat(4,6.5rem)_9rem] gap-3 border-y border-slate-100 bg-slate-50/70 px-6 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500 md:grid">
        <span>Mês</span>
        <span className="text-right">Pessoas</span>
        <span className="text-right">Afastados</span>
        <span className="text-right">Entradas</span>
        <span className="text-right">Saídas</span>
        <span className="text-right">Folha</span>
      </div>
      <div className="divide-y divide-slate-100">
        {porMes.map((m) => (
          <details key={m.mes} className="group">
            <summary className="grid cursor-pointer list-none grid-cols-2 gap-x-3 gap-y-1 px-6 py-3 text-sm hover:bg-slate-50 md:grid-cols-[1fr_repeat(4,6.5rem)_9rem] [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2 font-semibold text-[#141a4d]">
                <span aria-hidden className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">▶</span>
                {formatMesAno(m.mes)}
                {m.aberto && <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">em aberto</span>}
              </span>
              <span className="text-right font-semibold tabular-nums text-[#141a4d]">
                <span className="text-xs font-normal text-slate-400 md:hidden">pessoas </span>
                {m.ativos}
              </span>
              <Num rotulo="afastados" valor={m.afastados} />
              <Num rotulo="entradas" valor={m.entradas} cor="text-emerald-700" />
              <Num rotulo="saídas" valor={m.saidas} cor="text-rose-600" />
              <span className="col-span-2 text-right font-semibold tabular-nums text-[#141a4d] md:col-span-1">{formatBRL(m.folha)}</span>
            </summary>
            <ul className="mx-6 mb-3 divide-y divide-slate-100 rounded-lg bg-slate-50/80 text-[13px]">
              {m.pessoas.map(({ f, p }) => (
                <li key={f.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <span className="min-w-0 truncate">
                    <Link href={`/funcionarios/${f.id}`} className="font-medium text-[#141a4d] hover:text-amber-600">
                      {f.nome}
                    </Link>
                    <span className="ml-1.5 text-xs text-slate-400">{f.cargo}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {p.entrou && <Selo cls="bg-emerald-50 text-emerald-700">entrou {formatDataBR(p.entrou).slice(0, 5)}</Selo>}
                    {p.saiu && <Selo cls="bg-rose-50 text-rose-700">saiu {formatDataBR(p.saiu).slice(0, 5)}</Selo>}
                    {p.situacao === "afastado" && <Selo cls="bg-slate-200 text-slate-600">afastado</Selo>}
                    <span
                      className={`w-24 text-right tabular-nums ${p.situacao === "ativo" ? "text-slate-700" : "text-slate-400"}`}
                      title={p.situacao === "ativo" ? undefined : "Não entra na folha do fim do mês"}
                    >
                      {p.situacao === "ativo" ? formatBRL(p.custoFimDoMes) : "—"}
                    </span>
                  </span>
                </li>
              ))}
              {m.pessoas.length === 0 && <li className="px-3 py-3 text-center text-slate-400">Ninguém no setor neste mês.</li>}
            </ul>
          </details>
        ))}
      </div>
      {semDataSaida > 0 && (
        <p className="border-t border-slate-100 px-6 py-3 text-xs text-amber-700">
          {semDataSaida} {semDataSaida === 1 ? "desligado está" : "desligados estão"} sem data de desligamento no cadastro e não
          {semDataSaida === 1 ? " aparece" : " aparecem"} em nenhum mês. Preencha a data para entrarem no histórico.
        </p>
      )}
    </Card>
  );
}

function Num({ rotulo, valor, cor = "text-slate-600" }: { rotulo: string; valor: number; cor?: string }) {
  return (
    <span className={`hidden text-right tabular-nums md:block ${valor ? cor : "text-slate-300"}`} title={rotulo}>
      {valor}
    </span>
  );
}

function Selo({ cls, children }: { cls: string; children: ReactNode }) {
  return <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>{children}</span>;
}
