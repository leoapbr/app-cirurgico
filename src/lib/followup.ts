import { z } from "zod";

// Pós-alta (fatia H, PRD módulos 09 e 10). O banco agenda e envia a pesquisa,
// confere as respostas e abre alertas e tarefas; aqui ficam rótulos e validação.

export type SurveyStatus = "agendada" | "enviada" | "respondida" | "expirada" | "sem_contato" | "bloqueada" | "cancelada";
export type QuestionKind = "opcoes" | "sim_nao" | "texto";
export type AlertKind = "sintoma" | "contato" | "duvida";
export type Priority = "baixa" | "media" | "alta";
export type AlertStatus = "aberto" | "visto" | "resolvido";
export type TaskStatus = "aberta" | "concluida" | "cancelada";

type BadgeVariant = "warning" | "success" | "secondary" | "outline" | "destructive";

export const SURVEY_STATUS_LABEL: Record<SurveyStatus, string> = {
  agendada: "Agendada",
  enviada: "Aguardando resposta",
  respondida: "Respondida",
  expirada: "Expirou sem resposta",
  sem_contato: "Paciente sem contato",
  bloqueada: "Paciente não quer receber",
  cancelada: "Cancelada",
};
export const SURVEY_STATUS_BADGE: Record<SurveyStatus, BadgeVariant> = {
  agendada: "secondary",
  enviada: "warning",
  respondida: "success",
  expirada: "outline",
  sem_contato: "destructive",
  bloqueada: "outline",
  cancelada: "outline",
};

export const QUESTION_KIND_LABEL: Record<QuestionKind, string> = { opcoes: "Escolha entre opções", sim_nao: "Sim ou não", texto: "Texto livre" };
export const ALERT_KIND_LABEL: Record<AlertKind, string> = { sintoma: "Sintoma", contato: "Pedido de contato", duvida: "Dúvida" };
export const PRIORITY_LABEL: Record<Priority, string> = { baixa: "Baixa", media: "Média", alta: "Alta" };
export const PRIORITY_BADGE: Record<Priority, BadgeVariant> = { baixa: "outline", media: "warning", alta: "destructive" };
export const ALERT_STATUS_LABEL: Record<AlertStatus, string> = { aberto: "Novo", visto: "Visto", resolvido: "Resolvido" };
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { aberta: "Aberta", concluida: "Concluída", cancelada: "Cancelada" };

export type SurveyQuestion = {
  id: string;
  kind: QuestionKind;
  text: string;
  options: string[];
  required: boolean;
  alert_options?: string[];
  alert_kind?: AlertKind | null;
};

export type ConfigQuestion = SurveyQuestion & {
  position: number;
  active: boolean;
  alert_options: string[];
  alert_kind: AlertKind | null;
};

export type PatientSurvey = {
  id: string;
  status: SurveyStatus;
  scheduled_for: string;
  channel: "email" | "whatsapp" | null;
  sent_at: string | null;
  expires_at: string | null;
  answered_at: string | null;
  questions: SurveyQuestion[] | null;
  answers: Record<string, string> | null;
  status_note: string | null;
};

export type FollowupAlert = {
  id: string;
  surgery_id: string;
  kind: AlertKind;
  priority: Priority;
  reasons: string[];
  contact_requested: boolean;
  status: AlertStatus;
  seen_at: string | null;
  seen_by: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_note: string | null;
  created_at: string;
};

export type FollowupTask = {
  id: string;
  surgery_id: string;
  alert_id: string | null;
  title: string;
  responsible_user_id: string | null;
  priority: Priority;
  due_on: string | null;
  status: TaskStatus;
  note: string | null;
  done_at: string | null;
  done_by: string | null;
  created_at: string;
};

export type FollowupSummary = {
  realizadas_sem_alta: number;
  pesquisas_agendadas: number;
  pesquisas_enviadas: number;
  respondidas: number;
  aguardando_resposta: number;
  expiradas: number;
  sem_contato: number;
  bloqueadas: number;
  pedidos_contato: number;
  alertas_abertos: number;
  alertas_resolvidos: number;
  horas_ate_resolver: number | string | null;
  tarefas_abertas: number;
  tarefas_atrasadas: number;
};

