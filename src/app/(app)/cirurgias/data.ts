import "server-only";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppContext, Membership } from "@/lib/auth/dal";
import { patientDoctorOptions, type DoctorOption } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Authorization, AuthorizationItem, AuthSubstatus, DocumentKind } from "@/lib/authorizations";
import type { ChecklistItem, ChecklistStatus } from "@/lib/checklist";
import type { FollowupAlert, FollowupTask, PatientSurvey } from "@/lib/followup";
import type { BillingGlosa, BillingPayment, Honorarium, HonorariumPayout, SurgeryBilling } from "@/lib/finance";
import type { Surgery, SurgeryProcedure } from "@/lib/surgeries";
import type { ConflictStatus, TeamMember, TeamRole, TeamStatus } from "@/lib/team";

export type SurgeryBundle = {
  surgery: Surgery;
  patient: { id: string; full_name: string; social_name: string | null; birth_date: string; active: boolean; responsible_doctor_id: string } | null;
  hospital: { id: string; name: string; unit: string | null; city: string | null; state: string | null } | null;
  insurance: { id: string; card_number: string; valid_until: string | null; plan: { name: string; payer: { name: string } | null } | null } | null;
  specialty: { id: string; name: string } | null;
  procedures: SurgeryProcedure[];
  doctorName: string;
  doctors: DoctorOption[];
  canWrite: boolean;
  /** Subestado de autorização calculado no banco. */
  authStatus: AuthSubstatus | null;
  /** Subestado do checklist calculado no banco ("concluido" = pronta). */
  checklistStatus: ChecklistStatus | null;
  supabase: SupabaseClient;
};

/**
 * Carrega a cirurgia com o que as telas precisam. O RLS decide se a pessoa vê;
 * "pode escrever" vem da mesma regra do banco (médico ou delegação "operar").
 */
export async function loadSurgery(ctx: AppContext & { activeOrg: Membership }, id: string): Promise<SurgeryBundle> {
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const { data } = await supabase
    .from("surgeries")
    .select(
      `*, authorization_status, checklist_status, patient:patients(id, full_name, social_name, birth_date, active, responsible_doctor_id),
       hospital:hospitals(id, name, unit, city, state),
       insurance:patient_insurances(id, card_number, valid_until, plan:payer_plans(name, payer:payers(name))),
       specialty:specialties(id, name),
       doctor:profiles!surgeries_responsible_doctor_id_fkey(full_name, email)`,
    )
    .eq("id", id)
    .maybeSingle();
  const row = data as unknown as
    | (Surgery & {
        patient: SurgeryBundle["patient"];
        hospital: SurgeryBundle["hospital"];
        insurance: SurgeryBundle["insurance"];
        specialty: SurgeryBundle["specialty"];
        doctor: { full_name: string | null; email: string } | null;
        authorization_status: AuthSubstatus | null;
        checklist_status: ChecklistStatus | null;
      })
    | null;
  if (!row || row.organization_id !== ctx.activeOrg.organization_id) notFound();

  const [{ data: procs }, doctors] = await Promise.all([
    supabase
      .from("surgery_procedures")
      .select("id, procedure_id, code, description, catalog_label, quantity, is_primary, laterality, created_at")
      .eq("surgery_id", id)
      .order("is_primary", { ascending: false })
      .order("created_at"),
    patientDoctorOptions(ctx, supabase),
  ]);
  const { patient, hospital, insurance, specialty, doctor, authorization_status, checklist_status, ...surgery } = row;
  return {
    surgery: surgery as Surgery,
    patient,
    hospital,
    insurance,
    specialty,
    procedures: (procs as SurgeryProcedure[] | null) ?? [],
    doctorName: doctor?.full_name ?? doctor?.email ?? "Médico",
    doctors,
    canWrite: doctors.some((d) => d.doctor_id === surgery.responsible_doctor_id && d.can_write),
    authStatus: authorization_status,
    checklistStatus: checklist_status,
    supabase,
  };
}

