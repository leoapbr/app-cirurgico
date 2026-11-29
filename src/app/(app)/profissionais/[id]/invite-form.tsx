"use client";

import { ActionForm } from "@/components/action-form";
import { inviteProfessional } from "../actions";
import { InviteLink } from "../../configuracoes/invite-link";

// Precisa ser componente de cliente: renderSuccess é uma função, e funções não podem ser
// passadas de um Server Component para o ActionForm (em produção a página dava erro 500).
export function ProfessionalInviteForm({ professionalId }: { professionalId: string }) {
  return (
    <ActionForm
      action={inviteProfessional}
      submitLabel="Enviar convite"
      renderSuccess={(s) => (s.data?.link ? <InviteLink link={s.data.link} /> : null)}
    >
      <input type="hidden" name="professional_id" value={professionalId} />
    </ActionForm>
  );
}
