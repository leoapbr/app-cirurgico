"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { LATERALITIES, cancelSchema, performSchema, scheduleSchema, toTimestamp } from "@/lib/surgeries";
import { sendCancellationNotices, sendTeamInvites, syncMyCalendarLater } from "./team-invites";

// Toda ação roda com a sessão da pessoa: o RLS e os gatilhos do banco decidem
// quem pode e o que é válido (médico responsável ou secretária "operar").
// Aqui só validamos a entrada e traduzimos as respostas.

const PATH = "/cirurgias";
const STALE = "Alguém alterou esta cirurgia enquanto você editava. Recarregue a página e confira antes de salvar de novo.";
const DENIED = "Você não tem permissão para esta ação.";

const uuid = z.uuid();
const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

function refresh(id: string) {
  revalidatePath(`${PATH}/${id}`, "layout");
  revalidatePath("/agenda");
  revalidatePath("/");
}

/** Update com controle de versão; diferencia "sem permissão" de "alterada por outra pessoa". */
async function versionedUpdate(id: string, version: number, values: Record<string, unknown>): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("surgeries").update(values).eq("id", id).eq("version", version).select("id");
  if (error) return friendlyError(error);
  if (data?.length) return null;
  const { data: exists } = await supabase.from("surgeries").select("version").eq("id", id).maybeSingle();
  return exists ? STALE : DENIED;
}

function readIdVersion(formData: FormData) {
  return z
    .object({ surgery_id: uuid, version: z.coerce.number().int().min(1) })
    .safeParse({ surgery_id: formData.get("surgery_id"), version: formData.get("version") });
}

/** Etapa 1: paciente, médico responsável, convênio e especialidade. Cria o rascunho. */
export async function createSurgery(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(`${PATH}/nova`);
  const parsed = z
    .object({
      patient_id: z.uuid("Escolha a paciente"),
      responsible_doctor_id: z.uuid("Escolha o médico responsável"),
      patient_insurance_id: z.preprocess(emptyToNull, z.uuid().nullable()),
      specialty_id: z.preprocess(emptyToNull, z.uuid().nullable()),
    })
    .safeParse(Object.fromEntries(["patient_id", "responsible_doctor_id", "patient_insurance_id", "specialty_id"].map((k) => [k, formData.get(k) ?? ""])));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("surgeries")
    .insert({ organization_id: ctx.activeOrg.organization_id, ...parsed.data })
    .select("id")
    .single();
  if (error || !data) return { error: friendlyError(error, DENIED) };
  refresh(data.id);
  redirect(`${PATH}/${data.id}/procedimentos?nova=1`);
}

/** Convênio e especialidade (editáveis enquanto a cirurgia está aberta). */
export async function updateSurgeryDetails(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const idv = readIdVersion(formData);
  if (!idv.success) return { error: "Pedido inválido." };
  const parsed = z
    .object({
      patient_insurance_id: z.preprocess(emptyToNull, z.uuid().nullable()),
      specialty_id: z.preprocess(emptyToNull, z.uuid().nullable()),
    })
    .safeParse({ patient_insurance_id: formData.get("patient_insurance_id") ?? "", specialty_id: formData.get("specialty_id") ?? "" });
  if (!parsed.success) return { error: "Dados inválidos." };
  const err = await versionedUpdate(idv.data.surgery_id, idv.data.version, parsed.data);
  if (err) return { error: err };
  refresh(idv.data.surgery_id);
  if (formData.get("next")) redirect(String(formData.get("next")).startsWith(`${PATH}/`) ? String(formData.get("next")) : PATH);
  return { success: "Dados salvos." };
}

