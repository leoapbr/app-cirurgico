"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { templateItemSchema } from "@/lib/checklist";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Modelo do checklist da organização. Quem configura: médico ou admin com MFA
// (decisão S11); o banco confere.

const DENIED = "Só médico ou administrador (com verificação em duas etapas) altera o modelo.";

export async function saveTemplateItem(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg("/configuracoes/checklist");
  const parsed = templateItemSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { id, ...values } = parsed.data;
  const supabase = await createClient();
  if (id) {
    const { data, error } = await supabase.from("checklist_template_items").update(values).eq("id", id).select("id");
    if (error) return { error: friendlyError(error, DENIED) };
    if (!data?.length) return { error: DENIED };
  } else {
    const { error } = await supabase
      .from("checklist_template_items")
      .insert({ ...values, organization_id: ctx.activeOrg.organization_id });
    if (error) return { error: friendlyError(error, DENIED) };
  }
  revalidatePath("/configuracoes/checklist");
  return { success: id ? "Item do modelo salvo. Vale para os checklists criados daqui em diante." : "Item incluído no modelo." };
}

export async function setTemplateItemActive(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/configuracoes/checklist");
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: "Pedido inválido." };
  const active = formData.get("active") === "1";
  const supabase = await createClient();
  const { data, error } = await supabase.from("checklist_template_items").update({ active }).eq("id", id.data).select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  revalidatePath("/configuracoes/checklist");
  return { success: active ? "Item reativado." : "Item desativado." };
}
