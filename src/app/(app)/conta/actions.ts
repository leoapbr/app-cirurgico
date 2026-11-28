"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireContext, requireOrg } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { councilSchema, nameSchema, phoneSchema, specialtyIdsSchema } from "@/lib/professionals";

export async function updateProfile(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireContext("/conta");
  const parsed = z
    .object({
      full_name: z.string().trim().min(2, "Informe seu nome").max(120),
      phone: z
        .string()
        .trim()
        .max(20)
        .regex(/^(\+?[0-9 ()-]{8,20})?$/, "Telefone inválido")
        .transform((v) => v || null),
    })
    .safeParse({ full_name: formData.get("full_name"), phone: formData.get("phone") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update(parsed.data).eq("id", ctx.userId);
  if (error) return { error: friendlyError(error) };
  revalidatePath("/", "layout");
  return { success: "Dados salvos." };
}

export async function changePassword(_: FormState, formData: FormData): Promise<FormState> {
  await requireContext("/conta");
  const parsed = z
    .object({ password: z.string().min(10, "A senha precisa ter ao menos 10 caracteres").max(72), confirm: z.string() })
    .refine((v) => v.password === v.confirm, { message: "As senhas não conferem" })
    .safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: "Não foi possível alterar a senha. Use uma senha diferente da anterior." };
  return { success: "Senha alterada." };
}

/** Médico concede delegação à secretária da organização ativa (matriz S5). */
export async function grantOwnDelegation(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg("/conta");
  if (!ctx.roles.includes("medico")) return { error: "Só médicos concedem a própria delegação." };
  const parsed = z.uuid().safeParse(formData.get("secretary_user_id"));
  if (!parsed.success) return { error: "Escolha a secretária." };
  const supabase = await createClient();
  const { error } = await supabase.from("delegations").insert({
    organization_id: ctx.activeOrg.organization_id,
    secretary_user_id: parsed.data,
    doctor_user_id: ctx.userId,
  });
  if (error) return { error: friendlyError(error) };
  revalidatePath("/conta");
  return { success: "Delegação concedida." };
}

export async function revokeDelegation(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/conta");
  const parsed = z.uuid().safeParse(formData.get("delegation_id"));
  if (!parsed.success) return { error: "Delegação inválida." };
  const supabase = await createClient();
  // O RLS só deixa o próprio médico ou o admin com MFA revogar.
  const { data, error } = await supabase
    .from("delegations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", parsed.data)
    .is("revoked_at", null)
    .select("id");
  if (error || !data?.length) return { error: friendlyError(error, "Delegação não encontrada.") };
  revalidatePath("/conta");
  revalidatePath("/configuracoes");
  return { success: "Delegação revogada." };
}

/**
 * O próprio profissional mantém nome, registro, telefone e especialidades; a
 * mudança vale em todos os cadastros vinculados à conta (todas as organizações).
 */
export async function updateMyProfessionalProfile(_: FormState, formData: FormData): Promise<FormState> {
  await requireContext("/conta");
  const parsed = z
    .object({ full_name: nameSchema, phone: phoneSchema, specialty_ids: specialtyIdsSchema })
    .and(councilSchema)
    .safeParse({
      full_name: formData.get("full_name"),
      phone: formData.get("phone") ?? "",
      specialty_ids: formData.getAll("specialty_ids"),
      council_type: formData.get("council_type") ?? "",
      council_number: formData.get("council_number") ?? "",
      council_state: formData.get("council_state") ?? "",
    });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("update_my_professional_profile", {
    p_full_name: parsed.data.full_name,
    p_phone: parsed.data.phone,
    p_council_type: parsed.data.council_type,
    p_council_number: parsed.data.council_number,
    p_council_state: parsed.data.council_state,
    p_specialty_ids: parsed.data.specialty_ids,
  });
  if (error) {
    if (error.code === "23505") {
      return { error: "Uma das organizações já tem outro cadastro com este registro. Peça a ela para desativar o duplicado." };
    }
    return { error: friendlyError(error) };
  }
  revalidatePath("/conta");
  return { success: `Dados profissionais salvos em ${data} ${data === 1 ? "organização" : "organizações"}.` };
}

export async function unlinkMyProfessional(_: FormState, formData: FormData): Promise<FormState> {
  await requireContext("/conta");
  const parsed = z.uuid().safeParse(formData.get("professional_id"));
  if (!parsed.success) return { error: "Cadastro inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("unlink_my_professional", { p_professional: parsed.data });
  if (error || !data) return { error: friendlyError(error, "Cadastro não encontrado.") };
  revalidatePath("/conta");
  return { success: "Vínculo desfeito. A organização mantém o cadastro, sem ligação com sua conta." };
}

export async function acceptMyProfessionalInvitation(_: FormState, formData: FormData): Promise<FormState> {
  await requireContext("/conta");
  const parsed = z.uuid().safeParse(formData.get("invitation_id"));
  if (!parsed.success) return { error: "Convite inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("accept_my_professional_invitation", { p_invitation: parsed.data });
  if (error) return { error: friendlyError(error, "Convite inválido ou expirado.") };
  revalidatePath("/conta");
  return { success: "Conta vinculada." };
}

export async function declineMyProfessionalInvitation(_: FormState, formData: FormData): Promise<FormState> {
  await requireContext("/conta");
  const parsed = z.uuid().safeParse(formData.get("invitation_id"));
  if (!parsed.success) return { error: "Convite inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("decline_my_professional_invitation", { p_invitation: parsed.data });
  if (error || !data) return { error: "Este convite não está mais disponível." };
  revalidatePath("/conta");
  return { success: "Convite recusado." };
}
