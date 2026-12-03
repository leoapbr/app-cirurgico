"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin, requireContext, requireOrg } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Comunicação (fatia G). Envio, opt-out e tentativas ficam no banco; aqui só
// as ações da pessoa: reenviar, cancelar, marcar como lido e preferências.

const uuid = z.uuid();
const DENIED = "Você não tem permissão para esta ação.";

function refresh(surgeryId?: string | null) {
  revalidatePath("/comunicacao");
  revalidatePath("/avisos");
  if (surgeryId) revalidatePath(`/cirurgias/${surgeryId}`, "layout");
}

export async function retryNotification(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/comunicacao");
  const id = uuid.safeParse(formData.get("id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("retry_notification", { p_id: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(formData.get("surgery_id") as string | null);
  return { success: data === "sandbox" ? "Reenviado (simulado no sandbox)." : data === "pendente" ? "O provedor recusou de novo; nova tentativa em alguns minutos." : "Reenvio processado." };
}

export async function cancelNotification(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/comunicacao");
  const id = uuid.safeParse(formData.get("id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_notification", { p_id: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(formData.get("surgery_id") as string | null);
  return { success: "Aviso cancelado." };
}

export async function markAllRead(): Promise<FormState> {
  await requireContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_notifications_read", {});
  if (error) return { error: friendlyError(error) };
  revalidatePath("/", "layout");
  return { success: "Tudo marcado como lido." };
}

export async function savePreferences(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireContext();
  const supabase = await createClient();
  const values = {
    user_id: ctx.userId,
    email_reminders: formData.get("email_reminders") === "on",
    whatsapp_reminders: formData.get("whatsapp_reminders") === "on",
  };
  const { error } = await supabase.from("notification_preferences").upsert(values, { onConflict: "user_id" });
  if (error) return { error: friendlyError(error) };
  revalidatePath("/conta");
  return { success: values.email_reminders ? "Preferências salvas." : "Preferências salvas. Você não recebe mais lembretes por e-mail; avisos de convite, cancelamento e confirmação continuam." };
}

export async function updateReminderDays(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireAdmin("/configuracoes");
  const days = z.coerce.number().int().min(0).max(30).safeParse(formData.get("reminder_days"));
  if (!days.success) return { error: "Use de 0 a 30 dias." };
  const supabase = await createClient();
  const { data: org } = await supabase.from("organizations").select("settings").eq("id", ctx.activeOrg.organization_id).maybeSingle();
  const settings = { ...((org as { settings: Record<string, unknown> } | null)?.settings ?? {}), reminder_days: days.data };
  const { data, error } = await supabase.from("organizations").update({ settings }).eq("id", ctx.activeOrg.organization_id).select("id");
  if (error || !data?.length) return { error: friendlyError(error, DENIED) };
  revalidatePath("/configuracoes");
  return { success: days.data === 0 ? "Lembrete antecipado desligado. Os de 1 dia antes e do dia continuam." : `A equipe recebe o primeiro lembrete ${days.data} dias antes.` };
}
