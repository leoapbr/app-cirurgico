import { z } from "zod";
import { AUTH_STATUS_LABEL, DOCUMENT_KIND_LABEL, type AuthSubstatus, type DocumentKind } from "./authorizations";
import { ITEM_STATUS_LABEL, type ChecklistItemStatus } from "./checklist";
import { BILLING_STATUS_LABEL, type BillingStatus } from "./finance";

export const TZ = "America/Sao_Paulo";
/** O Brasil não tem horário de verão desde 2019: São Paulo é sempre UTC−3. */
const SP_OFFSET = "-03:00";

export const SURGERY_STATUSES = ["rascunho", "agendada", "realizada", "cancelada"] as const;
export type SurgeryStatus = (typeof SURGERY_STATUSES)[number];

export const STATUS_LABEL: Record<SurgeryStatus, string> = {
  rascunho: "Rascunho",
  agendada: "Agendada",
  realizada: "Realizada",
  cancelada: "Cancelada",
};

/** Cores de situação do app: âmbar pendente, verde confirmado, cinza encerrado. */
export const STATUS_BADGE: Record<SurgeryStatus, "warning" | "success" | "secondary" | "outline"> = {
  rascunho: "warning",
  agendada: "success",
  realizada: "secondary",
  cancelada: "outline",
};

export const CANCEL_REASONS = [
  "pedido_paciente",
  "autorizacao",
  "condicao_clinica",
  "agenda_hospital",
  "agenda_equipe",
  "outro",
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];
export const CANCEL_REASON_LABEL: Record<CancelReason, string> = {
  pedido_paciente: "Pedido da paciente",
  autorizacao: "Autorização do convênio",
  condicao_clinica: "Condição clínica (decisão médica)",
  agenda_hospital: "Agenda do hospital",
  agenda_equipe: "Agenda da equipe",
  outro: "Outro motivo",
};

export const LATERALITIES = ["nao_se_aplica", "direita", "esquerda", "bilateral"] as const;
export type Laterality = (typeof LATERALITIES)[number];
export const LATERALITY_LABEL: Record<Laterality, string> = {
  nao_se_aplica: "Não se aplica",
  direita: "Direita",
  esquerda: "Esquerda",
  bilateral: "Bilateral",
};

export const DURATION_OPTIONS = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];

export type Surgery = {
  id: string;
  organization_id: string;
  code: string;
  /** Nulo quando a paciente foi excluída a pedido dela (LGPD) e a cirurgia realizada ficou anonimizada. */
  patient_id: string | null;
  responsible_doctor_id: string;
  hospital_id: string | null;
  patient_insurance_id: string | null;
  specialty_id: string | null;
  scheduled_start: string | null;
  duration_minutes: number;
  admin_notes: string | null;
  status: SurgeryStatus;
  scheduled_at: string | null;
  performed_at: string | null;
  performed_note: string | null;
  cancel_reason: CancelReason | null;
  cancel_note: string | null;
  expected_new_date: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  version: number;
  anonymized_at: string | null;
  anonymized_insurance: string | null;
  created_at: string;
  updated_at: string;
};

/** Como aparece a paciente de uma cirurgia anonimizada (exclusão a pedido da titular). */
export const ANONYMIZED_PATIENT_LABEL = "Paciente excluída (LGPD)";

export type SurgeryProcedure = {
  id: string;
  procedure_id: string | null;
  code: string | null;
  description: string;
  catalog_label: string;
  quantity: number;
  is_primary: boolean;
  laterality: Laterality;
  created_at: string;
};

export type SurgeryEvent = {
  id: number;
  actor_id: string | null;
  kind: string;
  changes: { field: string; old: unknown; new: unknown }[];
  note: string | null;
  created_at: string;
};

