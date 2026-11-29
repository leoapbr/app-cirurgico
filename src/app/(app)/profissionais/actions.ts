"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { isMailSandbox, sendMail } from "@/lib/mail";
import {
  TEAM_ROLES,
  councilSchema,
  emailSchema,
  nameSchema,
  phoneSchema,
  specialtyIdsSchema,
} from "@/lib/professionals";
import { siteUrl } from "@/lib/site-url";
import { newInviteToken } from "@/lib/tokens";

const PATH = "/profissionais";

// Toda ação abaixo roda com a sessão da pessoa: o RLS decide quem pode
// (médico, secretária com delegação, admin com MFA). Aqui só validamos a entrada.

const baseSchema = z
  .object({
    full_name: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    default_role: z.enum(TEAM_ROLES),
    notes: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(500).nullable()),
  })
  .and(councilSchema);

function readBase(formData: FormData) {
  return baseSchema.safeParse({
    full_name: formData.get("full_name"),
    email: formData.get("email") ?? "",
    phone: formData.get("phone") ?? "",
    default_role: formData.get("default_role"),
    notes: formData.get("notes") ?? "",
    council_type: formData.get("council_type") ?? "",
    council_number: formData.get("council_number") ?? "",
    council_state: formData.get("council_state") ?? "",
  });
}

function duplicateMessage(err: { code?: string; message?: string } | null) {
  if (err?.code !== "23505") return null;
  if (/council/.test(err.message ?? "")) return "Já existe um profissional com este registro no conselho nesta organização.";
  if (/email/.test(err.message ?? "")) return "Já existe um profissional com este e-mail nesta organização.";
  return "Este profissional já está cadastrado.";
}

export async function createProfessional(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = readBase(formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const specialties = specialtyIdsSchema.safeParse(formData.getAll("specialty_ids"));
  if (!specialties.success) return { error: specialties.error.issues[0].message };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("professionals")
    .insert({ organization_id: ctx.activeOrg.organization_id, ...parsed.data })
    .select("id")
    .single();
  if (error || !data) return { error: duplicateMessage(error) ?? friendlyError(error) };

  if (specialties.data.length) {
    const { error: specError } = await supabase
      .from("professional_specialties")
      .insert(specialties.data.map((specialty_id) => ({ professional_id: data.id, specialty_id })));
    if (specError) return { error: "Profissional salvo, mas não foi possível gravar as especialidades. Edite o cadastro." };
  }
  revalidatePath(PATH);
  redirect(`${PATH}/${data.id}?criado=1`);
}

/**
 * Edição pela organização. Se o profissional já vinculou a conta, nome, e-mail,
 * registro e especialidades são dele: só função padrão, telefone e observações mudam.
 */
export async function updateProfessional(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const id = z.uuid().safeParse(formData.get("professional_id"));
  if (!id.success) return { error: "Profissional inválido." };
  const supabase = await createClient();
  const { data: current } = await supabase
    .from("professionals")
    .select("id, user_id")
    .eq("id", id.data)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .maybeSingle();
  if (!current) return { error: "Profissional não encontrado." };

  let patch: Record<string, unknown>;
  let specialtyIds: string[] | null = null;
  if (current.user_id) {
    const parsed = z
      .object({
        phone: phoneSchema,
        default_role: z.enum(TEAM_ROLES),
        notes: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(500).nullable()),
      })
      .safeParse({ phone: formData.get("phone") ?? "", default_role: formData.get("default_role"), notes: formData.get("notes") ?? "" });
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    patch = parsed.data;
  } else {
    const parsed = readBase(formData);
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    const specialties = specialtyIdsSchema.safeParse(formData.getAll("specialty_ids"));
    if (!specialties.success) return { error: specialties.error.issues[0].message };
    patch = parsed.data;
    specialtyIds = specialties.data;
  }

  const { data, error } = await supabase
    .from("professionals")
    .update(patch)
    .eq("id", id.data)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: duplicateMessage(error) ?? friendlyError(error, "Você não tem permissão para esta ação.") };

  if (specialtyIds) {
    const { data: existing } = await supabase
      .from("professional_specialties")
      .select("specialty_id")
      .eq("professional_id", id.data);
    const have = new Set((existing ?? []).map((r) => r.specialty_id as string));
    const want = new Set(specialtyIds);
    const toRemove = [...have].filter((s) => !want.has(s));
    const toAdd = [...want].filter((s) => !have.has(s));
    if (toRemove.length) {
      const { error: delError } = await supabase
        .from("professional_specialties")
        .delete()
        .eq("professional_id", id.data)
        .in("specialty_id", toRemove);
      if (delError) return { error: friendlyError(delError) };
    }
    if (toAdd.length) {
      const { error: insError } = await supabase
        .from("professional_specialties")
        .insert(toAdd.map((specialty_id) => ({ professional_id: id.data, specialty_id })));
      if (insError) return { error: friendlyError(insError) };
    }
  }
  revalidatePath(`${PATH}/${id.data}`);
  revalidatePath(PATH);
  return { success: "Cadastro atualizado." };
}

