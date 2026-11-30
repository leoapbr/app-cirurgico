import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlanOption } from "@/app/(app)/pacientes/patient-fields";

/**
 * Planos que a organização pode usar num convênio novo: os do catálogo global
 * (Bradesco Saúde, Care Plus, Omint) e os que ela mesma cadastrou, só de
 * operadoras ativas. As fictícias da fatia C ficaram inativas.
 */
export async function loadPlanOptions(supabase: SupabaseClient, orgId: string): Promise<PlanOption[]> {
  const { data } = await supabase
    .from("payer_plans")
    .select("id, name, payer:payers!inner(name, active)")
    .eq("active", true)
    .eq("payer.active", true)
    .or(`organization_id.is.null,organization_id.eq.${orgId}`);
  return ((data as unknown as PlanOption[] | null) ?? []).sort((a, b) =>
    `${a.payer?.name}${a.name}`.localeCompare(`${b.payer?.name}${b.name}`, "pt-BR"),
  );
}
