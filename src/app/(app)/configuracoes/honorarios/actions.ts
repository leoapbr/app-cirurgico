"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { ruleSchema } from "@/lib/finance";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Regras de honorários. O banco decide quem pode: o médico, as regras da
// própria equipe; o admin (com verificação em duas etapas), qualquer uma.
// Regra não se apaga: desativa (o histórico de cálculo continua explicável).

const DENIED = "Só o médico (regras da própria equipe) ou o administrador com verificação em duas etapas altera regras de honorários.";

function refresh() {
  revalidatePath("/configuracoes/honorarios");
  revalidatePath("/financeiro");
  revalidatePath("/cirurgias", "layout");
}

export async function saveRule(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg("/configuracoes/honorarios");
  const parsed = ruleSchema.safeParse(Object.fromEntries([...formData.keys()].map((k) => [k, formData.get(k)])));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { id, doctor_id, ...values } = parsed.data;
  const supabase = await createClient();
  if (id) {
    // A equipe (médico) da regra não muda: crie outra regra.
    const { data, error } = await supabase.from("honorarium_rules").update(values).eq("id", id).select("id");
    if (error) return { error: friendlyError(error, DENIED) };
    if (!data?.length) return { error: DENIED };
  } else {
    const { error } = await supabase
      .from("honorarium_rules")
      .insert({ ...values, doctor_id, organization_id: ctx.activeOrg.organization_id });
    if (error) return { error: friendlyError(error, DENIED) };
  }
  refresh();
  return { success: id ? "Regra salva. Os valores das cirurgias já seguem a regra nova." : "Regra criada." };
}

export async function setRuleActive(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/configuracoes/honorarios");
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: "Pedido inválido." };
  const active = formData.get("active") === "1";
  const supabase = await createClient();
  const { data, error } = await supabase.from("honorarium_rules").update({ active }).eq("id", id.data).select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh();
  return { success: active ? "Regra reativada." : "Regra desativada." };
}
