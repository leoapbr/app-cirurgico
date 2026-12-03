"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { questionSchema } from "@/lib/followup";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Questionário pós-alta da organização. Quem configura: médico ou admin com
// MFA (como o checklist); o banco confere. Pesquisas já enviadas guardam a
// cópia das perguntas do envio.

const DENIED = "Só médico ou administrador (com verificação em duas etapas) altera o questionário.";

export async function saveQuestion(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg("/configuracoes/pesquisa");
  const parsed = questionSchema.safeParse(Object.fromEntries([...formData.keys()].map((k) => [k, formData.get(k)])));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { id, kind, ...values } = parsed.data;
  const supabase = await createClient();
  if (id) {
    const { data, error } = await supabase.from("survey_questions").update(values).eq("id", id).select("id");
    if (error) return { error: friendlyError(error, DENIED) };
    if (!data?.length) return { error: DENIED };
  } else {
    const { error } = await supabase.from("survey_questions").insert({ ...values, kind, organization_id: ctx.activeOrg.organization_id });
    if (error) return { error: friendlyError(error, DENIED) };
  }
  revalidatePath("/configuracoes/pesquisa");
  return { success: id ? "Pergunta salva. Vale para as pesquisas enviadas daqui em diante." : "Pergunta incluída no questionário." };
}

export async function setQuestionActive(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/configuracoes/pesquisa");
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: "Pedido inválido." };
  const active = formData.get("active") === "1";
  const supabase = await createClient();
  const { data, error } = await supabase.from("survey_questions").update({ active }).eq("id", id.data).select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  revalidatePath("/configuracoes/pesquisa");
  return { success: active ? "Pergunta reativada." : "Pergunta desativada." };
}