export type Warning = { kind: "mesmo_dia_paciente" | "paciente_outro_medico" | "horario_medico"; surgery_code: string | null; starts_at: string | null };

/** Alertas de duplicidade e choque de horário (não bloqueiam, P5). */
export async function loadWarnings(b: SurgeryBundle): Promise<Warning[]> {
  if (!b.surgery.scheduled_start || !["rascunho", "agendada"].includes(b.surgery.status)) return [];
  const { data } = await b.supabase.rpc("surgery_warnings", {
    p_org: b.surgery.organization_id,
    p_patient: b.surgery.patient_id,
    p_doctor: b.surgery.responsible_doctor_id,
    p_start: b.surgery.scheduled_start,
    p_duration: b.surgery.duration_minutes,
    p_exclude: b.surgery.id,
  });
  return (data as Warning[] | null) ?? [];
}

export type TeamBundle = {
  members: TeamMember[];
  teamStatus: TeamStatus | null;
  conflictStatus: ConflictStatus | null;
  required: TeamRole[];
  conflicts: Conflict[];
  directory: { id: string; full_name: string; default_role: TeamRole; email: string | null; user_id: string | null }[];
  responsibleInTeam: boolean;
};

export type Conflict = {
  subject_user_id: string;
  person_name: string;
  role: string;
  starts_at: string;
  ends_at: string;
  ignored: boolean;
  ignore_reason: string | null;
};

/** Equipe, subestados calculados no banco, conflitos e o diretório para incluir alguém. */
export async function loadTeam(b: SurgeryBundle): Promise<TeamBundle> {
  const s = b.surgery;
  const [{ data: rows }, { data: sub }, { data: req }, { data: conf }, { data: dir }] = await Promise.all([
    b.supabase
      .from("surgery_team")
      .select(
        "id, professional_id, role, status, email, invited_at, expires_at, responded_at, response_channel, response_note, reconfirm, replaces_id, closed_reason, created_at, professional:professionals(full_name, email, phone, user_id)",
      )
      .eq("surgery_id", s.id)
      .order("created_at"),
    b.supabase.from("surgeries").select("team_status, conflict_status").eq("id", s.id).maybeSingle(),
    b.supabase.rpc("org_required_team_roles", { p_org: s.organization_id }),
    b.supabase.rpc("team_conflicts", { p_surgery: s.id }),
    b.supabase
      .from("professionals")
      .select("id, full_name, default_role, email, user_id")
      .eq("organization_id", s.organization_id)
      .eq("active", true)
      .order("full_name")
      .limit(500),
  ]);
  const members = (rows as unknown as TeamMember[] | null) ?? [];
  const subs = sub as { team_status: TeamStatus | null; conflict_status: ConflictStatus | null } | null;
  return {
    members,
    teamStatus: subs?.team_status ?? null,
    conflictStatus: subs?.conflict_status ?? null,
    required: (req as TeamRole[] | null) ?? [],
    conflicts: (conf as Conflict[] | null) ?? [],
    directory: (dir as TeamBundle["directory"] | null) ?? [],
    responsibleInTeam: members.some(
      (m) => m.professional?.user_id === s.responsible_doctor_id && ["pendente", "aceito", "recusado"].includes(m.status),
    ),
  };
}

export type SurgeryDocument = {
  id: string;
  authorization_id: string | null;
  kind: DocumentKind;
  name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
  created_by: string | null;
};

export type AuthorizationBundle = {
  active: Authorization | null;
  history: Authorization[];
  items: Map<string, AuthorizationItem[]>;
  documents: SurgeryDocument[];
};

