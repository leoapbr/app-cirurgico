"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { authorizationItemSchema, authorizationSchema } from "@/lib/authorizations";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Autorização do convênio. O banco decide quem pode (quem escreve na
// cirurgia), preenche datas e registra o histórico; aqui só validamos e
// traduzimos.

const uuid = z.uuid();
const DENIED = "Você não tem permissão para esta ação.";

function refresh(surgeryId: string) {
  revalidatePath(`/cirurgias/${surgeryId}`, "layout");
  revalidatePath("/autorizacoes");
  revalidatePath("/agenda");
  revalidatePath("/");
}

/** Inicia a autorização ou abre uma nova solicitação (a anterior vira histórico). */
export async function startAuthorization(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/autorizacoes");
  const id = uuid.safeParse(formData.get("surgery_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("start_authorization", { p_surgery: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(id.data);
  return { success: formData.get("again") === "1" ? "Nova solicitação aberta. A anterior ficou no histórico." : "Autorização iniciada com os procedimentos da cirurgia." };
}

export async function saveAuthorization(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/autorizacoes");
  const parsed = authorizationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { authorization_id, surgery_id, ...values } = parsed.data;
  if (values.requested_on && values.responded_on && values.responded_on < values.requested_on) {
    return { error: "O retorno não pode ser antes da solicitação." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("authorizations")
    .update(values)
    .eq("id", authorization_id)
    .eq("surgery_id", surgery_id)
    .select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(surgery_id);
  return { success: "Autorização salva." };
}

export async function saveAuthorizationItem(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/autorizacoes");
  const parsed = authorizationItemSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("authorization_items")
    .update({ authorized_code: parsed.data.authorized_code, authorized_quantity: parsed.data.authorized_quantity })
    .eq("id", parsed.data.item_id)
    .eq("surgery_id", parsed.data.surgery_id)
    .select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(parsed.data.surgery_id);
  return { success: "Salvo." };
}
