import { z } from "zod";

// Financeiro (fatia I, PRD módulos 12 e 13). O banco calcula situação,
// totais e honorários; aqui ficam rótulos, formatação e validação.

export type BillingStatus = "a_faturar" | "faturado" | "em_analise" | "pago_parcial" | "pago" | "glosado" | "em_recurso";
export type GlosaStatus = "aberta" | "em_recurso" | "revertida" | "aceita";
type BadgeVariant = "warning" | "success" | "secondary" | "outline" | "destructive";

export const BILLING_STATUSES: BillingStatus[] = ["a_faturar", "faturado", "em_analise", "pago_parcial", "pago", "glosado", "em_recurso"];
export const BILLING_STATUS_LABEL: Record<BillingStatus, string> = {
  a_faturar: "A faturar",
  faturado: "Faturado",
  em_analise: "Em análise",
  pago_parcial: "Pago parcialmente",
  pago: "Pago",
  glosado: "Glosado",
  em_recurso: "Em recurso",
};
export const BILLING_STATUS_BADGE: Record<BillingStatus, BadgeVariant> = {
  a_faturar: "outline",
  faturado: "secondary",
  em_analise: "secondary",
  pago_parcial: "warning",
  pago: "success",
  glosado: "destructive",
  em_recurso: "warning",
};
export const GLOSA_STATUS_LABEL: Record<GlosaStatus, string> = {
  aberta: "Glosada",
  em_recurso: "Em recurso",
  revertida: "Revertida",
  aceita: "Aceita (perdida)",
};

export type SurgeryBilling = {
  id: string;
  payer_label: string;
  expected_amount: string | null;
  billed_amount: string | null;
  billed_on: string | null;
  protocol: string | null;
  in_analysis: boolean;
  notes: string | null;
  status: BillingStatus;
  received: string;
  glosa_open: string;
  glosa_lost: string;
  owed: string;
  pending: string;
};

export type BillingPayment = { id: string; received_on: string; amount: string; note: string | null; created_at: string };
export type BillingGlosa = {
  id: string;
  amount: string;
  reason: string;
  status: GlosaStatus;
  appeal_protocol: string | null;
  appealed_on: string | null;
  resolved_on: string | null;
  recovered_amount: string | null;
  notes: string | null;
  created_at: string;
};
export type Honorarium = {
  professional_id: string;
  professional_name: string;
  role: string | null;
  rule_id: string | null;
  kind: "percentual" | "fixo" | null;
  value: string | null;
  expected: string;
  distributable: string;
  paid: string;
  pending: string;
};
export type HonorariumPayout = { id: string; professional_id: string; paid_on: string; amount: string; note: string | null };

export type HonorariumRule = {
  id: string;
  doctor_id: string | null;
  role: string | null;
  professional_id: string | null;
  procedure_id: string | null;
  kind: "percentual" | "fixo";
  value: string;
  valid_from: string;
  valid_to: string | null;
  active: boolean;
  note: string | null;
};

export type FinanceSummary = {
  contas: number;
  a_faturar: number;
  a_faturar_previsto: string;
  faturado: string;
  recebido: string;
  pendente: string;
  glosado: string;
  em_recurso: string;
  glosa_perdida: string;
  recuperado: string;
  honorarios_previstos: string;
  honorarios_distribuiveis: string;
  honorarios_pagos: string;
};

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** "1234.5" → "R$ 1.234,50". Nulo → "—". */
export function money(v: string | number | null | undefined) {
  if (v === null || v === undefined || v === "") return "—";
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? brl.format(n) : "—";
}

/** Regra em texto: "70%" ou "R$ 150,00". */
export function ruleValueLabel(kind: "percentual" | "fixo" | null, value: string | number | null) {
  if (!kind || value === null) return "Sem regra";
  return kind === "percentual" ? `${Number(value).toLocaleString("pt-BR")}%` : money(value);
}

