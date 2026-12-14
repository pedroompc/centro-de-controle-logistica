"use client";

import { useMemo, useState } from "react";
import { somarCargas, type CargaRomaneio, type Totais } from "@/domain/romaneios";
import { formatBRL, formatDataBR } from "@/domain/format";

const kg = (v: number) => `${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
const n0 = (v: number) => v.toLocaleString("pt-BR");
const plural = (n: number, um: string, varios: string) => `${n0(n)} ${n === 1 ? um : varios}`;

function Numeros({ t, claro = false }: { t: Totais; claro?: boolean }) {
  const rot = claro ? "text-white/60" : "text-slate-400";
  const val = claro ? "text-white" : "text-[#141a4d]";
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
      {([
        ["Clientes", n0(t.clientes)],
        ["Notas", n0(t.notas)],
        ["Valor", formatBRL(t.valor)],
        ["Peso", kg(t.peso)],
        ["Volumes", n0(t.volumes)],
      ] as const).map(([r, v]) => (
        <span key={r}>
          <span className={`text-[11px] font-semibold uppercase tracking-wide ${rot}`}>{r}</span>{" "}
          <span className={`font-[family-name:var(--font-sora)] font-bold tabular-nums ${val}`}>{v}</span>
        </span>
      ))}
    </div>
  );
}

const th = "px-3 py-2 font-semibold";
const td = "px-3 py-1.5";

function TabelaCarga({ carga, porCarga }: { carga: CargaRomaneio; porCarga: boolean }) {
  // Busca por motorista mostra a carga em cada linha; busca por carga mostra o motorista.
  const primeira = porCarga ? (carga.motorista ?? (carga.codMotorista != null ? `Motorista ${carga.codMotorista}` : "—")) : String(carga.numcar);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[880px] table-fixed whitespace-nowrap text-sm">
        {/* Larguras fixas: as colunas ficam alinhadas de uma carga para a outra. */}
        <colgroup>
          <col className={porCarga ? "w-60" : "w-24"} />
          <col />
          <col className="w-20" />
          <col className="w-36" />
          <col className="w-32" />
          <col className="w-24" />
        </colgroup>
        <thead className="bg-[#F4F7FA] text-[11px] uppercase tracking-wider text-slate-600">
          <tr>
            <th className={`${th} text-left`}>{porCarga ? "Motorista" : "Carga"}</th>
            <th className={`${th} text-left`}>Cliente</th>
            <th className={`${th} text-right`}>Notas</th>
            <th className={`${th} text-right`}>Valor</th>
            <th className={`${th} text-right`}>Peso</th>
            <th className={`${th} text-right`}>Volumes</th>
          </tr>
        </thead>
        {carga.cidades.map((cid) => (
          <tbody key={cid.cidade}>
            <tr className="border-t border-slate-200 bg-slate-50/70">
              <td colSpan={6} className="px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-[#141a4d]">
                {cid.cidade}
                {cid.uf ? ` - ${cid.uf}` : ""}
                <span className="ml-2 font-medium normal-case tracking-normal text-slate-400">{plural(cid.total.clientes, "cliente", "clientes")}</span>
              </td>
            </tr>
            {cid.clientes.map((c) => (
              <tr key={c.codcli} className="border-t border-slate-100">
                <td className={`${td} truncate text-slate-500`}>{primeira}</td>
                <td className={`${td} truncate`} title={c.cliente}>
                  <span className="text-slate-400 tabular-nums">{c.codcli}</span> <span className="text-slate-800">{c.cliente}</span>
                </td>
                <td className={`${td} text-right tabular-nums text-slate-500`}>{n0(c.notas)}</td>
                <td className={`${td} text-right font-medium tabular-nums text-[#141a4d]`}>{formatBRL(c.valor)}</td>
                <td className={`${td} text-right tabular-nums text-slate-700`}>{kg(c.peso)}</td>
                <td className={`${td} text-right tabular-nums text-slate-700`}>{n0(c.volumes)}</td>
              </tr>
            ))}
            {carga.cidades.length > 1 && (
              <tr className="border-t border-slate-100 text-xs text-slate-500">
                <td className={td} />
                <td className={`${td} font-semibold`}>Subtotal {cid.cidade}</td>
                <td className={`${td} text-right tabular-nums`}>{n0(cid.total.notas)}</td>
                <td className={`${td} text-right font-semibold tabular-nums`}>{formatBRL(cid.total.valor)}</td>
                <td className={`${td} text-right tabular-nums`}>{kg(cid.total.peso)}</td>
                <td className={`${td} text-right tabular-nums`}>{n0(cid.total.volumes)}</td>
              </tr>
            )}
          </tbody>
        ))}
        <tfoot>
          <tr className="border-t-2 border-slate-300 bg-[#eef0fb] font-bold text-[#141a4d]">
            <td className={td} />
            <td className={td}>Total da carga · {plural(carga.total.clientes, "cliente", "clientes")}</td>
            <td className={`${td} text-right tabular-nums`}>{n0(carga.total.notas)}</td>
            <td className={`${td} text-right tabular-nums`}>{formatBRL(carga.total.valor)}</td>
            <td className={`${td} text-right tabular-nums`}>{kg(carga.total.peso)}</td>
            <td className={`${td} text-right tabular-nums`}>{n0(carga.total.volumes)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default function CargasRomaneio({ cargas, porCarga }: { cargas: CargaRomaneio[]; porCarga: boolean }) {
  const [sel, setSel] = useState<Set<number>>(() => new Set());
  const escolhidas = useMemo(() => cargas.filter((c) => sel.has(c.numcar)), [cargas, sel]);
  const soma = useMemo(() => somarCargas(escolhidas), [escolhidas]);
  const todas = sel.size === cargas.length;

  const alternar = (numcar: number) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(numcar)) n.delete(numcar);
      else n.add(numcar);
      return n;
    });

  return (
    <div className="space-y-4">
      {!porCarga && (
        <div className="sticky top-0 z-20 rounded-2xl bg-[#141a4d] px-5 py-3 text-white shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <span className="font-bold">{plural(cargas.length, "carga", "cargas")}</span>
              <span className="text-white/60"> no período · </span>
              <span className="font-bold text-amber-300">{plural(sel.size, "selecionada", "selecionadas")}</span>
            </div>
            <button
              type="button"
              onClick={() => setSel(todas ? new Set() : new Set(cargas.map((c) => c.numcar)))}
              className="rounded-lg border border-white/20 px-3 py-1 text-xs font-semibold text-white/90 transition hover:bg-white/10"
            >
              {todas ? "Limpar seleção" : "Selecionar todas"}
            </button>
          </div>
          <div className="mt-2">
            {sel.size ? (
              <Numeros t={soma} claro />
            ) : (
              <p className="text-sm text-white/60">Marque as cargas para somar o valor, o peso e os volumes.</p>
            )}
          </div>
        </div>
      )}

      {cargas.map((carga) => {
        const marcada = sel.has(carga.numcar);
        return (
          <section
            key={carga.numcar}
            className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition ${marcada ? "border-[#141a4d]/50 ring-2 ring-[#141a4d]/15" : "border-slate-200"}`}
          >
            <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-100 px-5 py-3">
              {!porCarga && (
                <input
                  type="checkbox"
                  checked={marcada}
                  onChange={() => alternar(carga.numcar)}
                  aria-label={`Somar a carga ${carga.numcar}`}
                  className="h-4 w-4 cursor-pointer accent-[#141a4d]"
                />
              )}
              <div className="min-w-0">
                <p className="font-[family-name:var(--font-sora)] text-base font-bold text-[#141a4d]">
                  Carga {carga.numcar}
                  {carga.dtSaida && <span className="ml-2 text-sm font-medium text-slate-500">saída {formatDataBR(carga.dtSaida)}</span>}
                </p>
                <p className="text-xs text-slate-500">
                  {[
                    carga.motorista ? `${carga.codMotorista ?? ""} ${carga.motorista}`.trim() : null,
                    carga.placa ? `Placa ${carga.placa}` : null,
                    carga.destino,
                    plural(carga.cidades.length, "cidade", "cidades"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="ml-auto">
                <Numeros t={carga.total} />
              </div>
            </header>
            <TabelaCarga carga={carga} porCarga={porCarga} />
          </section>
        );
      })}
    </div>
  );
}
