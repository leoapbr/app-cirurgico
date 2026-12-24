"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { dischargeSchema, taskSchema, taskStatusSchema } from "@/lib/followup";
import { friendlyError, type FormState } from "@/lib/form-state";
import { siteUrl } from "@/lib/site-url";
import { toTimestamp } from "@/lib/surgeries";
import { createClient } from "@/lib/supabase/server";

// Pós-alta da cirurgia. O banco decide quem pode (quem opera a cirurgia),
// agenda a pesquisa, carimba quem viu e quem resolveu e registra o histórico.

const uuid = z.uuid();
const DENIED = "Você não tem permissão para esta ação.";

function refresh(surgeryId?: string) {
  if (surgeryId) revalidatePath(`/cirurgias/${surgeryId}`, "layout");
  revalidatePath("/acompanhamento");
  revalidatePath("/");
}

const SURVEY_RESULT: Record<string, string> = {
  agendada: "Alta registrada. A pesquisa sai no dia seguinte à alta, às 9h.",
  enviada: "Alta registrada. A pesquisa já tinha sido enviada e continua valendo.",
  respondida: "Alta corrigida. A pesquisa já foi respondida.",
  sem_pesquisa: "Alta registrada. Não há pesquisa: o envio do questionário está desativado ou a cirurgia não tem paciente vinculada.",
};

export async function recordDischarge(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = dischargeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { surgery_id, date, time, note } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_discharge", { p_surgery: surgery_id, p_at: toTimestamp(date, time), p_note: note });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(surgery_id);
  return { success: SURVEY_RESULT[String(data)] ?? "Alta registrada." };
}

const SEND_RESULT: Record<string, string> = {
  enviada: "Pesquisa enviada (simulada no sandbox). O link vale 7 dias.",
  sem_contato: "A paciente continua sem e-mail ou telefone no cadastro.",
  bloqueada: "A paciente pediu para não receber a pesquisa.",
};

export async function sendSurveyNow(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const id = uuid.safeParse(formData.get("surgery_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("send_survey_now", { p_surgery: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(id.data);
  const status = String(data);
  return status === "enviada" ? { success: SEND_RESULT.enviada } : { error: SEND_RESULT[status] ?? "A pesquisa não saiu." };
}

/** Link da pesquisa para mandar à paciente enquanto o envio é simulado. */
export async function revealSurveyLink(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const id = uuid.safeParse(formData.get("surgery_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("survey_link_token", { p_surgery: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data) return { error: "Não há link ativo: a pesquisa não está aguardando resposta." };
  const link = `${await siteUrl()}/pesquisa/${data}`;
  return { success: "Link da pesquisa (só a paciente deve recebê-lo):", data: { link } };
}

export async function setSurveyOptOut(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const patient = uuid.safeParse(formData.get("patient_id"));
  const surgery = uuid.safeParse(formData.get("surgery_id"));
  if (!patient.success || !surgery.success) return { error: "Pedido inválido." };
  const optOut = formData.get("opt_out") === "1";
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_survey_opt_out", { p_patient: patient.data, p_opt_out: optOut });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(surgery.data);
  return { success: optOut ? "A paciente não receberá a pesquisa pós-alta." : "A paciente volta a receber a pesquisa pós-alta." };
}

export async function markAlertSeen(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const id = uuid.safeParse(formData.get("alert_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_alert_seen", { p_alert: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(String(formData.get("surgery_id") ?? "") || undefined);
  return { success: "Marcado como visto." };
}

export async function resolveAlert(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const id = uuid.safeParse(formData.get("alert_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const note = String(formData.get("note") ?? "").trim();
  if (note.length < 3) return { error: "Conte o que foi feito (ao menos 3 caracteres)." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_alert", { p_alert: id.data, p_note: note.slice(0, 500) });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(String(formData.get("surgery_id") ?? "") || undefined);
  return { success: "Alerta resolvido." };
}

export async function createTask(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = taskSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("followup_tasks").insert(parsed.data);
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(parsed.data.surgery_id);
  return { success: "Tarefa criada." };
}

export async function setTaskStatus(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/");
  const parsed = taskStatusSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { task_id, surgery_id, status, note } = parsed.data;
  const supabase = await createClient();
  const values: { status: typeof status; note?: string | null } = { status };
  if (note) values.note = note;
  const { data, error } = await supabase.from("followup_tasks").update(values).eq("id", task_id).eq("surgery_id", surgery_id).select("id");
  if (error) return { error: friendlyError(error, DENIED) };
  if (!data?.length) return { error: DENIED };
  refresh(surgery_id);
  return { success: status === "concluida" ? "Tarefa concluída." : status === "cancelada" ? "Tarefa cancelada." : "Tarefa reaberta." };
}
