"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapCustoFixo } from "./mappers";
import { assertAdmin } from "./auth";
import { primeiroDiaDoMes } from "@/domain/periodo";
import type { CustoFixo } from "@/domain/types";
import { valorBR } from "@/domain/formulario";

export async function listarCustosFixos(): Promise<CustoFixo[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("custos_fixos")
    .select("id, nome, valor, ativo")
    .eq("ativo", true)
    .order("nome");
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapCustoFixo);
}

export async function criarCustoFixo(formData: FormData): Promise<void> {
  await assertAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  const valor = valorBR(formData.get("valor"));
  if (!nome || valor === null) return;
  const supabase = await createClient();
  const { error } = await supabase.from("custos_fixos").insert({ nome, valor });
  if (error) throw new Error(error.message);

  // A aba Custos lê os lançamentos de cada mês (custos_mensais), e o mês novo
  // repete os fixos do mês anterior (scripts/coletor-frota/abrir-mes.mjs). Então
  // o fixo novo entra em todo mês ABERTO a partir do atual e, dali, segue para os
  // meses seguintes sozinho. Meses passados ficam intactos.
  const mesAtual = primeiroDiaDoMes();
  const { data: abertos, error: eSel } = await supabase
    .from("custos_mensais")
    .select("mes")
    .eq("tipo", "fixo")
    .gte("mes", mesAtual);
  if (eSel) throw new Error(eSel.message);
  const meses = [...new Set((abertos ?? []).map((r) => r.mes as string))];
  if (meses.length > 0) {
    const rows = meses.map((mes) => ({ mes, nome, tipo: "fixo" as const, valor }));
    const { error: eIns } = await supabase.from("custos_mensais").insert(rows);
    if (eIns) throw new Error(eIns.message);
  }

  revalidatePath("/custos/fixos");
  revalidatePath("/custos");
  revalidatePath("/custos/lancamentos");
  revalidatePath("/");
}

export async function editarValorCustoFixo(formData: FormData): Promise<void> {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  const valor = valorBR(formData.get("valor"));
  if (valor === null) return;
  const supabase = await createClient();
  const { data: fx, error } = await supabase.from("custos_fixos").update({ valor }).eq("id", id).select("nome").single();
  if (error) throw new Error(error.message);
  // Vale do mês atual em diante (o próximo mês repete o atual); passado intacto.
  const { error: eMes } = await supabase
    .from("custos_mensais")
    .update({ valor })
    .eq("tipo", "fixo")
    .eq("nome", fx.nome)
    .gte("mes", primeiroDiaDoMes());
  if (eMes) throw new Error(eMes.message);
  revalidarCustos();
}

export async function encerrarCustoFixo(id: string): Promise<void> {
  await assertAdmin();
  const supabase = await createClient();
  const { data: fx, error } = await supabase.from("custos_fixos").update({ ativo: false }).eq("id", id).select("nome").single();
  if (error) throw new Error(error.message);
  // Sai do mês atual em diante — senão o mês seguinte o repetiria. Passado intacto.
  const { error: eMes } = await supabase
    .from("custos_mensais")
    .delete()
    .eq("tipo", "fixo")
    .eq("nome", fx.nome)
    .gte("mes", primeiroDiaDoMes());
  if (eMes) throw new Error(eMes.message);
  revalidarCustos();
}

function revalidarCustos() {
  revalidatePath("/custos/fixos");
  revalidatePath("/custos");
  revalidatePath("/custos/lancamentos");
  revalidatePath("/");
}
