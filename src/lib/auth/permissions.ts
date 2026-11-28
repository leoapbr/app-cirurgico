import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppContext, Membership } from "@/lib/auth/dal";

/**
 * Quem cadastra e edita profissionais na organização ativa: médico, admin com MFA
 * ou secretária com delegação ativa. Só decide o que a tela mostra; o banco
 * aplica a mesma regra no RLS (app_private.can_manage_professionals).
 */
export async function canManageProfessionals(
  ctx: AppContext & { activeOrg: Membership },
  supabase: SupabaseClient,
): Promise<boolean> {
  if (ctx.roles.includes("medico")) return true;
  if (ctx.roles.includes("admin") && ctx.aal === "aal2") return true;
  if (!ctx.roles.includes("secretaria")) return false;
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("delegations")
    .select("id")
    .eq("organization_id", ctx.activeOrg.organization_id)
    .eq("secretary_user_id", ctx.userId)
    .is("revoked_at", null)
    .lte("starts_at", now)
    .or(`ends_at.is.null,ends_at.gt.${now}`)
    .limit(1);
  return Boolean(data?.length);
}

export type DoctorOption = { doctor_id: string; full_name: string; can_write: boolean };

/**
 * Médicos cujos pacientes a pessoa vê na organização ativa: ela mesma (se for médica)
 * e quem a delegou. `can_write` = pode cadastrar e editar (delegação "operar").
 * O banco aplica a mesma regra no RLS (app_private.can_act_for_doctor).
 */
export async function patientDoctorOptions(
  ctx: AppContext & { activeOrg: Membership },
  supabase: SupabaseClient,
): Promise<DoctorOption[]> {
  if (!ctx.roles.includes("medico") && !ctx.roles.includes("secretaria")) return [];
  const { data } = await supabase.rpc("patient_doctor_options", { p_org: ctx.activeOrg.organization_id });
  return (data as DoctorOption[] | null) ?? [];
}
