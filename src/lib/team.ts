import { z } from "zod";

// Equipe da cirurgia (fatia E): rótulos e regras simples usados pelas telas.
// As regras de verdade (quem pode, validade do convite, subestado) ficam no banco.

export const TEAM_ROLES = ["cirurgiao_principal", "anestesista", "auxiliar", "instrumentador", "neonatologista", "outra"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const TEAM_ROLE_LABEL: Record<TeamRole, string> = {
  cirurgiao_principal: "Cirurgião principal",
  anestesista: "Anestesista",
  auxiliar: "Auxiliar",
  instrumentador: "Instrumentador",
  neonatologista: "Neonatologista",
  outra: "Outra função",
};

export type InviteStatus = "pendente" | "aceito" | "recusado" | "cancelado" | "substituido";

export type TeamMember = {
  id: string;
  professional_id: string;
  role: TeamRole;
  status: InviteStatus;
  email: string | null;
  invited_at: string | null;
  expires_at: string | null;
  responded_at: string | null;
  response_channel: "link" | "app" | "manual" | "automatico" | null;
  response_note: string | null;
  reconfirm: boolean;
  replaces_id: string | null;
  closed_reason: string | null;
  created_at: string;
  professional: { full_name: string; email: string | null; phone: string | null; user_id: string | null } | null;
};

/** Situação de uma linha da equipe, como aparece na tela. */
export type MemberState = "aguardando_envio" | "sem_email" | "pendente" | "expirado" | "aceito" | "recusado" | "cancelado" | "substituido";

export function memberState(m: Pick<TeamMember, "status" | "invited_at" | "expires_at"> & { email?: string | null }, now = Date.now()): MemberState {
  if (m.status !== "pendente") return m.status;
  if (!m.invited_at) return m.email === null ? "sem_email" : "aguardando_envio";
  if (m.expires_at && new Date(m.expires_at).getTime() <= now) return "expirado";
  return "pendente";
}

export const MEMBER_STATE_LABEL: Record<MemberState, string> = {
  aguardando_envio: "Convite sai ao agendar",
  sem_email: "Sem e-mail: confirmar por telefone",
  pendente: "Aguardando resposta",
  expirado: "Convite expirado",
  aceito: "Confirmado",
  recusado: "Recusou",
  cancelado: "Removido",
  substituido: "Substituído",
};

/** Cores fixas do app: verde confirmado, âmbar pendente, vermelho recusado, cinza encerrado. */
export const MEMBER_STATE_BADGE: Record<MemberState, "success" | "warning" | "destructive" | "outline" | "secondary"> = {
  aguardando_envio: "secondary",
  sem_email: "warning",
  pendente: "warning",
  expirado: "warning",
  aceito: "success",
  recusado: "destructive",
  cancelado: "outline",
  substituido: "outline",
};

export type TeamStatus = "sem_equipe" | "pendente" | "com_recusa" | "incompleta" | "completa";

export const TEAM_STATUS_LABEL: Record<TeamStatus, string> = {
  sem_equipe: "Sem equipe",
  pendente: "Aguardando equipe",
  com_recusa: "Recusa na equipe",
  incompleta: "Falta função obrigatória",
  completa: "Equipe completa",
};

export const TEAM_STATUS_BADGE: Record<TeamStatus, "success" | "warning" | "destructive" | "secondary"> = {
  sem_equipe: "secondary",
  pendente: "warning",
  com_recusa: "destructive",
  incompleta: "warning",
  completa: "success",
};

export type ConflictStatus = "nao_verificado" | "sem_conflito" | "conflito" | "ignorado";
export const CONFLICT_STATUS_LABEL: Record<ConflictStatus, string> = {
  nao_verificado: "Agenda não verificada",
  sem_conflito: "Sem conflito",
  conflito: "Conflito de agenda",
  ignorado: "Conflito ignorado",
};

/** Funções obrigatórias que ainda não têm ninguém confirmado. */
export function missingRequiredRoles(required: TeamRole[], members: Pick<TeamMember, "role" | "status">[]) {
  return required.filter((r) => !members.some((m) => m.role === r && m.status === "aceito"));
}

/** Linhas que ainda contam para a equipe (as encerradas ficam só no histórico). */
export function openMembers<T extends Pick<TeamMember, "status">>(members: T[]) {
  return members.filter((m) => m.status === "pendente" || m.status === "aceito" || m.status === "recusado");
}

/** Assunto e texto do convite. Nunca leva dado da paciente (PRD §8, P3). */
export function inviteEmail(p: {
  professionalName: string;
  role: TeamRole;
  organization: string;
  doctor: string;
  when: string;
  hospital: string;
  link: string;
  expires: string;
  reconfirm: boolean;
}) {
  const subject = p.reconfirm ? `Cirurgia reagendada: confirme de novo sua participação (${p.when})` : `Convite para cirurgia em ${p.when}`;
  const text = [
    `Olá, ${p.professionalName}.`,
    "",
    p.reconfirm
      ? `A cirurgia de ${p.doctor} (${p.organization}) mudou de data ou hospital. Confirme de novo se você participa como ${TEAM_ROLE_LABEL[p.role].toLowerCase()}.`
      : `${p.doctor} (${p.organization}) convida você para participar como ${TEAM_ROLE_LABEL[p.role].toLowerCase()}.`,
    "",
    `Quando: ${p.when}`,
    `Onde: ${p.hospital}`,
    "",
    `Aceite ou recuse por este link, sem precisar de conta: ${p.link}`,
    `O convite vale até ${p.expires}. Para ver mais detalhes da cirurgia, entre no app.`,
    "",
    "Ambiente de demonstração: dados fictícios.",
  ].join("\n");
  return { subject, text };
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const addMemberSchema = z.object({
  surgery_id: z.uuid(),
  professional_id: z.uuid("Escolha o profissional"),
  role: z.enum(TEAM_ROLES, "Escolha a função"),
});

export const responseNoteSchema = z.preprocess(
  emptyToNull,
  z.string().trim().max(300, "No máximo 300 caracteres").nullable(),
);

export const manualResponseSchema = z.object({
  member_id: z.uuid(),
  surgery_id: z.uuid(),
  accept: z.enum(["sim", "nao"]),
  note: z.string().trim().min(3, "Escreva como a resposta chegou (ex.: confirmou por telefone)").max(300),
});

export const ignoreConflictSchema = z.object({
  surgery_id: z.uuid(),
  user_id: z.uuid(),
  reason: z.string().trim().min(5, "Escreva o motivo (ao menos 5 caracteres)").max(300),
});
