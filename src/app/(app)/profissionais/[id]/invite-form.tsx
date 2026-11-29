"use client";

import { useRouter } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { inviteProfessional } from "../actions";
import { InviteLink } from "../../configuracoes/invite-link";

// Precisa ser componente de cliente: renderSuccess é uma função, e funções não podem ser
// passadas de um Server Component para o ActionForm (em produção a página dava erro 500).
export function ProfessionalInviteForm({ professionalId }: { professionalId: string }) {
  return (
    <ActionForm
      action={inviteProfessional}
      submitLabel="Enviar convite"
      renderSuccess={(s) => (s.data?.link ? <LinkThenRefresh link={s.data.link} /> : null)}
    >
      <input type="hidden" name="professional_id" value={professionalId} />
    </ActionForm>
  );
}

// No modo demonstração a ação não revalida a página, para o link não sumir antes de ser
// copiado. "Concluir" recarrega e mostra a situação do convite (pendente, vence em...).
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
