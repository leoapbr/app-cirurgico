import { z } from "zod";

export const TEAM_ROLES = [
  "cirurgiao_principal",
  "auxiliar",
  "anestesista",
  "instrumentador",
  "neonatologista",
  "outra",
] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const TEAM_ROLE_LABEL: Record<TeamRole, string> = {
  cirurgiao_principal: "Cirurgião(ã) principal",
  auxiliar: "Auxiliar",
  anestesista: "Anestesista",
  instrumentador: "Instrumentador(a)",
  neonatologista: "Neonatologista",
  outra: "Outra função",
};

export const COUNCIL_TYPES = ["CRM", "COREN", "CRO", "outro"] as const;
export type CouncilType = (typeof COUNCIL_TYPES)[number];

export const UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

export type Specialty = { id: string; name: string; kind: "especialidade" | "area_de_atuacao" | "outra" };

export type Professional = {
  id: string;
  organization_id: string;
  user_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  council_type: CouncilType | null;
  council_number: string | null;
  council_state: string | null;
  default_role: TeamRole;
  notes: string | null;
  active: boolean;
  linked_at: string | null;
  created_at: string;
  updated_at: string;
};

export function councilLabel(p: Pick<Professional, "council_type" | "council_number" | "council_state">) {
  if (!p.council_type || !p.council_number) return null;
  const type = p.council_type === "outro" ? "Registro" : p.council_type;
  return `${type} ${p.council_number}${p.council_state ? `/${p.council_state}` : ""}`;
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** Registro no conselho: tipo e número juntos; UF obrigatória exceto em "outro". */
export const councilSchema = z
  .object({
    council_type: z.preprocess(emptyToNull, z.enum(COUNCIL_TYPES).nullable()),
    council_number: z.preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .regex(/^[0-9A-Za-z.-]{1,20}$/, "Número do registro inválido")
        .transform((v) => v.toUpperCase())
        .nullable(),
    ),
    council_state: z.preprocess(emptyToNull, z.enum(UFS).nullable()),
  })
  .superRefine((v, ctx) => {
    if (Boolean(v.council_type) !== Boolean(v.council_number)) {
      ctx.addIssue({ code: "custom", message: "Informe o conselho e o número do registro juntos" });
    }
    if (v.council_type && v.council_type !== "outro" && !v.council_state) {
      ctx.addIssue({ code: "custom", message: "Informe a UF do registro" });
    }
  });

export const phoneSchema = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{8,20}$/, "Telefone inválido")
    .nullable(),
);

export const emailSchema = z.preprocess(
  (v) => emptyToNull(typeof v === "string" ? v.trim().toLowerCase() : v),
  z.email("E-mail inválido").max(254).nullable(),
);

export const nameSchema = z.string().trim().min(2, "Informe o nome").max(120, "Nome muito longo");

export const specialtyIdsSchema = z.array(z.uuid()).max(10, "Escolha no máximo 10 especialidades");

/** Limpa o termo de busca para uso seguro num filtro do PostgREST. */
export function sanitizeSearch(q: unknown) {
  if (typeof q !== "string") return "";
  return q
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} @.\-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}
