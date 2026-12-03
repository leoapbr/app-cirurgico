"use client";

import { ActionForm } from "@/components/action-form";
import { InviteLink } from "../configuracoes/invite-link";
import { revealSurveyLink } from "./followup-actions";

/** Mostra o link da pesquisa para mandar à paciente enquanto o envio é simulado. */
export function SurveyLinkForm({ surgeryId }: { surgeryId: string }) {
  return (
    <ActionForm
      action={revealSurveyLink}
      submitLabel="Mostrar link da pesquisa"
      size="sm"
      variant="outline"
      renderSuccess={(s) => (s.data?.link ? <InviteLink link={s.data.link} /> : null)}
    >
      <input type="hidden" name="surgery_id" value={surgeryId} />
    </ActionForm>
  );
}
