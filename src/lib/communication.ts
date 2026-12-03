import { TEAM_ROLE_LABEL, type TeamRole } from "./team";

// Comunicação (fatia G). O banco guarda modelo + dados não sensíveis; o texto
// é montado aqui, igual para a caixa de saída, a aba Mensagens e os avisos.

export type Channel = "email" | "whatsapp" | "interno";
export type NotificationStatus = "pendente" | "enviado" | "sandbox" | "falhou" | "cancelado" | "bloqueado";

export const CHANNEL_LABEL: Record<Channel, string> = { email: "E-mail", whatsapp: "WhatsApp", interno: "Aviso no app" };

export const NOTIFICATION_STATUS_LABEL: Record<NotificationStatus, string> = {
  pendente: "Na fila",
  enviado: "Entregue",
  sandbox: "Simulado (sandbox)",
  falhou: "Falhou",
  cancelado: "Cancelado",
  bloqueado: "Bloqueado (opt-out)",
};
export const NOTIFICATION_STATUS_BADGE: Record<NotificationStatus, "warning" | "success" | "secondary" | "outline" | "destructive"> = {
  pendente: "warning",
  enviado: "success",
  sandbox: "secondary",
  falhou: "destructive",
  cancelado: "outline",
  bloqueado: "outline",
};

export const TEMPLATE_LABEL: Record<string, string> = {
  convite_equipe: "Convite para a equipe",
  convite_reconfirmar: "Pedido de reconfirmação",
  cancelamento: "Cancelamento (e-mail)",
  lembrete_7d: "Lembrete dias antes",
  lembrete_1d: "Lembrete 1 dia antes",
  lembrete_dia: "Lembrete no dia",
  confirmacao_escala: "Confirmação da escala",
  equipe_respondeu: "Resposta da equipe",
  cirurgia_cancelada: "Cirurgia cancelada",
  cirurgia_reagendada: "Cirurgia reagendada",
  checklist_prazo: "Prazo do checklist",
  pesquisa_pos_alta: "Pesquisa pós-alta",
  alerta_pos_alta: "Alerta do pós-alta",
};

export type NotificationRow = {
  id: string;
  surgery_id: string | null;
  channel: Channel;
  recipient: string;
  recipient_user_id: string | null;
  template: string;
  status: NotificationStatus;
  attempts: number;
  error: string | null;
  queued: boolean;
  category: "transacional" | "acompanhamento";
  payload: Record<string, unknown>;
  scheduled_for: string;
  next_attempt_at: string | null;
  sent_at: string | null;
  read_at: string | null;
  created_at: string;
};

const ALERT_TEXT: Record<string, string> = {
  sintoma: "A paciente relatou sintoma que pede avaliação",
  contato: "A paciente pediu contato da equipe",
  duvida: "A paciente enviou uma dúvida",
};

const s = (v: unknown, fallback = "—") => (typeof v === "string" && v.trim() ? v : fallback);
const role = (v: unknown) => TEAM_ROLE_LABEL[v as TeamRole] ?? s(v, "equipe");

/**
 * Título e texto do aviso. Nunca leva dado da paciente: só código da cirurgia,
 * data, hospital e função. Detalhes ficam atrás do login.
 */
export function renderNotification(template: string, p: Record<string, unknown>): { title: string; body: string } {
  switch (template) {
    case "lembrete_7d":
      return { title: `Cirurgia ${s(p.code)} em ${s(p.when)}`, body: `Lembrete: você está na equipe como ${role(p.role).toLowerCase()} em ${s(p.hospital)}.` };
    case "lembrete_1d":
      return { title: `Amanhã: cirurgia ${s(p.code)}`, body: `${s(p.when)}, ${s(p.hospital)}. Você está na equipe como ${role(p.role).toLowerCase()}. Confira a preparação no app.` };
    case "lembrete_dia":
      return { title: `Hoje: cirurgia ${s(p.code)}`, body: `${s(p.when)}, ${s(p.hospital)}. Detalhes pelo link seguro, com login.` };
    case "confirmacao_escala":
      return { title: `Escala confirmada: cirurgia ${s(p.code)}`, body: `Sua participação como ${role(p.role).toLowerCase()} em ${s(p.when)}, ${s(p.hospital)}, está confirmada.` };
    case "equipe_respondeu":
      return {
        title: `${s(p.professional)} ${p.response === "aceito" ? "confirmou" : "recusou"} a cirurgia ${s(p.code)}`,
        body: `${role(p.role)} · ${s(p.when)}${p.response === "recusado" ? ". Procure um substituto na aba Equipe." : "."}`,
      };
    case "cirurgia_cancelada":
      return {
        title: `Cirurgia ${s(p.code)} cancelada`,
        body: `A cirurgia de ${s(p.when)} foi cancelada.${typeof p.expected_new_date === "string" ? ` Previsão de nova data: ${p.expected_new_date}.` : ""}`,
      };
    case "cirurgia_reagendada":
      return { title: `Cirurgia ${s(p.code)} reagendada`, body: `Mudou de ${s(p.old_when)} para ${s(p.when)}. Confira se você continua disponível.` };
    case "checklist_prazo":
      return {
        title: `${p.overdue ? "Vencido" : "Vence amanhã"}: ${s(p.item)}`,
        body: `Checklist da cirurgia ${s(p.code)}, prazo ${s(p.due)}.`,
      };
    case "pesquisa_pos_alta":
      return { title: "Pesquisa pós-alta enviada à paciente", body: `Convite de ${s(p.org)} para responder até ${s(p.expires)}, por link seguro.` };
    case "alerta_pos_alta":
      return {
        title: `Alerta do pós-alta: cirurgia ${s(p.code)}`,
        body: `${ALERT_TEXT[String(p.kind)] ?? "A resposta da pesquisa pede atenção"}. Veja na aba Pós-alta.`,
      };
    default:
      return { title: TEMPLATE_LABEL[template] ?? template, body: "" };
  }
}

/** Onde o aviso leva quem o recebe. */
export function notificationHref(n: Pick<NotificationRow, "template" | "surgery_id">, isManager: boolean) {
  if (!n.surgery_id) return null;
  if (!isManager) return "/minhas-participacoes";
  if (n.template === "checklist_prazo") return `/cirurgias/${n.surgery_id}?aba=checklist`;
  if (n.template === "equipe_respondeu") return `/cirurgias/${n.surgery_id}?aba=equipe`;
  if (n.template === "alerta_pos_alta") return `/cirurgias/${n.surgery_id}?aba=pos-alta`;
  return `/cirurgias/${n.surgery_id}`;
}

/** Destinatário para exibir: e-mail mascarado, telefone com final. */
export function maskRecipient(channel: Channel, recipient: string) {
  if (channel === "interno") return "no app";
  if (channel === "whatsapp") return `•••• ${recipient.replace(/\D/g, "").slice(-4)}`;
  const [user, domain] = recipient.split("@");
  return domain ? `${user.slice(0, 2)}•••@${domain}` : recipient;
}
