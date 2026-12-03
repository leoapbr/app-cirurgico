import { z } from "zod";

// Checklist pré-operatório (PRD módulo 07). O banco calcula os itens
// automáticos, o prazo e o subestado; aqui ficam rótulos e validação.

export const CHECK_KINDS = ["manual", "equipe", "autorizacao", "tuss"] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];
export type ChecklistItemStatus = "aberto" | "feito" | "dispensado";
export type ChecklistStatus = "sem_checklist" | "em_andamento" | "atrasado" | "concluido";
export type ResponsibleRole = "medico" | "secretaria";

export const CHECK_KIND_HINT: Record<Exclude<CheckKind, "manual">, { text: string; tab: string; tabLabel: string }> = {
  equipe: { text: "Fica pronto quando a equipe obrigatória confirmar.", tab: "equipe", tabLabel: "Equipe" },
  autorizacao: { text: "Fica pronto com a autorização aprovada (ou cirurgia particular).", tab: "convenio", tabLabel: "Convênio e TUSS" },
  tuss: { text: "Fica pronto quando todos os procedimentos tiverem código.", tab: "convenio", tabLabel: "Convênio e TUSS" },
};

export const CHECKLIST_STATUS_LABEL: Record<ChecklistStatus, string> = {
  sem_checklist: "Sem checklist",
  em_andamento: "Checklist em andamento",
  atrasado: "Checklist atrasado",
  concluido: "Pronta",
};
export const CHECKLIST_STATUS_BADGE: Record<ChecklistStatus, "warning" | "success" | "secondary" | "outline" | "destructive"> = {
  sem_checklist: "outline",
  em_andamento: "secondary",
  atrasado: "destructive",
  concluido: "success",
};

export const ITEM_STATUS_LABEL: Record<ChecklistItemStatus, string> = {
  aberto: "Em aberto",
  feito: "Feito",
  dispensado: "Não se aplica",
};

export const RESPONSIBLE_ROLE_LABEL: Record<ResponsibleRole, string> = { medico: "Médico", secretaria: "Secretária" };

export type ChecklistItem = {
  id: string;
  check_kind: CheckKind;
  title: string;
  responsible_role: ResponsibleRole;
  responsible_user_id: string | null;
  responsible_name: string | null;
  due_on: string | null;
  due_date: string | null;
  status: ChecklistItemStatus;
  effective_status: ChecklistItemStatus;
  note: string | null;
  done_at: string | null;
  done_by_name: string | null;
  is_custom: boolean;
  item_position: number;
};

export type TemplateItem = {
  id: string;
  check_kind: CheckKind;
  title: string;
  responsible_role: ResponsibleRole;
  due_days_before: number;
  position: number;
  active: boolean;
  specialty_id: string | null;
  procedure_id: string | null;
};

/** Progresso: itens resolvidos (feitos ou "não se aplica") sobre o total. */
export function checklistProgress(items: Pick<ChecklistItem, "effective_status">[]) {
  const total = items.length;
  const done = items.filter((i) => i.effective_status !== "aberto").length;
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

/** Dias até o prazo (negativo = vencido). */
export function daysToDue(due: string | null, today: string) {
  if (!due) return null;
  return Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
}

export function dueLabel(due: string | null, today: string) {
  const d = daysToDue(due, today);
  if (d === null) return "sem prazo (cirurgia sem data)";
  if (d < -1) return `venceu há ${-d} dias`;
  if (d === -1) return "venceu ontem";
  if (d === 0) return "vence hoje";
  if (d === 1) return "vence amanhã";
  return `vence em ${d} dias`;
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const title = z.string().trim().min(3, "Descreva o item (mínimo 3 letras)").max(160, "Texto muito longo");
const optionalDate = z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida").nullable());
const optionalUuid = z.preprocess(emptyToNull, z.uuid().nullable());

export const itemStatusSchema = z
  .object({
    item_id: z.uuid(),
    surgery_id: z.uuid(),
    status: z.enum(["aberto", "feito", "dispensado"]),
    note: z.preprocess(emptyToNull, z.string().trim().max(500, "Nota muito longa").nullable()),
  })
  .refine((v) => v.status !== "dispensado" || v.note, { message: "Diga por que o item não se aplica.", path: ["note"] });

export const itemEditSchema = z.object({
  item_id: z.uuid(),
  surgery_id: z.uuid(),
  responsible_user_id: optionalUuid,
  due_on: optionalDate,
});

export const customItemSchema = z.object({
  surgery_id: z.uuid(),
  title,
  responsible_role: z.enum(["medico", "secretaria"]),
  due_on: optionalDate,
});

export const templateItemSchema = z.object({
  id: optionalUuid,
  title,
  responsible_role: z.enum(["medico", "secretaria"], "Escolha o papel responsável"),
  due_days_before: z.coerce.number().int("Use dias inteiros").min(0, "Mínimo 0").max(90, "Máximo 90 dias"),
  position: z.coerce.number().int().min(0).max(999).default(0),
  procedure_id: optionalUuid,
  specialty_id: optionalUuid,
});
