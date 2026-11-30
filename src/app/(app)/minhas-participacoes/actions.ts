"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireContext } from "@/lib/auth/dal";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";
import { responseNoteSchema } from "@/lib/team";
import { syncMyCalendarLater } from "../cirurgias/team-invites";

export async function respondMyInvite(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireContext("/minhas-participacoes");
  const member = z.uuid().safeParse(formData.get("member_id"));
  const answer = formData.get("answer");
  if (!member.success || (answer !== "aceitar" && answer !== "recusar")) return { error: "Pedido inválido." };
  const note = responseNoteSchema.safeParse(formData.get("note") ?? "");
  if (!note.success) return { error: note.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.rpc("respond_my_team_invite", {
    p_member: member.data,
    p_accept: answer === "aceitar",
    p_note: note.data,
  });
  if (error) return { error: friendlyError(error, "Este convite não está mais disponível.") };
  await syncMyCalendarLater(ctx.userId);
  revalidatePath("/minhas-participacoes");
  return { success: answer === "aceitar" ? "Participação confirmada." : "Recusa registrada." };
}