/** Etapa 2: inclui procedimento (o banco copia código e descrição do catálogo). */
export async function addSurgeryProcedure(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const parsed = z
    .object({
      surgery_id: uuid,
      procedure_id: z.uuid("Escolha o procedimento"),
      quantity: z.coerce.number().int().min(1, "Quantidade mínima: 1").max(99, "Quantidade máxima: 99"),
      laterality: z.enum(LATERALITIES),
    })
    .safeParse({
      surgery_id: formData.get("surgery_id"),
      procedure_id: formData.get("procedure_id"),
      quantity: formData.get("quantity") ?? 1,
      laterality: formData.get("laterality") ?? "nao_se_aplica",
    });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("surgery_procedures").insert(parsed.data);
  if (error) return { error: error.code === "23505" ? "Este procedimento já está na cirurgia com a mesma lateralidade." : friendlyError(error) };
  refresh(parsed.data.surgery_id);
  return { success: "Procedimento incluído." };
}

export async function updateSurgeryProcedure(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const parsed = z
    .object({
      item_id: uuid,
      surgery_id: uuid,
      quantity: z.coerce.number().int().min(1).max(99),
      laterality: z.enum(LATERALITIES),
    })
    .safeParse({
      item_id: formData.get("item_id"),
      surgery_id: formData.get("surgery_id"),
      quantity: formData.get("quantity"),
      laterality: formData.get("laterality"),
    });
  if (!parsed.success) return { error: "Quantidade ou lateralidade inválida." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("surgery_procedures")
    .update({ quantity: parsed.data.quantity, laterality: parsed.data.laterality })
    .eq("id", parsed.data.item_id)
    .select("id");
  if (error || !data?.length) return { error: error?.code === "23505" ? "Já existe este procedimento com a mesma lateralidade." : friendlyError(error, DENIED) };
  refresh(parsed.data.surgery_id);
  return { success: "Salvo." };
}

export async function setPrimaryProcedure(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const item = uuid.safeParse(formData.get("item_id"));
  const surgery = uuid.safeParse(formData.get("surgery_id"));
  if (!item.success || !surgery.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("surgery_procedures").update({ is_primary: true }).eq("id", item.data).select("id");
  if (error || !data?.length) return { error: friendlyError(error, DENIED) };
  refresh(surgery.data);
  return { success: "Principal definido." };
}

export async function removeSurgeryProcedure(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const item = uuid.safeParse(formData.get("item_id"));
  const surgery = uuid.safeParse(formData.get("surgery_id"));
  if (!item.success || !surgery.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("surgery_procedures").delete().eq("id", item.data).select("id");
  if (error || !data?.length) return { error: friendlyError(error, DENIED) };
  refresh(surgery.data);
  return { success: "Removido." };
}

/** Etapa 3: hospital, data/hora, duração e observações. Em cirurgia agendada, é reagendar. */
export async function saveSchedule(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const idv = readIdVersion(formData);
  if (!idv.success) return { error: "Pedido inválido." };
  const parsed = scheduleSchema.safeParse({
    hospital_id: formData.get("hospital_id") ?? "",
    date: formData.get("date") ?? "",
    time: formData.get("time") ?? "",
    duration_minutes: formData.get("duration_minutes") ?? 120,
    admin_notes: formData.get("admin_notes") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data: before } = await supabase.from("surgeries").select("status, scheduled_start, hospital_id").eq("id", idv.data.surgery_id).maybeSingle();
  const err = await versionedUpdate(idv.data.surgery_id, idv.data.version, parsed.data);
  if (err) return { error: err };
  // Reagendou (data ou hospital): a equipe recebe o convite de novo para reconfirmar.
  const prev = before as { status: string; scheduled_start: string | null; hospital_id: string | null } | null;
  let note = "Hospital e horário salvos.";
  if (
    prev?.status === "agendada" &&
    (prev.hospital_id !== parsed.data.hospital_id ||
      (prev.scheduled_start && parsed.data.scheduled_start && new Date(prev.scheduled_start).getTime() !== new Date(parsed.data.scheduled_start).getTime()))
  ) {
    const run = await sendTeamInvites(supabase, idv.data.surgery_id, "pendentes");
    if (run.sent) note = `Reagendada. ${run.sent === 1 ? "1 profissional recebeu" : `${run.sent} profissionais receberam`} o pedido de reconfirmação.`;
    await syncMyCalendarLater(ctx.userId);
  }
  refresh(idv.data.surgery_id);
  const next = String(formData.get("next") ?? "");
  if (next.startsWith(`${PATH}/`)) redirect(next);
  return { success: note };
}

/** Etapa 4: confirma o agendamento (o banco confere hospital, data futura e procedimento). */
export async function scheduleSurgery(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const idv = readIdVersion(formData);
  if (!idv.success) return { error: "Pedido inválido." };
  const err = await versionedUpdate(idv.data.surgery_id, idv.data.version, { status: "agendada" });
  if (err) return { error: err };
  // Os convites da equipe montada no rascunho saem agora.
  await sendTeamInvites(await createClient(), idv.data.surgery_id, "novos");
  await syncMyCalendarLater(ctx.userId);
  refresh(idv.data.surgery_id);
  redirect(`${PATH}/${idv.data.surgery_id}?agendada=1`);
}

/**
 * Cancela com motivo, nota justificativa e previsão de nova data (opcional).
 * A secretária cancela sem aprovação; o médico responsável e a equipe avisada
 * recebem o aviso com a nota e a previsão (S2). O e-mail não leva dado da paciente.
 */
export async function cancelSurgery(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const idv = readIdVersion(formData);
  if (!idv.success) return { error: "Pedido inválido." };
  const parsed = cancelSchema.safeParse({
    cancel_reason: formData.get("cancel_reason") ?? "",
    cancel_note: formData.get("cancel_note") ?? "",
    expected_new_date: formData.get("expected_new_date") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const err = await versionedUpdate(idv.data.surgery_id, idv.data.version, { status: "cancelada", ...parsed.data });
  if (err) return { error: err };

  await sendCancellationNotices(await createClient(), idv.data.surgery_id, { id: ctx.userId, name: ctx.profile.full_name ?? ctx.email });
  await syncMyCalendarLater(ctx.userId);
  refresh(idv.data.surgery_id);
  return { success: "Cirurgia cancelada. O histórico guarda o motivo e a nota." };
}

/** Registro simples da realização (data efetiva), só depois do horário marcado. */
export async function performSurgery(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const idv = readIdVersion(formData);
  if (!idv.success) return { error: "Pedido inválido." };
  const parsed = performSchema.safeParse({
    date: formData.get("date") ?? "",
    time: formData.get("time") ?? "",
    performed_note: formData.get("performed_note") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const err = await versionedUpdate(idv.data.surgery_id, idv.data.version, {
    status: "realizada",
    performed_at: toTimestamp(parsed.data.date, parsed.data.time),
    performed_note: parsed.data.performed_note,
  });
  if (err) return { error: err };
  await syncMyCalendarLater(ctx.userId);
  refresh(idv.data.surgery_id);
  return { success: "Realização registrada." };
}

/** Descartar rascunho (só rascunho pode ser apagado; o resto se cancela). */
export async function discardDraft(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const id = uuid.safeParse(formData.get("surgery_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  // Arquivos dos documentos saem do Storage antes (a tabela apaga em cascata).
  const { data: docs } = await supabase.from("documents").select("storage_key").eq("surgery_id", id.data);
  const keys = ((docs as { storage_key: string }[] | null) ?? []).map((d) => d.storage_key);
  const { data, error } = await supabase.from("surgeries").delete().eq("id", id.data).eq("status", "rascunho").select("id");
  if (!error && data?.length && keys.length) await supabase.storage.from("documentos").remove(keys);
  if (error || !data?.length) return { error: friendlyError(error, DENIED) };
  revalidatePath("/agenda");
  revalidatePath("/");
  redirect("/agenda?descartado=1");
}