/** Autorização ativa, histórico de solicitações, itens e documentos da cirurgia. */
export async function loadAuthorization(b: SurgeryBundle): Promise<AuthorizationBundle> {
  const id = b.surgery.id;
  const [{ data: auths }, { data: items }, { data: docs }] = await Promise.all([
    b.supabase
      .from("authorizations")
      .select("id, surgery_id, payer_label, status, protocol, password, requested_on, responded_on, valid_until, notes, active, closed_at, created_at")
      .eq("surgery_id", id)
      .order("created_at", { ascending: false }),
    b.supabase
      .from("authorization_items")
      .select("id, authorization_id, surgery_procedure_id, code, description, requested_quantity, authorized_code, authorized_quantity, created_at")
      .eq("surgery_id", id)
      .order("created_at"),
    b.supabase
      .from("documents")
      .select("id, authorization_id, kind, name, mime_type, size_bytes, created_at, created_by")
      .eq("surgery_id", id)
      .order("created_at", { ascending: false }),
  ]);
  const all = (auths as Authorization[] | null) ?? [];
  const byAuth = new Map<string, AuthorizationItem[]>();
  for (const i of (items as (AuthorizationItem & { authorization_id: string })[] | null) ?? []) {
    byAuth.set(i.authorization_id, [...(byAuth.get(i.authorization_id) ?? []), i]);
  }
  return {
    active: all.find((a) => a.active) ?? null,
    history: all.filter((a) => !a.active),
    items: byAuth,
    documents: (docs as SurgeryDocument[] | null) ?? [],
  };
}

export type ChecklistBundle = {
  items: ChecklistItem[];
  people: { id: string; name: string; roles: string[] }[];
};

/** Itens do checklist (estado efetivo e prazo calculados no banco) e quem pode ser responsável. */
export async function loadChecklist(b: SurgeryBundle): Promise<ChecklistBundle> {
  const [{ data: rows }, { data: members }] = await Promise.all([
    b.supabase.rpc("surgery_checklist", { p_surgery: b.surgery.id }),
    b.supabase
      .from("memberships")
      .select("user_id, roles, profile:profiles!memberships_user_id_fkey(full_name, email)")
      .eq("organization_id", b.surgery.organization_id)
      .eq("status", "ativo")
      .overlaps("roles", ["medico", "secretaria"]),
  ]);
  const people = ((members as unknown as { user_id: string; roles: string[]; profile: { full_name: string | null; email: string } | null }[] | null) ?? [])
    .map((m) => ({ id: m.user_id, name: m.profile?.full_name ?? m.profile?.email ?? "Pessoa", roles: m.roles }))
    .sort((x, y) => x.name.localeCompare(y.name, "pt-BR"));
  return { items: (rows as ChecklistItem[] | null) ?? [], people };
}

export type FollowupBundle = {
  discharge: { discharged_at: string; note: string | null; recorded_by: string | null } | null;
  survey: PatientSurvey | null;
  alert: FollowupAlert | null;
  tasks: FollowupTask[];
  optOut: boolean;
  /** Por onde a pesquisa sairia: e-mail, WhatsApp ou nada (sem contato). */
  channel: "email" | "whatsapp" | null;
  /** Envio do questionário ligado na organização. */
  sendingEnabled: boolean;
  people: { id: string; name: string; roles: string[] }[];
  names: Map<string, string>;
};