export async function setProfessionalActive(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z
    .object({ professional_id: z.uuid(), active: z.enum(["true", "false"]) })
    .safeParse({ professional_id: formData.get("professional_id"), active: formData.get("active") });
  if (!parsed.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("professionals")
    .update({ active: parsed.data.active === "true" })
    .eq("id", parsed.data.professional_id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("id");
  if (error || !data?.length) return { error: friendlyError(error, "Você não tem permissão para esta ação.") };
  revalidatePath(`${PATH}/${parsed.data.professional_id}`);
  revalidatePath(PATH);
  return { success: parsed.data.active === "true" ? "Profissional reativado." : "Profissional desativado. Convites abertos foram cancelados." };
}

/** Convite para o profissional ligar a própria conta a este cadastro (7 dias, S14). */
export async function inviteProfessional(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const id = z.uuid().safeParse(formData.get("professional_id"));
  if (!id.success) return { error: "Profissional inválido." };
  const supabase = await createClient();
  const { data: prof } = await supabase
    .from("professionals")
    .select("id, full_name, email")
    .eq("id", id.data)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .maybeSingle();
  if (!prof) return { error: "Profissional não encontrado." };

  const { token, hash } = newInviteToken();
  // O e-mail do convite é sempre o do cadastro; o banco ignora outro valor.
  const { error } = await supabase.from("professional_invitations").insert({
    organization_id: ctx.activeOrg.organization_id,
    professional_id: prof.id,
    token_hash: hash,
  });
  if (error) {
    if (error.code === "23505") return { error: "Já existe um convite pendente para este profissional." };
    return { error: friendlyError(error) };
  }

  const link = `${await siteUrl()}/convite/profissional/${token}`;
  if (prof.email) {
    await sendMail({
      to: prof.email,
      subject: `${ctx.activeOrg.organization.name} adicionou você como profissional`,
      text:
        `${ctx.activeOrg.organization.name} cadastrou você no diretório de profissionais e convida você a vincular sua conta.\n\n` +
        `Vinculando, você mantém seus dados (registro, especialidades) atualizados e, nas próximas versões, recebe os convites de cirurgia.\n` +
        `Vincular não dá acesso aos dados da organização.\n\nAceite ou recuse em: ${link}\n\nO link vale por 7 dias.`,
    });
  }
  if (isMailSandbox()) {
    // Sem revalidar: a página trocaria o formulário pela situação do convite e o link sumiria
    // antes de ser copiado. A tela atualiza quando a pessoa clica em "Concluir".
    return { success: "Convite criado. Modo demonstração: nenhum e-mail foi enviado; copie o link abaixo.", data: { link } };
  }
  revalidatePath(`${PATH}/${prof.id}`);
  return { success: "Convite enviado por e-mail." };
}

export async function extendProfessionalInvitation(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z
    .object({ invitation_id: z.uuid(), days: z.coerce.number().int().min(1).max(30) })
    .safeParse({ invitation_id: formData.get("invitation_id"), days: formData.get("days") ?? 7 });
  if (!parsed.success) return { error: "Prazo inválido." };
  const expires = new Date(Date.now() + parsed.data.days * 86_400_000).toISOString();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("professional_invitations")
    .update({ expires_at: expires })
    .eq("id", parsed.data.invitation_id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("professional_id");
  if (error || !data?.length) return { error: friendlyError(error, "Convite não encontrado.") };
  revalidatePath(`${PATH}/${data[0].professional_id}`);
  return { success: "Prazo prorrogado." };
}

export async function revokeProfessionalInvitation(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const parsed = z.uuid().safeParse(formData.get("invitation_id"));
  if (!parsed.success) return { error: "Convite inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("professional_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", parsed.data)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .select("professional_id");
  if (error || !data?.length) return { error: friendlyError(error, "Convite não encontrado.") };
  revalidatePath(`${PATH}/${data[0].professional_id}`);
  return { success: "Convite cancelado." };
}

/** Membro entra no diretório da organização ativa já vinculado à própria conta. */
export async function addMeToDirectory(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg(PATH);
  const role = z.enum(TEAM_ROLES).safeParse(formData.get("default_role"));
  if (!role.success) return { error: "Escolha sua função." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_me_to_directory", {
    p_org: ctx.activeOrg.organization_id,
    p_default_role: role.data,
  });
  if (error || !data) return { error: friendlyError(error) };
  revalidatePath(PATH);
  redirect(`${PATH}/${data}`);
}
