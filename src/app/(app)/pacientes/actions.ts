"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { insuranceSchema, readPatientForm } from "@/lib/patients";

const PATH = "/pacientes";

// Toda ação roda com a sessão da pessoa: o RLS decide quem pode (médico
// responsável ou secretária com delegação "operar"). Aqui só validamos a entrada.

const ALREADY_REGISTERED =
  "Já existe um paciente com este CPF nesta organização, sob outro médico. Peça acesso ao médico responsável.";

function duplicateMessage(err: { code?: string; message?: string } | null) {
  if (err?.code !== "23505") return null;
  if (/cpf/.test(err.message ?? "")) return ALREADY_REGISTERED;
  if (/one_active_plan/.test(err.message ?? "")) return "Este plano já está ativo para o paciente.";
  return "Registro duplicado.";
}

function readInsurance(formData: FormData) {
  return insuranceSchema.safeParse({
    payer_plan_id: formData.get("payer_plan_id"),
    card_number: formData.get("card_number") ?? "",
    valid_until: formData.get("valid_until") ?? "",
    accommodation: formData.get("accommodation") ?? "nao_informado",
  });
}

export async function createPatient(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = readPatientForm(formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const doctor = z.uuid().safeParse(formData.get("responsible_doctor_id"));
  if (!doctor.success) return { error: "Escolha o médico responsável." };

  const withInsurance = Boolean(String(formData.get("payer_plan_id") ?? ""));
  const insurance = withInsurance ? readInsurance(formData) : null;
  if (insurance && !insurance.success) return { error: insurance.error.issues[0].message };

  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;

  // S10: antes de gravar, avisa se o CPF já existe, sem mostrar de quem é.
  if (parsed.data.cpf) {
    const { data: check, error } = await supabase.rpc("check_patient_cpf", { p_org: orgId, p_cpf: parsed.data.cpf });
    if (error) return { error: friendlyError(error) };
    const result = (check as { status: string; patient_id: string | null }[] | null)?.[0];
    if (result?.status === "acessivel") {
      redirect(`${PATH}/${result.patient_id}?ja_cadastrado=1`);
    }
    if (result?.status === "ja_cadastrado") return { error: ALREADY_REGISTERED };
  }

  const { data, error } = await supabase
    .from("patients")
    .insert({ organization_id: orgId, responsible_doctor_id: doctor.data, ...parsed.data })
    .select("id")
    .single();
  if (error || !data) return { error: duplicateMessage(error) ?? friendlyError(error) };

  if (insurance?.success) {
    const { error: insError } = await supabase.from("patient_insurances").insert({ patient_id: data.id, ...insurance.data });
    if (insError) {
      redirect(`${PATH}/${data.id}?criado=1&convenio=erro`);
    }
  }
  revalidatePath(PATH);
  redirect(`${PATH}/${data.id}?criado=1`);
}

export async function updatePatient(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const id = z.uuid().safeParse(formData.get("patient_id"));
  if (!id.success) return { error: "Paciente inválido." };
  const parsed = readPatientForm(formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("patients")
    .update(parsed.data)
    .eq("id", id.data)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: duplicateMessage(error) ?? friendlyError(error, "Você não tem permissão para esta ação.") };
  revalidatePath(`${PATH}/${id.data}`);
  revalidatePath(PATH);
  return { success: "Dados atualizados." };
}

export async function setPatientActive(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z
    .object({
      patient_id: z.uuid(),
      active: z.enum(["true", "false"]),
      inactive_reason: z.string().trim().max(300, "Motivo muito longo"),
    })
    .safeParse({
      patient_id: formData.get("patient_id"),
      active: formData.get("active"),
      inactive_reason: formData.get("inactive_reason") ?? "",
    });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const activate = parsed.data.active === "true";
  if (!activate && parsed.data.inactive_reason.length < 3) return { error: "Informe o motivo da inativação." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("patients")
    .update(activate ? { active: true } : { active: false, inactive_reason: parsed.data.inactive_reason })
    .eq("id", parsed.data.patient_id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: friendlyError(error, "Você não tem permissão para esta ação.") };
  revalidatePath(`${PATH}/${parsed.data.patient_id}`);
  revalidatePath(PATH);
  return { success: activate ? "Paciente reativado." : "Paciente inativado. O cadastro continua guardado." };
}

export async function addInsurance(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const id = z.uuid().safeParse(formData.get("patient_id"));
  if (!id.success) return { error: "Paciente inválido." };
  const parsed = readInsurance(formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("patient_insurances").insert({ patient_id: id.data, ...parsed.data });
  if (error) return { error: duplicateMessage(error) ?? friendlyError(error) };
  revalidatePath(`${PATH}/${id.data}`);
  revalidatePath(PATH);
  return { success: "Convênio registrado." };
}

export async function setInsuranceActive(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z
    .object({ insurance_id: z.uuid(), active: z.enum(["true", "false"]) })
    .safeParse({ insurance_id: formData.get("insurance_id"), active: formData.get("active") });
  if (!parsed.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("patient_insurances")
    .update({ active: parsed.data.active === "true" })
    .eq("id", parsed.data.insurance_id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("patient_id");
  if (error || !data?.length) return { error: duplicateMessage(error) ?? friendlyError(error, "Você não tem permissão para esta ação.") };
  revalidatePath(`${PATH}/${data[0].patient_id}`);
  revalidatePath(PATH);
  return { success: parsed.data.active === "true" ? "Convênio reativado." : "Convênio encerrado." };
}

/** Pedido de exclusão definitiva (LGPD): quem decide é o admin com MFA (S9). */
export async function requestErasure(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg(PATH);
  const parsed = z
    .object({
      patient_id: z.uuid(),
      reason: z.string().trim().min(10, "Descreva o pedido em ao menos 10 caracteres").max(500, "Motivo muito longo"),
    })
    .safeParse({ patient_id: formData.get("patient_id"), reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_patient_erasure", {
    p_patient: parsed.data.patient_id,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: friendlyError(error) };
  revalidatePath(`${PATH}/${parsed.data.patient_id}`);
  return { success: "Pedido enviado ao administrador da organização." };
}
