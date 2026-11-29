"use server";

import { revalidatePath } from "next/cache";
import { requireContext } from "@/lib/auth/dal";
import type { FormState } from "@/lib/form-state";
import { revokeToken } from "@/lib/google/client";
import { removeAllEvents, syncCalendar } from "@/lib/google/sync";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

export async function syncGoogleNow(): Promise<FormState> {
  const ctx = await requireContext("/conta");
  const supabase = await createClient();
  const r = await syncCalendar(supabase, ctx.userId, await siteUrl(), { force: true });
  revalidatePath("/conta");
  if (r.state === "ok") {
    const changed = r.created + r.removed;
    if (r.failed) return { error: `${r.failed} ${r.failed === 1 ? "evento não sincronizou" : "eventos não sincronizaram"}. Tente de novo em alguns minutos.` };
    return { success: changed ? `Agenda atualizada: ${r.created} gravados e ${r.removed} removidos no Google.` : "Tudo certo: o Google já estava em dia." };
  }
  if (r.state === "erro") return { error: r.message };
  if (r.state === "sem_conexao") return { error: "Conecte o Google Agenda primeiro." };
  return { error: "A integração com o Google ainda não está configurada neste ambiente." };
}

/** Desconecta: tira do Google os eventos criados pelo app, revoga a permissão e apaga o token. */
export async function disconnectGoogle(): Promise<FormState> {
  const ctx = await requireContext("/conta");
  const supabase = await createClient();
  const refresh = await removeAllEvents(supabase, ctx.userId);
  if (refresh) await revokeToken(refresh);
  const { error } = await supabase.from("calendar_connections").delete().eq("user_id", ctx.userId);
  revalidatePath("/conta");
  return error ? { error: "Não foi possível desconectar. Tente de novo." } : { success: "Google Agenda desconectado. Os eventos criados pelo app foram removidos de lá." };
}
