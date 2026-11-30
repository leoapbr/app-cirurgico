"use client";

import { useRouter } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/field";
import { Input } from "@/components/ui/input";
import { InviteLink } from "../configuracoes/invite-link";
import { resendTeamInvite } from "./team-actions";

// Componente de cliente: renderSuccess é função e não pode vir de um Server Component.
export function ResendInviteForm({ surgeryId, memberId, maxDate, minDate }: { surgeryId: string; memberId: string; maxDate: string; minDate: string }) {
  return (
    <ActionForm
      action={resendTeamInvite}
      submitLabel="Reenviar convite"
      pendingLabel="Enviando…"
      variant="outline"
      size="sm"
      renderSuccess={(s) => (s.data?.link ? <LinkThenRefresh link={s.data.link} /> : null)}
    >
      <input type="hidden" name="surgery_id" value={surgeryId} />
      <input type="hidden" name="member_id" value={memberId} />
      <Field label="Nova data limite (opcional)" htmlFor={`exp-${memberId}`} hint="Sem data, vale 7 dias. Nunca passa do dia da cirurgia.">
        <Input id={`exp-${memberId}`} name="expires_date" type="date" min={minDate} max={maxDate} />
      </Field>
    </ActionForm>
  );
}

// Mesmo padrão do convite de profissional: o link não fica guardado, então a página só
// atualiza (mostrando "vale até…") quando a pessoa clica em "Concluir".
function LinkThenRefresh({ link }: { link: string }) {
  const router = useRouter();
  return (
    <div className="grid gap-2">
      <InviteLink link={link} />
      <p className="text-xs text-muted-foreground">O link não fica guardado: copie antes de concluir.</p>
      <div>
        <Button type="button" size="sm" onClick={() => router.refresh()}>
          Concluir
        </Button>
      </div>
    </div>
  );
}
