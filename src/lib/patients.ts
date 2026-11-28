import { z } from "zod";
import { emailSchema, nameSchema, phoneSchema } from "@/lib/professionals";

export const LEGAL_BASES = ["tutela_saude", "consentimento", "obrigacao_legal", "exercicio_direitos"] as const;
export type LegalBasis = (typeof LEGAL_BASES)[number];

/** Bases legais da LGPD para dado de saúde (art. 11). */
export const LEGAL_BASIS_LABEL: Record<LegalBasis, string> = {
  tutela_saude: "Tutela da saúde (art. 11, II, f)",
  consentimento: "Consentimento do paciente (art. 11, I)",
  obrigacao_legal: "Obrigação legal ou regulatória (art. 11, II, a)",
  exercicio_direitos: "Exercício regular de direitos (art. 11, II, d)",
};

export const ACCOMMODATIONS = ["nao_informado", "enfermaria", "apartamento"] as const;
export type Accommodation = (typeof ACCOMMODATIONS)[number];
export const ACCOMMODATION_LABEL: Record<Accommodation, string> = {
  nao_informado: "Não informada",
  enfermaria: "Enfermaria",
  apartamento: "Apartamento",
};

/** Ficha completa (só via get_patient, que registra a leitura). */
export type Patient = {
  id: string;
  organization_id: string;
  responsible_doctor_id: string;
  full_name: string;
  social_name: string | null;
  birth_date: string;
  cpf: string | null;
  phone: string | null;
  email: string | null;
  guardian_name: string | null;
  guardian_relationship: string | null;
  guardian_phone: string | null;
  legal_basis: LegalBasis;
  consent_recorded_at: string | null;
  notes: string | null;
  is_synthetic: boolean;
  active: boolean;
  inactivated_at: string | null;
  inactive_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type PatientInsurance = {
  id: string;
  payer_plan_id: string;
  card_number: string;
  valid_until: string | null;
  accommodation: Accommodation;
  active: boolean;
  created_at: string;
  plan: { name: string; payer: { name: string } | null } | null;
};

export function onlyDigits(v: string) {
  return v.replace(/\D/g, "");
}

/** Dígitos verificadores do CPF (mesma regra de app_private.cpf_is_valid). */
export function isValidCpf(value: string) {
  const cpf = onlyDigits(value);
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const d = cpf.split("").map(Number);
  const dv = (len: number) => {
    const s = d.slice(0, len).reduce((acc, n, i) => acc + n * (len + 1 - i), 0);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === d[9] && dv(10) === d[10];
}

export function formatCpf(cpf: string | null | undefined) {
  if (!cpf) return "—";
  const d = onlyDigits(cpf);
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : cpf;
}

/** Termo de busca parece um CPF completo (com ou sem máscara)? */
export function looksLikeCpf(q: string) {
  return /^[\d.\-\s]+$/.test(q) && onlyDigits(q).length === 11;
}

/** Idade em anos completos na data de referência (padrão: hoje, em São Paulo). */
export function ageOn(birthDate: string, today: Date = new Date()) {
  const ref = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(today); // YYYY-MM-DD
  const [y, m, d] = birthDate.split("-").map(Number);
  const [ty, tm, td] = ref.split("-").map(Number);
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age -= 1;
  return age;
}

export function ageLabel(birthDate: string, today?: Date) {
  const a = ageOn(birthDate, today);
  return a === 1 ? "1 ano" : `${a} anos`;
}

export function formatDate(date: string | null | undefined) {
  if (!date) return "—";
  const [y, m, d] = date.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Nome de tratamento: nome social, quando houver (Decreto 8.727/2016). */
export function displayName(p: { full_name: string; social_name: string | null }) {
  return p.social_name ?? p.full_name;
}

/**
 * Visão mínima para auxiliar e instrumentador (matriz S7): só iniciais e idade.
 * "Maria da Silva Souza", 37 → "M. S. S., 37 anos".
 */
export function minimalPatientLabel(fullName: string, birthDate: string, today?: Date) {
  const initials = fullName
    .split(/\s+/)
    .filter((w) => w && !/^(d[aeo]s?|e)$/i.test(w))
    .map((w) => `${w[0].toUpperCase()}.`)
    .join(" ");
  return `${initials}, ${ageLabel(birthDate, today)}`;
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optionalText = (min: number, max: number, label: string) =>
  z.preprocess(emptyToNull, z.string().trim().min(min, `${label} muito curto`).max(max, `${label} muito longo`).nullable());

export const cpfSchema = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .refine(isValidCpf, "CPF inválido. Confira os dígitos")
    .transform(onlyDigits)
    .nullable(),
);

export const birthDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data de nascimento")
  .refine((v) => v >= "1900-01-01", "Data de nascimento inválida")
  .refine((v) => v <= new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()), "A data de nascimento não pode estar no futuro");

export const patientSchema = z
  .object({
    full_name: nameSchema,
    social_name: optionalText(2, 120, "Nome social"),
    birth_date: birthDateSchema,
    cpf: cpfSchema,
    phone: phoneSchema,
    email: emailSchema,
    guardian_name: optionalText(2, 120, "Nome do responsável"),
    guardian_relationship: optionalText(2, 40, "Parentesco"),
    guardian_phone: phoneSchema,
    legal_basis: z.enum(LEGAL_BASES),
    notes: z.preprocess(emptyToNull, z.string().trim().max(500, "Observações: no máximo 500 caracteres").nullable()),
  })
  .superRefine((v, ctx) => {
    if (!v.guardian_name && (v.guardian_relationship || v.guardian_phone)) {
      ctx.addIssue({ code: "custom", message: "Informe o nome do responsável" });
    }
  });

export const insuranceSchema = z.object({
  payer_plan_id: z.uuid("Escolha o plano"),
  card_number: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z. -]{4,30}$/, "Número da carteirinha inválido"),
  valid_until: z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Validade inválida").nullable()),
  accommodation: z.enum(ACCOMMODATIONS),
});

const FIELDS = [
  "full_name",
  "social_name",
  "birth_date",
  "cpf",
  "phone",
  "email",
  "guardian_name",
  "guardian_relationship",
  "guardian_phone",
  "legal_basis",
  "notes",
] as const;

export function readPatientForm(formData: FormData) {
  return patientSchema.safeParse(Object.fromEntries(FIELDS.map((f) => [f, formData.get(f) ?? ""])));
}
