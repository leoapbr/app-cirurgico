"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { billingSchema, glosaSchema, glosaUpdateSchema, paymentSchema, payoutSchema } from "@/lib/finance";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Faturamento da cirurgia. O banco decide quem pode (quem opera a cirurgia),
// recalcula a situação da conta, valida glosas e registra o histórico.

const DENIED = "Você não tem permissão para esta ação.";

function refresh(surgeryId: string) {
  revalidatePath(`/cirurgias/${surgeryId}`, "layout");
  revalidatePath("/financeiro");
}

function parse<T extends z.ZodType>(schema: T, formData: FormData) {
  return schema.safeParse(Object.fromEntries([...formData.keys()].map((k) => [k, formData.get(k)])));
}

export async function saveBilling(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = parse(billingSchema, formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { billing_id, surgery_id, ...values } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.from("surgery_billings").update(values).eq("id", billing_id).eq("surgery_id", surgery_id).select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(surgery_id);
  return { success: "Faturamento salvo." };
}

export async function addPayment(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = parse(paymentSchema, formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { surgery_id, ...values } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("billing_payments").insert(values);
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(surgery_id);
  return { success: "Recebimento registrado." };
}

export async function deletePayment(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const id = z.uuid().safeParse(formData.get("id"));
  const surgery = z.uuid().safeParse(formData.get("surgery_id"));
  if (!id.success || !surgery.success) return { error: "Pedido inválido." };
  const table = formData.get("kind") === "payout" ? "honorarium_payouts" : "billing_payments";
  const supabase = await createClient();
  const { data, error } = await supabase.from(table).delete().eq("id", id.data).eq("surgery_id", surgery.data).select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(surgery.data);
  return { success: "Lançamento removido. A auditoria guarda o registro." };
}

export async function addGlosa(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = parse(glosaSchema, formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { surgery_id, ...values } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("billing_glosas").insert(values);
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(surgery_id);
  return { success: "Glosa registrada." };
}

export async function updateGlosa(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = parse(glosaUpdateSchema, formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { glosa_id, surgery_id, ...all } = parsed.data;
  // Campos vazios não apagam o que já estava (data e protocolo do recurso).
  const values = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)) as Partial<typeof all> & { status: typeof all.status };
  const supabase = await createClient();
  const { data, error } = await supabase.from("billing_glosas").update(values).eq("id", glosa_id).eq("surgery_id", surgery_id).select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(surgery_id);
  return {
    success: values.status === "em_recurso" ? "Recurso registrado." : values.status === "revertida" ? "Glosa revertida. Registre o recebimento quando o valor entrar." : "Glosa aceita.",
  };
}

export async function addPayout(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = parse(payoutSchema, formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { surgery_id, ...values } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("honorarium_payouts").insert(values);
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(surgery_id);
  return { success: "Pagamento de honorário registrado. Nada é transferido pelo app." };
}
