import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireOrg } from "@/lib/auth/dal";
import { openMembers } from "@/lib/team";
import { loadSurgery, loadTeam } from "../../data";
import { StepShell } from "../../surgery-ui";
import { TeamPanel } from "../../team-panel";

export const metadata: Metadata = { title: "Equipe" };

/** Etapa 4 do rascunho: montar a equipe. Os convites saem ao agendar. */
export default async function EquipeStepPage({ params }: PageProps<"/cirurgias/[id]/equipe">) {
  const { id } = await params;
  const ctx = await requireOrg(`/cirurgias/${id}/equipe`);
  const b = await loadSurgery(ctx, id);
  if (b.surgery.status !== "rascunho") redirect(`/cirurgias/${id}?aba=equipe`);
  const team = await loadTeam(b);

  return (
    <StepShell b={b} current="equipe" teamDone={openMembers(team.members).length > 0}>
      <TeamPanel b={b} team={team} />
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild>
          <Link href={`/cirurgias/${id}/revisao`}>Seguir para a revisão <ArrowRight aria-hidden /></Link>
        </Button>
        <p className="text-sm text-muted-foreground">A equipe pode ser completada depois de agendar.</p>
      </div>
    </StepShell>
  );
}