/** Alta, pesquisa, alerta e tarefas da cirurgia (aba Pós-alta). */
export async function loadFollowup(b: SurgeryBundle): Promise<FollowupBundle> {
  const id = b.surgery.id;
  const [{ data: discharge }, { data: survey }, { data: alert }, { data: tasks }, { data: patient }, { data: channel }, checklist, { data: sending }] = await Promise.all([
    b.supabase.from("surgery_discharges").select("discharged_at, note, recorded_by").eq("surgery_id", id).maybeSingle(),
    b.supabase
      .from("patient_surveys")
      .select("id, status, scheduled_for, channel, sent_at, expires_at, answered_at, questions, answers, status_note")
      .eq("surgery_id", id)
      .maybeSingle(),
    b.supabase.from("followup_alerts").select("*").eq("surgery_id", id).maybeSingle(),
    b.supabase.from("followup_tasks").select("*").eq("surgery_id", id).order("status").order("due_on", { nullsFirst: false }).order("created_at"),
    b.surgery.patient_id
      ? b.supabase.from("patients").select("survey_opt_out").eq("id", b.surgery.patient_id).maybeSingle()
      : Promise.resolve({ data: null }),
    b.supabase.rpc("survey_channel", { p_surgery: id }),
    loadChecklistPeople(b),
    b.supabase.rpc("survey_sending_enabled", { p_org: b.surgery.organization_id }),
  ]);
  const a = alert as FollowupAlert | null;
  const t = (tasks as FollowupTask[] | null) ?? [];
  const p = patient as { survey_opt_out: boolean } | null;
  const ids = [...new Set([a?.seen_by, a?.resolved_by, ...t.map((x) => x.responsible_user_id), ...t.map((x) => x.done_by),
    (discharge as { recorded_by: string | null } | null)?.recorded_by].filter(Boolean))] as string[];
  const names = new Map(checklist.map((x) => [x.id, x.name]));
  const missing = ids.filter((x) => !names.has(x));
  if (missing.length) {
    const { data: people } = await b.supabase.from("profiles").select("id, full_name, email").in("id", missing);
    for (const x of (people as { id: string; full_name: string | null; email: string }[] | null) ?? []) names.set(x.id, x.full_name ?? x.email);
  }
  return {
    discharge: discharge as FollowupBundle["discharge"],
    survey: survey as PatientSurvey | null,
    alert: a,
    tasks: t,
    optOut: Boolean(p?.survey_opt_out),
    channel: (channel as "email" | "whatsapp" | null) ?? null,
    sendingEnabled: sending === true,
    people: checklist,
    names,
  };
}

async function loadChecklistPeople(b: SurgeryBundle) {
  const { data: members } = await b.supabase
    .from("memberships")
    .select("user_id, roles, profile:profiles!memberships_user_id_fkey(full_name, email)")
    .eq("organization_id", b.surgery.organization_id)
    .eq("status", "ativo")
    .overlaps("roles", ["medico", "secretaria"]);
  return ((members as unknown as { user_id: string; roles: string[]; profile: { full_name: string | null; email: string } | null }[] | null) ?? [])
    .map((m) => ({ id: m.user_id, name: m.profile?.full_name ?? m.profile?.email ?? "Pessoa", roles: m.roles }))
    .sort((x, y) => x.name.localeCompare(y.name, "pt-BR"));
}

export type BillingBundle = {
  billing: SurgeryBilling | null;
  payments: BillingPayment[];
  glosas: BillingGlosa[];
  honorariums: Honorarium[];
  payouts: HonorariumPayout[];
};

/** Conta, recebimentos, glosas e honorários da cirurgia (aba Faturamento). */
export async function loadBilling(b: SurgeryBundle): Promise<BillingBundle> {
  const id = b.surgery.id;
  const [{ data: billing }, { data: payments }, { data: glosas }, { data: hon }, { data: payouts }] = await Promise.all([
    b.supabase.rpc("surgery_billing", { p_surgery: id }),
    b.supabase.from("billing_payments").select("id, received_on, amount, note, created_at").eq("surgery_id", id).order("received_on").order("created_at"),
    b.supabase.from("billing_glosas").select("*").eq("surgery_id", id).order("created_at"),
    b.supabase.rpc("surgery_honorariums", { p_surgery: id }),
    b.supabase.from("honorarium_payouts").select("id, professional_id, paid_on, amount, note").eq("surgery_id", id).order("paid_on"),
  ]);
  return {
    billing: (billing as SurgeryBilling[] | null)?.[0] ?? null,
    payments: (payments as BillingPayment[] | null) ?? [],
    glosas: (glosas as BillingGlosa[] | null) ?? [],
    honorariums: (hon as Honorarium[] | null) ?? [],
    payouts: (payouts as HonorariumPayout[] | null) ?? [],
  };
}