export const EVENT_LABEL: Record<string, string> = {
  criada: "Cirurgia criada",
  atualizada: "Dados alterados",
  agendada: "Cirurgia agendada",
  reagendada: "Cirurgia reagendada",
  cancelada: "Cirurgia cancelada",
  realizada: "Realização registrada",
  anonimizada: "Dados da paciente removidos",
  procedimento_incluido: "Procedimento incluído",
  procedimento_alterado: "Procedimento alterado",
  procedimento_removido: "Procedimento removido",
  equipe_incluido: "Incluído na equipe",
  convite_enviado: "Convite enviado",
  convite_reenviado: "Convite reenviado",
  equipe_aceitou: "Participação confirmada",
  equipe_recusou: "Participação recusada",
  equipe_removido: "Removido da equipe",
  equipe_substituido: "Substituído na equipe",
  equipe_reconfirmar: "Equipe precisa reconfirmar",
  conflito_ignorado: "Conflito de agenda ignorado",
  autorizacao_iniciada: "Autorização do convênio iniciada",
  autorizacao_atualizada: "Autorização atualizada",
  autorizacao_arquivada: "Solicitação de autorização arquivada",
  autorizacao_item: "Item da autorização atualizado",
  documento_incluido: "Documento enviado",
  documento_removido: "Documento removido",
  checklist_item: "Checklist atualizado",
  checklist_item_adicionado: "Item incluído no checklist",
  alta_registrada: "Alta registrada",
  alta_corrigida: "Data da alta corrigida",
  pesquisa_enviada: "Pesquisa pós-alta enviada",
  pesquisa_respondida: "Pesquisa pós-alta respondida",
  alerta_resolvido: "Alerta do pós-alta resolvido",
  tarefa_criada: "Tarefa de acompanhamento criada",
  tarefa: "Tarefa de acompanhamento atualizada",
  faturamento: "Faturamento atualizado",
  recebimento_registrado: "Recebimento registrado",
  recebimento_removido: "Recebimento removido",
  glosa_registrada: "Glosa registrada",
  glosa_atualizada: "Glosa atualizada",
  honorario_pago: "Pagamento de honorário registrado",
  honorario_removido: "Pagamento de honorário removido",
};

export const FIELD_LABEL: Record<string, string> = {
  hospital: "Hospital",
  scheduled_start: "Data e horário",
  duration_minutes: "Duração prevista",
  specialty: "Especialidade",
  insurance: "Convênio",
  admin_notes: "Observações administrativas",
  status: "Situação",
  performed_at: "Realizada em",
  performed_note: "Nota da realização",
  cancel_reason: "Motivo do cancelamento",
  cancel_note: "Nota justificativa",
  expected_new_date: "Previsão de nova data",
  quantity: "Quantidade",
  laterality: "Lateralidade",
  is_primary: "Principal",
  authorization_status: "Status da autorização",
  authorization_protocol: "Protocolo",
  authorization_requested_on: "Solicitada em",
  authorization_responded_on: "Retorno em",
  authorization_valid_until: "Validade da senha",
  authorization_password: "Senha da autorização",
  authorization_notes: "Observações da autorização",
  authorized_code: "Código autorizado",
  authorized_quantity: "Quantidade autorizada",
  document_kind: "Tipo",
  checklist_item_status: "Situação do item",
  checklist_due_on: "Prazo",
  checklist_responsible: "Responsável",
  checklist_note: "Nota do item",
  discharged_at: "Alta",
  task_status: "Situação da tarefa",
  billing_expected_amount: "Valor previsto",
  billing_billed_amount: "Valor faturado",
  billing_billed_on: "Faturado em",
  billing_protocol: "Protocolo da conta",
  billing_in_analysis: "Em análise",
  billing_status: "Situação da conta",
};

/** "2026-12-03T13:00:00Z" → "03/12/2026 10:00" (horário de São Paulo). */
export function formatDateTimeSP(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: TZ }).format(new Date(iso));
}

export function formatTimeSP(iso: string) {
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));
}

/** Dia (YYYY-MM-DD) do instante em São Paulo. */
export function dayKeySP(iso: string | Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(typeof iso === "string" ? new Date(iso) : iso);
}

export function todaySP(now: Date = new Date()) {
  return dayKeySP(now);
}

/** Campos de data e hora do formulário (horário de São Paulo) → ISO com fuso. */
export function toTimestamp(date: string, time: string) {
  return `${date}T${time}:00${SP_OFFSET}`;
}

