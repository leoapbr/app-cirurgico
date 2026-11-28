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
