"use client";

import { ActionForm } from "@/components/action-form";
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
      renderSuccess={(s) => (s.data?.link ? <InviteLink link={s.data.link} /> : null)}
    >
      <input type="hidden" name="surgery_id" value={surgeryId} />
      <input type="hidden" name="member_id" value={memberId} />
      <Field label="Nova data limite (opcional)" htmlFor={`exp-${memberId}`} hint="Sem data, vale 7 dias. Nunca passa do dia da cirurgia.">
        <Input id={`exp-${memberId}`} name="expires_date" type="date" min={minDate} max={maxDate} />
      </Field>
    </ActionForm>
  );
}