/** Taxa de resposta das pesquisas que saíram (respondidas / enviadas). */
export function responseRate(s: Pick<FollowupSummary, "pesquisas_enviadas" | "respondidas">) {
  if (!s.pesquisas_enviadas) return null;
  return Math.round((s.respondidas / s.pesquisas_enviadas) * 100);
}

/** Texto da resposta para exibir (pergunta opcional sem resposta = "—"). */
export function answerText(q: SurveyQuestion, answers: Record<string, string> | null) {
  const v = answers?.[q.id];
  return v && v.trim() ? v : "—";
}

/** A resposta bate com um critério de alerta desta pergunta. */
export function isAlertAnswer(q: SurveyQuestion, answers: Record<string, string> | null) {
  const v = answers?.[q.id];
  if (!v || !q.alert_kind) return false;
  return q.kind === "texto" ? v.trim() !== "" : (q.alert_options ?? []).includes(v);
}

const emptyToNull = (v: unknown) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v);
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;

export const dischargeSchema = z.object({
  surgery_id: z.uuid(),
  date: z.string().regex(dateRe, "Informe a data da alta"),
  time: z.string().regex(timeRe, "Informe o horário da alta"),
  note: z.preprocess(emptyToNull, z.string().trim().max(300, "Nota com no máximo 300 caracteres").nullable()),
});

export const taskSchema = z.object({
  surgery_id: z.uuid(),
  title: z.string().trim().min(3, "Descreva a tarefa (ao menos 3 caracteres)").max(160, "Tarefa com no máximo 160 caracteres"),
  responsible_user_id: z.preprocess(emptyToNull, z.uuid().nullable()),
  priority: z.enum(["baixa", "media", "alta"]),
  due_on: z.preprocess(emptyToNull, z.string().regex(dateRe, "Prazo inválido").nullable()),
});

export const taskStatusSchema = z.object({
  task_id: z.uuid(),
  surgery_id: z.uuid(),
  status: z.enum(["aberta", "concluida", "cancelada"]),
  note: z.preprocess(emptyToNull, z.string().trim().max(500, "Nota com no máximo 500 caracteres").nullable()),
});

/** "Opção A; Opção B" ou uma por linha → lista limpa. */
export function parseOptions(raw: unknown) {
  return String(raw ?? "")
    .split(/[\n;]/)
    .map((o) => o.trim())
    .filter(Boolean);
}

export const questionSchema = z
  .object({
    id: z.preprocess(emptyToNull, z.uuid().nullable()),
    kind: z.enum(["opcoes", "sim_nao", "texto"]),
    text: z.string().trim().min(5, "Escreva a pergunta (ao menos 5 caracteres)").max(200, "Pergunta com no máximo 200 caracteres"),
    options: z.preprocess(parseOptions, z.array(z.string().max(60, "Opção com no máximo 60 caracteres"))),
    alert_options: z.preprocess(parseOptions, z.array(z.string())),
    alert_kind: z.preprocess(emptyToNull, z.enum(["sintoma", "contato", "duvida"]).nullable()),
    required: z.preprocess((v) => v === "on" || v === "1" || v === true, z.boolean()),
    position: z.coerce.number().int().min(0).max(999),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "opcoes" && (v.options.length < 2 || v.options.length > 8)) {
      ctx.addIssue({ code: "custom", message: "Escolha entre opções precisa de 2 a 8 opções", path: ["options"] });
    }
    const allowed = v.kind === "sim_nao" ? ["Sim", "Não"] : v.kind === "opcoes" ? v.options : [];
    const stray = v.alert_options.find((o) => !allowed.includes(o));
    if (stray) {
      ctx.addIssue({ code: "custom", message: `“${stray}” não é uma das respostas possíveis`, path: ["alert_options"] });
    }
    if (v.alert_options.length && !v.alert_kind) {
      ctx.addIssue({ code: "custom", message: "Escolha o tipo de alerta", path: ["alert_kind"] });
    }
  })
  .transform((v) => ({
    ...v,
    options: v.kind === "opcoes" ? v.options : [],
    alert_options: v.kind === "texto" ? [] : v.alert_options,
  }));