/** ISO → { date: "YYYY-MM-DD", time: "HH:MM" } em São Paulo, para preencher o formulário. */
export function toInputParts(iso: string | null | undefined) {
  if (!iso) return { date: "", time: "" };
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

/** Soma dias a uma data YYYY-MM-DD (sem fuso: aritmética de calendário). */
export function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Segunda-feira da semana do dia. */
export function weekStart(day: string) {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = domingo
  return addDays(day, -((dow + 6) % 7));
}

export function monthStart(day: string) {
  return `${day.slice(0, 7)}-01`;
}

export function addMonths(day: string, n: number) {
  const [y, m] = day.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  return d.toISOString().slice(0, 10);
}

/** Início do dia em São Paulo como ISO (para filtrar timestamptz). */
export function startOfDaySP(day: string) {
  return `${day}T00:00:00${SP_OFFSET}`;
}

export function durationLabel(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function weekdayLabel(day: string, style: "short" | "long" = "long") {
  return new Intl.DateTimeFormat("pt-BR", { weekday: style, day: "numeric", month: style === "long" ? "long" : "2-digit", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );
}

export function monthLabel(day: string) {
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
}

/** Valor do histórico em texto (datas em São Paulo, enums com rótulo). */
export function formatEventValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "scheduled_start" || field === "performed_at" || field === "discharged_at") return formatDateTimeSP(String(value));
  if (field === "billing_expected_amount" || field === "billing_billed_amount") {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value));
  }
  if (field === "billing_status") return BILLING_STATUS_LABEL[value as BillingStatus] ?? String(value);
  if (field === "task_status") return ({ aberta: "Aberta", concluida: "Concluída", cancelada: "Cancelada" } as Record<string, string>)[String(value)] ?? String(value);
  if (field === "authorization_status") return AUTH_STATUS_LABEL[value as AuthSubstatus] ?? String(value);
  if (field === "checklist_item_status") return ITEM_STATUS_LABEL[value as ChecklistItemStatus] ?? String(value);
  if (field === "document_kind") return DOCUMENT_KIND_LABEL[value as DocumentKind] ?? String(value);
  if (field === "expected_new_date" || field === "checklist_due_on" || field === "billing_billed_on" || (field.startsWith("authorization_") && /^\d{4}-\d{2}-\d{2}$/.test(String(value)))) {
    const [y, m, d] = String(value).split("-");
    return `${d}/${m}/${y}`;
  }
  if (field === "duration_minutes") return durationLabel(Number(value));
  if (field === "status") return STATUS_LABEL[value as SurgeryStatus] ?? String(value);
  if (field === "cancel_reason") return CANCEL_REASON_LABEL[value as CancelReason] ?? String(value);
  if (field === "laterality") return LATERALITY_LABEL[value as Laterality] ?? String(value);
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  return String(value);
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Etapa "hospital e horário": data e hora andam juntas (ou nenhuma). */
export const scheduleSchema = z
  .object({
    hospital_id: z.preprocess(emptyToNull, z.uuid("Hospital inválido").nullable()),
    date: z.preprocess(emptyToNull, z.string().regex(dateRe, "Data inválida").nullable()),
    time: z.preprocess(emptyToNull, z.string().regex(timeRe, "Horário inválido").nullable()),
    duration_minutes: z.coerce.number().int().min(15, "Duração mínima: 15 minutos").max(1440, "Duração máxima: 24 horas"),
    admin_notes: z.preprocess(emptyToNull, z.string().trim().max(1000, "Observações: no máximo 1.000 caracteres").nullable()),
  })
  .superRefine((v, ctx) => {
    if (Boolean(v.date) !== Boolean(v.time)) ctx.addIssue({ code: "custom", message: "Informe a data e o horário juntos" });
  })
  .transform((v) => ({
    hospital_id: v.hospital_id,
    scheduled_start: v.date && v.time ? toTimestamp(v.date, v.time) : null,
    duration_minutes: v.duration_minutes,
    admin_notes: v.admin_notes,
  }));

export const cancelSchema = z.object({
  cancel_reason: z.enum(CANCEL_REASONS, "Escolha o motivo do cancelamento"),
  cancel_note: z
    .string()
    .trim()
    .min(10, "Escreva a nota justificativa (ao menos 10 caracteres)")
    .max(500, "Nota justificativa: no máximo 500 caracteres"),
  expected_new_date: z.preprocess(emptyToNull, z.string().regex(dateRe, "Data inválida").nullable()),
});

export const performSchema = z.object({
  date: z.string().regex(dateRe, "Informe a data da realização"),
  time: z.string().regex(timeRe, "Informe o horário"),
  performed_note: z.preprocess(emptyToNull, z.string().trim().min(3, "Nota muito curta").max(500, "Nota: no máximo 500 caracteres").nullable()),
});

/** Situação exibida enquanto as fatias de equipe, autorização e checklist não chegam. */
export function isOpen(status: SurgeryStatus) {
  return status === "rascunho" || status === "agendada";
}

/** O que falta para agendar (mesma regra do banco, para a tela de revisão). */
export function missingToSchedule(s: Pick<Surgery, "hospital_id" | "scheduled_start">, procedureCount: number, patientActive = true) {
  const missing: string[] = [];
  if (!patientActive) missing.push("reativar o cadastro da paciente");
  if (procedureCount === 0) missing.push("incluir ao menos um procedimento");
  if (!s.hospital_id) missing.push("escolher o hospital");
  if (!s.scheduled_start) missing.push("definir data e horário");
  else if (new Date(s.scheduled_start).getTime() < Date.now()) missing.push("escolher uma data futura");
  return missing;
}

/** O instante já passou? (Páginas renderizam por requisição; o banco confere de novo.) */
export function hasStarted(iso: string | null | undefined, now: number = Date.now()) {
  return Boolean(iso) && new Date(iso as string).getTime() <= now;
}
