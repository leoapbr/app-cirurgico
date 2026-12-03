"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

const token = z.string().regex(/^[A-Za-z0-9_-]{20,128}$/);

/** Resposta da paciente pelo link, sem conta. O banco confere e abre alertas. */
export async function answerSurvey(_: FormState, formData: FormData): Promise<FormState> {
  const t = token.safeParse(formData.get("token"));
  if (!t.success) return { error: "Pesquisa não encontrada." };
  const answers: Record<string, string> = {};
  for (const [k, v] of formData.entries()) {
    if (k.startsWith("q_") && typeof v === "string") answers[k.slice(2)] = v.slice(0, 1000);
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("answer_patient_survey", { p_token: t.data, p_answers: answers });
  if (error) return { error: friendlyError(error, "Não foi possível enviar. Tente de novo.") };
  revalidatePath(`/pesquisa/${t.data}`);
  const contact = Boolean((data as { contact_requested?: boolean } | null)?.contact_requested);
  return {
    success: contact
      ? "Obrigado! Suas respostas chegaram à equipe, que vai entrar em contato."
      : "Obrigado! Suas respostas chegaram à equipe.",
  };
}
