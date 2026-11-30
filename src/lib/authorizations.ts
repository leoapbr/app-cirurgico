import { z } from "zod";

// Autorização do convênio (fatia F). Estados do PRD módulo 06; o registro é
// manual no MVP 1. O banco confere quem pode e preenche as datas.

export const AUTH_STATUSES = [
  "nao_solicitado",
  "solicitado",
  "em_analise",
  "pendente",
  "parcialmente_aprovado",
  "aprovado",
  "negado",
  "cancelado",
] as const;
export type AuthStatus = (typeof AUTH_STATUSES)[number];
/** Subestado da cirurgia: os 8 estados + "não se aplica" (particular). */
export type AuthSubstatus = AuthStatus | "nao_se_aplica";

export const AUTH_STATUS_LABEL: Record<AuthSubstatus, string> = {
  nao_se_aplica: "Particular",
  nao_solicitado: "Não solicitada",
  solicitado: "Solicitada",
  em_analise: "Em análise",
  pendente: "Pendente",
  parcialmente_aprovado: "Aprovada em parte",
  aprovado: "Aprovada",
  negado: "Negada",
  cancelado: "Cancelada",
};

export const AUTH_STATUS_BADGE: Record<AuthSubstatus, "warning" | "success" | "secondary" | "outline" | "destructive"> = {
  nao_se_aplica: "secondary",
  nao_solicitado: "outline",
  solicitado: "warning",
  em_analise: "warning",
  pendente: "destructive",
  parcialmente_aprovado: "warning",
  aprovado: "success",
  negado: "destructive",
  cancelado: "secondary",
};

/** Ainda depende de alguém agir (aparece como pendência no painel). */
export function authNeedsAction(s: AuthSubstatus | null | undefined) {
  return s === "nao_solicitado" || s === "solicitado" || s === "em_analise" || s === "pendente" || s === "parcialmente_aprovado" || s === "negado";
}

export type AuthorizationItem = {
  id: string;
  surgery_procedure_id: string | null;
  code: string | null;
  description: string;
  requested_quantity: number;
  authorized_code: string | null;
  authorized_quantity: number | null;
};

export type Authorization = {
  id: string;
  surgery_id: string;
  payer_label: string;
  status: AuthStatus;
  protocol: string | null;
  password: string | null;
  requested_on: string | null;
  responded_on: string | null;
  valid_until: string | null;
  notes: string | null;
  active: boolean;
  closed_at: string | null;
  created_at: string;
};

export type ItemOutcome = "aguardando" | "negado" | "parcial" | "autorizado";

export function itemOutcome(i: Pick<AuthorizationItem, "requested_quantity" | "authorized_quantity">): ItemOutcome {
  if (i.authorized_quantity === null || i.authorized_quantity === undefined) return "aguardando";
  if (i.authorized_quantity === 0) return "negado";
  if (i.authorized_quantity < i.requested_quantity) return "parcial";
  return "autorizado";
}

export const ITEM_OUTCOME_LABEL: Record<ItemOutcome, string> = {
  aguardando: "Aguardando",
  negado: "Negado",
  parcial: "Em parte",
  autorizado: "Autorizado",
};

/**
 * Sugestão de status a partir dos itens (quem grava é a pessoa). Só sugere
 * depois que todos os itens têm resposta e o status atual não bate.
 */
