"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";
import { responseNoteSchema } from "@/lib/team";

const token = z.string().regex(/^[A-Za-z0-9_-]{20,128}$/);

/** Aceitar ou recusar pelo link, com ou sem conta (P2/S15). */
export async function respondTeamInvite(_: FormState, formData: FormData): Promise<FormState> {
  const t = token.safeParse(formData.get("token"));
  const answer = formData.get("answer");
  if (!t.success || (answer !== "aceitar" && answer !== "recusar")) return { error: "Convite inválido." };
  const note = responseNoteSchema.safeParse(formData.get("note") ?? "");
  if (!note.success) return { error: note.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.rpc("respond_team_invite", {
    p_token: t.data,
    p_accept: answer === "aceitar",
    p_note: note.data,
  });
  if (error) return { error: friendlyError(error, "Este convite não está mais disponível.") };
  revalidatePath(`/equipe/${t.data}`);
  return {
    success:
      answer === "aceitar"
        ? "Participação confirmada. Quem convidou já vê sua confirmação."
        : "Recusa registrada. Quem convidou vai procurar outra pessoa.",
  };
}
