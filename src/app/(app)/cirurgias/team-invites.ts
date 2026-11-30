import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { syncCalendar } from "@/lib/google/sync";
import { notify } from "@/lib/notify";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site-url";
import { formatDateTimeSP } from "@/lib/surgeries";
import { inviteEmail, type TeamRole } from "@/lib/team";
import { newInviteToken } from "@/lib/tokens";

type SurgeryInfo = {
  id: string;
  organization_id: string;
  code: string;
  status: string;
  scheduled_start: string | null;
  responsible_doctor_id: string;
  hospital: { name: string; unit: string | null; city: string | null } | null;
  organization: { name: string } | null;
  doctor: { full_name: string | null; email: string } | null;
};

async function loadInfo(supabase: SupabaseClient, surgeryId: string) {
  const { data } = await supabase
    .from("surgeries")
    .select(
      `id, organization_id, code, status, scheduled_start, responsible_doctor_id,
       hospital:hospitals(name, unit, city), organization:organizations(name),
       doctor:profiles!surgeries_responsible_doctor_id_fkey(full_name, email)`,
    )
    .eq("id", surgeryId)
    .maybeSingle();
  return data as unknown as SurgeryInfo | null;
}

const hospitalLabel = (h: SurgeryInfo["hospital"]) => (h ? [h.name, h.unit, h.city].filter(Boolean).join(" · ") : "a definir");

export type InviteRun = { sent: number; failed: number; links: { name: string; link: string }[] };

/**
 * Envia convites da equipe por e-mail. which:
 *   "novos"      só quem ainda não recebeu (ao agendar);
 *   "pendentes"  todos os pendentes (depois de reagendar: data ou hospital mudou);
 *   um id        uma pessoa (reenviar, com nova data limite opcional).
 * Cada envio gera token novo (o anterior deixa de valer) e o aviso é idempotente.
 */
export async function sendTeamInvites(
  supabase: SupabaseClient,
  surgeryId: string,
  which: "novos" | "pendentes" | { member: string; expiresAt?: string | null },
): Promise<InviteRun> {
  const run: InviteRun = { sent: 0, failed: 0, links: [] };
  const s = await loadInfo(supabase, surgeryId);
  if (!s || s.status !== "agendada" || !s.scheduled_start) return run;

  let query = supabase
    .from("surgery_team")
    .select("id, role, invited_at, reconfirm, professional:professionals(full_name, email)")
    .eq("surgery_id", surgeryId)
    .eq("status", "pendente");
  if (typeof which === "object") query = query.eq("id", which.member);
  else if (which === "novos") query = query.is("invited_at", null);
  const { data } = await query;
  const rows = (data as unknown as { id: string; role: TeamRole; reconfirm: boolean; professional: { full_name: string; email: string | null } | null }[] | null) ?? [];

  const base = await siteUrl();
  for (const m of rows) {
    if (!m.professional?.email) continue;
    const { token, hash } = newInviteToken();
    const { data: issued, error } = await supabase.rpc("issue_team_invite", {
      p_member: m.id,
      p_token_hash: hash,
      p_expires_at: typeof which === "object" ? (which.expiresAt ?? null) : null,
    });
    const row = (issued as { email: string; expires_at: string }[] | null)?.[0];
    if (error || !row) {
      if (typeof which === "object") throw new Error(error?.message ?? "Não foi possível enviar o convite");
      run.failed += 1;
      continue;
    }
    const link = `${base}/equipe/${token}`;
    const mail = inviteEmail({
      professionalName: m.professional.full_name,
      role: m.role,
      organization: s.organization?.name ?? "Organização",
      doctor: s.doctor?.full_name ?? s.doctor?.email ?? "Médico responsável",
      when: formatDateTimeSP(s.scheduled_start),
      hospital: hospitalLabel(s.hospital),
      link,
      expires: formatDateTimeSP(row.expires_at),
      reconfirm: m.reconfirm,
    });
    const result = await notify(supabase, {
      organizationId: s.organization_id,
      surgeryId,
      to: row.email,
      template: m.reconfirm ? "convite_reconfirmar" : "convite_equipe",
      key: `convite:${m.id}:${hash.slice(0, 24)}`,
      ...mail,
    });
    if (result === "falhou") run.failed += 1;
    else run.sent += 1;
    run.links.push({ name: m.professional.full_name, link });
  }
  return run;
}

/** Aviso de cancelamento para o médico (se não foi ele) e para a equipe ativa. Sem dado da paciente. */
export async function sendCancellationNotices(supabase: SupabaseClient, surgeryId: string, actor: { id: string; name: string }) {
  const s = await loadInfo(supabase, surgeryId);
  if (!s) return;
  const { data: full } = await supabase
    .from("surgeries")
    .select("cancel_reason, cancel_note, expected_new_date")
    .eq("id", surgeryId)
    .maybeSingle();
  const c = full as { cancel_note: string | null; expected_new_date: string | null } | null;
  const base = await siteUrl();
  const when = s.scheduled_start ? formatDateTimeSP(s.scheduled_start) : "data a definir";
  const expected = c?.expected_new_date ? c.expected_new_date.split("-").reverse().join("/") : null;
  const body = (link: string) =>
    [
      `A cirurgia ${s.code} de ${when} (${hospitalLabel(s.hospital)}) foi cancelada por ${actor.name}.`,
      "",
      `Nota justificativa: ${c?.cancel_note ?? "—"}`,
      expected ? `Previsão de nova data: ${expected}` : "Sem previsão de nova data por enquanto.",
      "",
      `Mais detalhes (exige login): ${link}`,
    ].join("\n");

  if (s.responsible_doctor_id !== actor.id && s.doctor?.email) {
    await notify(supabase, {
      organizationId: s.organization_id,
      surgeryId,
      to: s.doctor.email,
      template: "cancelamento",
      key: `cancelamento:${surgeryId}:medico`,
      subject: `Cirurgia ${s.code} cancelada`,
      text: body(`${base}/cirurgias/${surgeryId}`),
    });
  }
  const { data: team } = await supabase
    .from("surgery_team")
    .select("id, email, invited_at, status, response_channel, professional:professionals(user_id)")
    .eq("surgery_id", surgeryId)
    .in("status", ["pendente", "aceito"]);
  for (const m of (team as unknown as { id: string; email: string | null; invited_at: string | null; status: string; response_channel: string | null; professional: { user_id: string | null } | null }[] | null) ?? []) {
    // Só quem chegou a ser avisado; o responsável já recebeu acima (ou foi quem cancelou).
    if (!m.email || (!m.invited_at && m.status !== "aceito") || m.response_channel === "automatico") continue;
    if (m.professional?.user_id === s.responsible_doctor_id) continue;
    await notify(supabase, {
      organizationId: s.organization_id,
      surgeryId,
      to: m.email,
      template: "cancelamento",
      key: `cancelamento:${surgeryId}:${m.id}`,
      subject: `Cirurgia de ${when} cancelada`,
      text: body(`${base}/minhas-participacoes`),
    });
  }
}

/** Depois de mexer na agenda, atualiza o Google de quem fez a ação (os outros, na próxima visita). */
export async function syncMyCalendarLater(userId: string) {
  const supabase = await createClient();
  const base = await siteUrl();
  after(() => syncCalendar(supabase, userId, base).catch(() => undefined));
}
