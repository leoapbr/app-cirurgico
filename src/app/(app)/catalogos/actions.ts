"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { phoneSchema } from "@/lib/professionals";

// Quem cadastra: médico, secretária delegada ou admin com MFA (RLS can_manage_catalogs).

const PATH = "/catalogos";
const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optional = (min: number, max: number, label: string) =>
  z.preprocess(emptyToNull, z.string().trim().min(min, `${label} muito curto`).max(max, `${label} muito longo`).nullable());

const hospitalSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do hospital").max(120, "Nome muito longo"),
  unit: optional(2, 80, "Unidade"),
  city: optional(2, 80, "Cidade"),
  state: z.preprocess(emptyToNull, z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF com 2 letras").nullable()),
  cnes: z.preprocess(emptyToNull, z.string().trim().regex(/^\d{7}$/, "CNES tem 7 dígitos").nullable()),
  phone: phoneSchema,
  address: optional(3, 200, "Endereço"),
});

const FIELDS = ["name", "unit", "city", "state", "cnes", "phone", "address"] as const;

function duplicate(err: { code?: string } | null, what: string) {
  return err?.code === "23505" ? `Já existe ${what} com este nome.` : null;
}

export async function createHospital(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = hospitalSchema.safeParse(Object.fromEntries(FIELDS.map((f) => [f, formData.get(f) ?? ""])));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("hospitals").insert({ organization_id: ctx.activeOrg.organization_id, ...parsed.data });
  if (error) return { error: duplicate(error, "um hospital") ?? friendlyError(error) };
  revalidatePath(PATH);
  return { success: "Hospital cadastrado." };
}

export async function setHospitalActive(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z.object({ id: z.uuid(), active: z.enum(["true", "false"]) }).safeParse({ id: formData.get("id"), active: formData.get("active") });
  if (!parsed.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("hospitals")
    .update({ active: parsed.data.active === "true" })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: friendlyError(error, "Você não tem permissão para esta ação.") };
  revalidatePath(PATH);
  return { success: "Salvo." };
}

export async function createProcedure(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z
    .object({
      code: z.preprocess(emptyToNull, z.string().trim().regex(/^[0-9A-Za-z.-]{2,20}$/, "Código: 2 a 20 letras, números, ponto ou hífen").nullable()),
      description: z.string().trim().min(3, "Descreva o procedimento").max(300, "Descrição muito longa"),
      specialty_id: z.preprocess(emptyToNull, z.uuid().nullable()),
    })
    .safeParse({ code: formData.get("code") ?? "", description: formData.get("description") ?? "", specialty_id: formData.get("specialty_id") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("procedures").insert({ organization_id: ctx.activeOrg.organization_id, ...parsed.data });
  if (error) return { error: error.code === "23505" ? "Já existe um procedimento próprio com este código ou descrição." : friendlyError(error) };
  revalidatePath(PATH);
  return { success: "Procedimento próprio cadastrado." };
}

export async function setProcedureActive(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z.object({ id: z.uuid(), active: z.enum(["true", "false"]) }).safeParse({ id: formData.get("id"), active: formData.get("active") });
  if (!parsed.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("procedures")
    .update({ active: parsed.data.active === "true" })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: friendlyError(error, "Você não tem permissão para esta ação.") };
  revalidatePath(PATH);
  return { success: "Salvo." };
}

// Operadoras e planos da organização -----------------------------------------

export async function createPayerPlan(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z
    .object({ payer_id: z.uuid("Escolha a operadora"), name: z.string().trim().min(2, "Informe o nome do plano").max(120, "Nome muito longo") })
    .safeParse({ payer_id: formData.get("payer_id"), name: formData.get("name") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("payer_plans").insert({ organization_id: ctx.activeOrg.organization_id, ...parsed.data });
  if (error) return { error: duplicate(error, "um plano desta operadora") ?? friendlyError(error) };
  revalidatePath(PATH);
  revalidatePath("/pacientes", "layout");
  return { success: "Plano cadastrado. Ele já aparece no cadastro de convênio das pacientes." };
}

export async function createPayer(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z
    .object({
      name: z.string().trim().min(2, "Informe o nome da operadora").max(120, "Nome muito longo"),
      ans_code: z.preprocess(emptyToNull, z.string().trim().regex(/^\d{6}$/, "Registro ANS tem 6 dígitos").nullable()),
      plan: z.string().trim().min(2, "Informe ao menos um plano").max(120, "Nome do plano muito longo"),
    })
    .safeParse({ name: formData.get("name"), ans_code: formData.get("ans_code") ?? "", plan: formData.get("plan") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const org = ctx.activeOrg.organization_id;
  const { data, error } = await supabase
    .from("payers")
    .insert({ organization_id: org, name: parsed.data.name, ans_code: parsed.data.ans_code })
    .select("id")
    .single();
  if (error) return { error: duplicate(error, "uma operadora") ?? friendlyError(error) };
  const { error: planError } = await supabase.from("payer_plans").insert({ organization_id: org, payer_id: (data as { id: string }).id, name: parsed.data.plan });
  if (planError) return { error: friendlyError(planError) };
  revalidatePath(PATH);
  revalidatePath("/pacientes", "layout");
  return { success: "Operadora cadastrada com o plano." };
}

export async function setPayerPlanActive(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z.object({ id: z.uuid(), active: z.enum(["true", "false"]) }).safeParse({ id: formData.get("id"), active: formData.get("active") });
  if (!parsed.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payer_plans")
    .update({ active: parsed.data.active === "true" })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: friendlyError(error, "Você não tem permissão para esta ação.") };
  revalidatePath(PATH);
  return { success: "Salvo." };
}

// Conferência TUSS pela médica ------------------------------------------------

export async function reviewTussCode(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(`${PATH}/tuss`);
  const parsed = z
    .object({
      procedure_id: z.uuid("Escolha o código TUSS"),
      replaces_procedure_id: z.preprocess(emptyToNull, z.uuid().nullable()),
      note: z.preprocess(emptyToNull, z.string().trim().max(300, "Nota muito longa").nullable()),
    })
    .safeParse({
      procedure_id: formData.get("procedure_id"),
      replaces_procedure_id: formData.get("replaces_procedure_id") ?? "",
      note: formData.get("note") ?? "",
    });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("procedure_reviews").insert({ organization_id: ctx.activeOrg.organization_id, ...parsed.data });
  if (error) {
    if (error.code === "23505") return { error: "Este código (ou este item da amostra) já foi conferido. Desfaça a conferência anterior para trocar." };
    return { error: friendlyError(error, "Só médico da organização confere códigos TUSS.") };
  }
  revalidatePath(`${PATH}/tuss`);
  revalidatePath("/cirurgias", "layout");
  return { success: "Código conferido. Ele passa a aparecer primeiro na escolha de procedimentos." };
}

export async function undoTussReview(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(`${PATH}/tuss`);
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("procedure_reviews")
    .delete()
    .eq("id", id.data)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: friendlyError(error, "Só médico da organização desfaz a conferência.") };
  revalidatePath(`${PATH}/tuss`);
  revalidatePath("/cirurgias", "layout");
  return { success: "Conferência desfeita." };
}
