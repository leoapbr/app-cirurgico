"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { customItemSchema, itemEditSchema, itemStatusSchema } from "@/lib/checklist";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Checklist da cirurgia. O banco decide quem pode (quem escreve na cirurgia),
// confere os itens automáticos, carimba quem fez e registra o histórico.

const uuid = z.uuid();
const DENIED = "Você não tem permissão para esta ação.";

function refresh(surgeryId: string) {
  revalidatePath(`/cirurgias/${surgeryId}`, "layout");
  revalidatePath("/agenda");
  revalidatePath("/");
}

/** Cria o checklist antes de agendar, ou traz itens novos do modelo. */
export async function createChecklist(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const id = uuid.safeParse(formData.get("surgery_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ensure_surgery_checklist", { p_surgery: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(id.data);
  const n = Number(data ?? 0);
  return { success: n ? `${n} ${n === 1 ? "item incluído" : "itens incluídos"} do modelo da organização.` : "O checklist já tem todos os itens do modelo." };
}

export async function setChecklistItemStatus(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = itemStatusSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { item_id, surgery_id, status, note } = parsed.data;
  const supabase = await createClient();
  const values: { status: typeof status; note?: string | null } = { status };
  if (status !== "aberto" || note) values.note = note;
  const { data, error } = await supabase
    .from("surgery_checklist_items")
    .update(values)
    .eq("id", item_id)
    .eq("surgery_id", surgery_id)
    .select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(surgery_id);
  return { success: status === "feito" ? "Item feito." : status === "dispensado" ? "Item marcado como não se aplica." : "Item reaberto." };
}

export async function editChecklistItem(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = itemEditSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { item_id, surgery_id, ...values } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("surgery_checklist_items")
    .update(values)
    .eq("id", item_id)
    .eq("surgery_id", surgery_id)
    .select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(surgery_id);
  return { success: "Responsável e prazo salvos." };
}

export async function addChecklistItem(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = customItemSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("surgery_checklist_items").insert(parsed.data);
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(parsed.data.surgery_id);
  return { success: "Item incluído nesta cirurgia." };
}