export function suggestStatus(current: AuthStatus, items: Pick<AuthorizationItem, "requested_quantity" | "authorized_quantity">[]): AuthStatus | null {
  const live = items.filter(Boolean);
  if (!live.length || current === "cancelado" || current === "nao_solicitado") return null;
  const outcomes = live.map(itemOutcome);
  if (outcomes.includes("aguardando")) return null;
  const suggestion: AuthStatus = outcomes.every((o) => o === "autorizado")
    ? "aprovado"
    : outcomes.every((o) => o === "negado")
      ? "negado"
      : "parcialmente_aprovado";
  return suggestion === current ? null : suggestion;
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optionalDate = z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida").nullable());

export const authorizationSchema = z.object({
  authorization_id: z.uuid(),
  surgery_id: z.uuid(),
  status: z.enum(AUTH_STATUSES, "Escolha o status"),
  protocol: z.preprocess(emptyToNull, z.string().trim().max(60, "Protocolo muito longo").nullable()),
  password: z.preprocess(emptyToNull, z.string().trim().max(60, "Senha muito longa").nullable()),
  requested_on: optionalDate,
  responded_on: optionalDate,
  valid_until: optionalDate,
  notes: z.preprocess(emptyToNull, z.string().trim().max(1000, "Observações muito longas").nullable()),
});

const quantity = z.preprocess(emptyToNull, z.coerce.number().int("Quantidade inteira").min(0, "Mínimo 0").max(99, "Máximo 99").nullable());

export const authorizationItemSchema = z.object({
  item_id: z.uuid(),
  surgery_id: z.uuid(),
  authorized_code: z.preprocess(
    emptyToNull,
    z.string().trim().regex(/^[0-9A-Za-z.-]{2,20}$/, "Código autorizado inválido").nullable(),
  ),
  authorized_quantity: quantity,
});

// Documentos ---------------------------------------------------------------

export const DOCUMENT_KINDS = ["pedido_medico", "laudo", "guia", "outro"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  pedido_medico: "Pedido médico",
  laudo: "Laudo",
  guia: "Guia",
  outro: "Outro",
};

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_TYPES: Record<string, "pdf" | "jpg" | "png"> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

/** Confere tipo pelo conteúdo (assinatura do arquivo), não só pelo que o navegador declara. */
export function sniffDocumentType(bytes: Uint8Array): keyof typeof DOCUMENT_TYPES | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf"; // %PDF-
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  return null;
}

/** Nome de exibição: sem caminho, sem caracteres de controle, até 200 caracteres. */
export function cleanFileName(name: string) {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return (cleaned || "documento").slice(0, 200);
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

// Conferência TUSS -----------------------------------------------------------

/**
 * Códigos TUSS candidatos para cada item da amostra de Ginecologia, tirados da
 * tabela 22 da ANS (consulta pública, 30/11/2026). São só sugestões para a
 * médica conferir: quem decide é ela. A TUSS não tem código próprio para
 * histerectomia ou endometriose por via robótica (só linfadenectomia pélvica
 * e prostatectomia robóticas, desde 04/2026), então os itens robóticos
 * sugerem os códigos laparoscópicos.
 */
export const TUSS_SUGGESTIONS: Record<string, string[]> = {
  "Histeroscopia diagnóstica": ["40201155"],
  "Histeroscopia cirúrgica (polipectomia, miomectomia ou septoplastia)": ["31303188", "31303366", "31303170"],
  "Histerectomia total por via abdominal": ["31303102", "31303129"],
  "Histerectomia total por videolaparoscopia": ["31303218", "31303234"],
  "Histerectomia por via vaginal": ["31303358"],
  "Histerectomia subtotal": ["31303080", "31303200"],
  "Videolaparoscopia para tratamento de endometriose": ["31307280", "31307183"],
  "Ressecção de endometriose profunda por videolaparoscopia": ["31307299"],
  "Miomectomia uterina": ["31303145", "31303250"],
  "Laparoscopia diagnóstica ginecológica": ["31307060"],
  "Anexectomia ou ooforectomia": ["31305016", "31305032"],
  "Laqueadura tubária": ["31304010", "31304052"],
  "Histerectomia total por laparoscopia robótica": ["31303218", "31303234"],
  "Tratamento de endometriose por laparoscopia robótica": ["31307280", "31307299"],
};

/** "histerectomia  total" → termos para busca sem acento (como search_text no banco). */
export function foldSearch(q: string) {
  return q
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[%_,()*\\"':]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
}