/** Aceita "1.234,56", "1234,56" ou "1234.56". */
export function parseMoney(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().replace(/^R\$\s*/, "");
  if (!s) return null;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return Number.NaN;
  return Number(normalized);
}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const emptyToNull = (v: unknown) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v);
const amount = (label: string) =>
  z.preprocess(parseMoney, z.number({ message: `${label}: use números, ex.: 1.234,56` }).refine((n) => !Number.isNaN(n), `${label}: use números, ex.: 1.234,56`).refine((n) => n >= 0 && n < 10_000_000_000, `${label} fora do limite`).nullable());
const positive = (label: string) =>
  z.preprocess(parseMoney, z.number({ message: `Informe ${label}` }).refine((n) => !Number.isNaN(n), `${label}: use números, ex.: 1.234,56`).refine((n) => n > 0, `${label} precisa ser maior que zero`));
const date = (msg: string) => z.string().regex(dateRe, msg);
const optDate = z.preprocess(emptyToNull, z.string().regex(dateRe, "Data inválida").nullable());
const optText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, `No máximo ${max} caracteres`).nullable());

export const billingSchema = z
  .object({
    billing_id: z.uuid(),
    surgery_id: z.uuid(),
    expected_amount: amount("Valor previsto"),
    billed_amount: amount("Valor faturado"),
    billed_on: optDate,
    protocol: optText(60),
    in_analysis: z.preprocess((v) => v === "on" || v === "1", z.boolean()),
    notes: optText(1000),
  })
  .refine((v) => (v.billed_amount === null) === (v.billed_on === null), {
    message: "Informe o valor faturado e a data do faturamento juntos",
    path: ["billed_on"],
  });

export const paymentSchema = z.object({
  billing_id: z.uuid(),
  surgery_id: z.uuid(),
  received_on: date("Informe a data do recebimento"),
  amount: positive("o valor recebido"),
  note: optText(500),
});

export const glosaSchema = z.object({
  billing_id: z.uuid(),
  surgery_id: z.uuid(),
  amount: positive("o valor glosado"),
  reason: z.string().trim().min(3, "Diga o motivo da glosa").max(300, "Motivo com no máximo 300 caracteres"),
  notes: optText(500),
});

export const glosaUpdateSchema = z.object({
  glosa_id: z.uuid(),
  surgery_id: z.uuid(),
  status: z.enum(["em_recurso", "revertida", "aceita"]),
  appeal_protocol: optText(60),
  appealed_on: optDate,
  resolved_on: optDate,
  recovered_amount: amount("Valor recuperado"),
  notes: optText(500),
});

export const payoutSchema = z.object({
  billing_id: z.uuid(),
  surgery_id: z.uuid(),
  professional_id: z.uuid(),
  paid_on: date("Informe a data do pagamento"),
  amount: positive("o valor pago"),
  note: optText(300),
});

export const ruleSchema = z
  .object({
    id: z.preprocess(emptyToNull, z.uuid().nullable()),
    doctor_id: z.preprocess(emptyToNull, z.uuid().nullable()),
    role: z.preprocess(emptyToNull, z.enum(["cirurgiao_principal", "auxiliar", "anestesista", "instrumentador", "neonatologista", "outra"]).nullable()),
    professional_id: z.preprocess(emptyToNull, z.uuid().nullable()),
    procedure_id: z.preprocess(emptyToNull, z.uuid().nullable()),
    kind: z.enum(["percentual", "fixo"]),
    value: positive("o valor ou percentual"),
    valid_from: date("Informe o início da vigência"),
    valid_to: optDate,
    note: optText(300),
  })
  .refine((v) => v.role || v.professional_id, { message: "Escolha a função ou o profissional", path: ["role"] })
  .refine((v) => v.kind !== "percentual" || v.value <= 100, { message: "Percentual de no máximo 100%", path: ["value"] })
  .refine((v) => !v.valid_to || v.valid_to >= v.valid_from, { message: "O fim da vigência é antes do início", path: ["valid_to"] });

export type FinanceBreakdownRow = { group_key: string; group_label: string; contas: number; faturado: string; recebido: string; glosado: string; pendente: string };
export type HonorariumReportRow = {
  professional_id: string;
  professional_name: string;
  cirurgias: number;
  previsto: string;
  distribuivel: string;
  pago: string;
  pendente: string;
  sem_regra: number;
};
