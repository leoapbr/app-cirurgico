"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { isMailSandbox } from "@/lib/mail";
import { createClient } from "@/lib/supabase/server";
import { toTimestamp } from "@/lib/surgeries";
import { addMemberSchema, ignoreConflictSchema, manualResponseSchema, responseNoteSchema } from "@/lib/team";
import { sendTeamInvites, syncMyCalendarLater } from "./team-invites";

// Montagem da equipe. Quem pode e o que vale é decidido pelo banco (funções
// add_team_member, issue_team_invite etc. com a sessão da pessoa).

const uuid = z.uuid();
const DENIED = "Você não tem permissão para esta ação.";

function refresh(surgeryId: string) {
  revalidatePath(`/cirurgias/${surgeryId}`, "layout");
  revalidatePath("/agenda");
  revalidatePath("/");
}

async function surgeryStatus(surgeryId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("surgeries").select("status").eq("id", surgeryId).maybeSingle();
  return (data as { status: string } | null)?.status ?? null;
}

export async function addTeamMember(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const parsed = addMemberSchema.safeParse({
    surgery_id: formData.get("surgery_id"),
    professional_id: formData.get("professional_id"),
    role: formData.get("role"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_team_member", {
    p_surgery: parsed.data.surgery_id,
    p_professional: parsed.data.professional_id,
    p_role: parsed.data.role,
  });
  if (error) return { error: friendlyError(error, DENIED) };
  // Cirurgia já agendada: o convite sai na hora.
  let note = "Incluído na equipe. O convite sai quando a cirurgia for agendada.";
  if ((await surgeryStatus(parsed.data.surgery_id)) === "agendada") {
    const run = await sendTeamInvites(supabase, parsed.data.surgery_id, "novos");
    note = run.sent
      ? isMailSandbox()
        ? "Incluído. Modo demonstração: nenhum e-mail saiu; use “Reenviar convite” para copiar o link."
        : "Incluído e convite enviado por e-mail."
      : "Incluído na equipe.";
  }
  refresh(parsed.data.surgery_id);
  return { success: note };
}

export async function addResponsibleToTeam(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const id = uuid.safeParse(formData.get("surgery_id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_responsible_to_team", { p_surgery: id.data });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(id.data);
  return { success: "Médico responsável incluído como cirurgião principal." };
}

/** Reenvia (gera link novo). Com data limite, prorroga até ela (S14). */
export async function resendTeamInvite(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const member = uuid.safeParse(formData.get("member_id"));
  const surgery = uuid.safeParse(formData.get("surgery_id"));
  if (!member.success || !surgery.success) return { error: "Pedido inválido." };
  const date = String(formData.get("expires_date") ?? "");
  const expiresAt = /^\d{4}-\d{2}-\d{2}$/.test(date) ? toTimestamp(date, "23:59") : null;
  const supabase = await createClient();
  try {
    const run = await sendTeamInvites(supabase, surgery.data, { member: member.data, expiresAt });
    if (!run.links.length) return { error: "Este convite não pode ser enviado (precisa estar pendente, com e-mail e a cirurgia agendada)." };
    if (isMailSandbox()) {
      // Sem revalidar: a página seria redesenhada e o link sumiria antes de ser copiado.
      // A tela atualiza quando a pessoa clica em "Concluir".
      return { success: "Link novo gerado. Modo demonstração: nenhum e-mail saiu; copie o link abaixo.", data: { link: run.links[0].link } };
    }
    refresh(surgery.data);
    return run.failed ? { error: "O link foi gerado, mas o e-mail falhou. Tente de novo." } : { success: "Convite reenviado. O link anterior deixou de valer." };
  } catch (err) {
    return { error: friendlyError(err as { message?: string }, DENIED) };
  }
}

/** Envia os convites que ainda não saíram (ex.: incluídos no rascunho). */
export async function sendPendingInvites(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const surgery = uuid.safeParse(formData.get("surgery_id"));
  if (!surgery.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const run = await sendTeamInvites(supabase, surgery.data, "novos");
  refresh(surgery.data);
  if (!run.sent && !run.failed) return { success: "Nenhum convite para enviar." };
  return run.failed
    ? { error: `${run.sent} enviados e ${run.failed} com falha. Tente de novo.` }
    : { success: `${run.sent} ${run.sent === 1 ? "convite enviado" : "convites enviados"}.` };
}

export async function removeTeamMember(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const member = uuid.safeParse(formData.get("member_id"));
  const surgery = uuid.safeParse(formData.get("surgery_id"));
  if (!member.success || !surgery.success) return { error: "Pedido inválido." };
  const reason = responseNoteSchema.safeParse(formData.get("reason") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_team_member", { p_member: member.data, p_reason: reason.success ? reason.data : null });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(surgery.data);
  return { success: "Removido da equipe. O link do convite deixou de valer." };
}

export async function replaceTeamMember(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const parsed = z
    .object({ member_id: uuid, surgery_id: uuid, professional_id: z.uuid("Escolha quem entra no lugar") })
    .safeParse({ member_id: formData.get("member_id"), surgery_id: formData.get("surgery_id"), professional_id: formData.get("professional_id") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const reason = responseNoteSchema.safeParse(formData.get("reason") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.rpc("replace_team_member", {
    p_member: parsed.data.member_id,
    p_professional: parsed.data.professional_id,
    p_reason: reason.success ? reason.data : null,
  });
  if (error) return { error: friendlyError(error, DENIED) };
  if ((await surgeryStatus(parsed.data.surgery_id)) === "agendada") await sendTeamInvites(supabase, parsed.data.surgery_id, "novos");
  refresh(parsed.data.surgery_id);
  return { success: "Substituído. O convite foi para o novo profissional." };
}

/** Confirmação ou recusa que chegou por telefone, WhatsApp etc. */
export async function recordTeamResponse(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg("/agenda");
  const parsed = manualResponseSchema.safeParse({
    member_id: formData.get("member_id"),
    surgery_id: formData.get("surgery_id"),
    accept: formData.get("accept"),
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_team_response", {
    p_member: parsed.data.member_id,
    p_accept: parsed.data.accept === "sim",
    p_note: parsed.data.note,
  });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(parsed.data.surgery_id);
  await syncMyCalendarLater(ctx.userId);
  return { success: parsed.data.accept === "sim" ? "Confirmação registrada." : "Recusa registrada." };
}

export async function ignoreConflict(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const parsed = ignoreConflictSchema.safeParse({
    surgery_id: formData.get("surgery_id"),
    user_id: formData.get("user_id"),
    reason: formData.get("reason") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.rpc("ignore_team_conflict", {
    p_surgery: parsed.data.surgery_id,
    p_user: parsed.data.user_id,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: friendlyError(error, DENIED) };
  refresh(parsed.data.surgery_id);
  return { success: "Conflito marcado como ignorado, com o motivo no histórico." };
}
