import Link from "next/link";
import { getRomaneios, type FiltroRomaneio } from "@/data/romaneios";
import { PageHeader, Card } from "@/components/ui";
import AbasConsulta from "../abas-consulta";
import CargasRomaneio from "./cargas-romaneio";

const inputCls =
  "w-full rounded-lg border border-slate-300 bg-[#F4F7FA] px-3 py-2.5 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-300/50";
const rotuloCls = "flex flex-col gap-1 text-xs font-bold uppercase tracking-wide text-slate-500";

function isoDe(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const dataValida = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export default async function RomaneiosPage({
  searchParams,
}: {
  searchParams: Promise<{ buscar?: string; motorista?: string; numcar?: string; ini?: string; fim?: string }>;
}) {
  const sp = await searchParams;
  const hoje = new Date();
  const ini = dataValida(sp.ini) ?? isoDe(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
  const fim = dataValida(sp.fim) ?? isoDe(hoje);
  const motorista = (sp.motorista ?? "").trim();
  const numcar = Number((sp.numcar ?? "").trim());

  // Nº da carga acha em qualquer data; sem ele, o motorista precisa do período.
  const filtro: FiltroRomaneio | null =
    Number.isInteger(numcar) && numcar > 0
      ? { tipo: "carga", numcar }
      : motorista.length >= 2 || /^\d+$/.test(motorista)
        ? { tipo: "motorista", motorista, ini, fim }
        : null;
  const buscou = sp.buscar === "1";
  const resultado = buscou && filtro ? await getRomaneios(filtro) : undefined;

  return (
    <div>
      <AbasConsulta atual="/pedidos/romaneios" />
      <PageHeader
        title="Consulta de Romaneios"
        subtitle="Clientes de cada carga por cidade · valor, peso e volumes · filiais 1 e 11 · ao vivo no Winthor"
      />

      <Card className="mb-5 p-5">
        <form method="get" className="space-y-4">
          <input type="hidden" name="buscar" value="1" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <label className={`col-span-2 lg:col-span-1 ${rotuloCls}`}>
              Motorista
              <input name="motorista" defaultValue={motorista} placeholder="Código ou nome. Ex: 3031" className={inputCls} />
            </label>
            <label className={rotuloCls}>
              Data saída de
              <input type="date" name="ini" defaultValue={ini} className={inputCls} />
            </label>
            <label className={rotuloCls}>
              Até
              <input type="date" name="fim" defaultValue={fim} className={inputCls} />
            </label>
            <label className={`col-span-2 lg:col-span-1 ${rotuloCls}`}>
              ou Nº da carga
              <input name="numcar" defaultValue={sp.numcar ?? ""} inputMode="numeric" placeholder="Ex: 403183" className={inputCls} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button className="flex items-center gap-2 rounded-xl bg-[#141a4d] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#1b2168]">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
              Consultar
            </button>
            <Link href="/pedidos/romaneios" className="text-sm font-semibold text-amber-600 hover:text-amber-700">Limpar</Link>
            <span className="text-xs text-slate-400 sm:ml-auto">O nº da carga encontra em qualquer data e ignora motorista e período.</span>
          </div>
        </form>
      </Card>

      {!buscou || !filtro ? (
        <Card className="p-10 text-center">
          <p className="text-sm text-slate-500">
            {buscou
              ? "Informe o motorista (código ou ao menos 2 letras do nome) ou o nº da carga."
              : <>Informe o motorista e o período, ou o nº da carga, e clique em <span className="font-semibold text-[#141a4d]">Consultar</span>.</>}
          </p>
        </Card>
      ) : resultado && "erro" in resultado ? (
        <Card className="p-6">
          <p className="text-sm text-slate-500">
            Romaneios indisponíveis. Se você está fora da rede da empresa, o Winthor não responde. Se está
            dentro e mesmo assim deu erro, o detalhe técnico abaixo aponta a causa.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-50 p-3 text-[11px] text-rose-700">{resultado.erro}</pre>
        </Card>
      ) : resultado && resultado.cargas.length === 0 ? (
        <Card className="p-10 text-center">
          <p className="text-sm text-slate-500">
            {filtro.tipo === "carga"
              ? `Nenhuma nota faturada na carga ${filtro.numcar}.`
              : "Nenhuma carga com nota faturada para esse motorista no período."}
          </p>
        </Card>
      ) : resultado ? (
        <>
          {resultado.cortado && (
            <p className="mb-3 rounded-lg bg-amber-50 px-4 py-2 text-xs text-amber-800">
              Período grande demais: mostrando só as cargas mais recentes. Encurte o período para ver todas.
            </p>
          )}
          <CargasRomaneio cargas={resultado.cargas} porCarga={filtro.tipo === "carga"} />
        </>
      ) : null}
    </div>
  );
}
