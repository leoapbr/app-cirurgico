import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendMail } from "@/lib/mail";

type Notice = {
  organizationId: string;
  surgeryId: string | null;
  to: string;
  template: string;
  /** Mesma chave = mesmo aviso: o banco garante que sai uma vez só. */
  key: string;
  subject: string;
  text: string;
};

/**
 * Envia um aviso por e-mail com idempotência: reserva a chave no banco
 * (claim_notification), envia e registra o resultado. Se a chave já foi usada,
 * não envia de novo. Falha pode ser tentada outra vez (até 3).
 */
export async function notify(supabase: SupabaseClient, n: Notice): Promise<"enviado" | "sandbox" | "falhou" | "repetido"> {
  const { data: id, error } = await supabase.rpc("claim_notification", {
    p_org: n.organizationId,
    p_surgery: n.surgeryId,
    p_recipient: n.to,
    p_template: n.template,
    p_key: n.key,
  });
  if (error) {
    console.error(`[notify] não reservou ${n.template}: ${error.code}`);
    return "falhou";
  }
  if (!id) return "repetido";
  let status: "enviado" | "sandbox" | "falhou";
  let message: string | null = null;
  try {
    const res = await sendMail({ to: n.to, subject: n.subject, text: n.text });
    status = res.mode === "sandbox" ? "sandbox" : res.delivered ? "enviado" : "falhou";
    if (status === "falhou") message = "Provedor de e-mail recusou o envio";
  } catch {
    status = "falhou";
    message = "Erro ao chamar o provedor de e-mail";
  }
  await supabase.rpc("finish_notification", { p_id: id, p_status: status, p_error: message });
  return status;
}
