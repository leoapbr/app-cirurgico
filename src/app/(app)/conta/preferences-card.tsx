import { ActionForm } from "@/components/action-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireContext } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { savePreferences } from "../comunicacao/actions";

/** Preferências de aviso (opt-out dos lembretes). Avisos transacionais continuam. */
export async function PreferencesCard() {
  const ctx = await requireContext("/conta");
  const supabase = await createClient();
  const { data } = await supabase.from("notification_preferences").select("email_reminders, whatsapp_reminders").eq("user_id", ctx.userId).maybeSingle();
  const prefs = (data as { email_reminders: boolean; whatsapp_reminders: boolean } | null) ?? { email_reminders: true, whatsapp_reminders: false };
  return (
    <Card id="avisos">
      <CardHeader>
        <CardTitle>Avisos e lembretes</CardTitle>
        <CardDescription>
          Os avisos no app sempre chegam. Convite, confirmação de escala e cancelamento também saem por e-mail, mesmo sem lembretes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ActionForm action={savePreferences} submitLabel="Salvar preferências">
          <label className="flex items-start gap-3 text-[0.9375rem]">
            <input type="checkbox" name="email_reminders" defaultChecked={prefs.email_reminders} className="mt-1 size-4 accent-primary" />
            <span>
              Lembretes de cirurgia por e-mail
              <span className="block text-sm text-muted-foreground">Dias antes, 1 dia antes e no dia, quando você confirmou participação.</span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-[0.9375rem]">
            <input type="checkbox" name="whatsapp_reminders" defaultChecked={prefs.whatsapp_reminders} className="mt-1 size-4 accent-primary" />
            <span>
              Lembretes por WhatsApp
              <span className="block text-sm text-muted-foreground">
                Ainda não sai nada: os modelos aguardam aprovação no WhatsApp Business. Usa o telefone do seu cadastro profissional.
              </span>
            </span>
          </label>
        </ActionForm>
      </CardContent>
    </Card>
  );
}
