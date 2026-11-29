import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { LATERALITY_LABEL, durationLabel, formatDateTimeSP, missingToSchedule } from "@/lib/surgeries";
import { discardDraft, scheduleSurgery } from "../../actions";
import { loadSurgery, loadTeam, loadWarnings } from "../../data";
import { TEAM_ROLE_LABEL, openMembers } from "@/lib/team";
import { StepShell, Warnings } from "../../surgery-ui";

export const metadata: Metadata = { title: "Revisão" };

function Row({ label, href, children }: { label: string; href?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[200px_1fr_auto] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-[0.9375rem]">{children}</dd>
      {href && <Link href={href} className="text-sm font-semibold text-primary hover:underline">Alterar</Link>}
    </div>
  );
}

export default async function RevisaoPage({ params }: PageProps<"/cirurgias/[id]/revisao">) {
  const { id } = await params;
  const ctx = await requireOrg(`/cirurgias/${id}/revisao`);
  const b = await loadSurgery(ctx, id);
  if (!b.canWrite || b.surgery.status !== "rascunho") redirect(`/cirurgias/${id}`);
  const [warnings, team] = await Promise.all([loadWarnings(b), loadTeam(b)]);
  const members = openMembers(team.members);
  const toInvite = members.filter((m) => m.status === "pendente" && m.professional?.email).length;
  const s = b.surgery;
  const missing = missingToSchedule(s, b.procedures.length, b.patient?.active ?? false);
  const base = `/cirurgias/${s.id}`;

  return (
    <StepShell b={b} current="revisao">
      <div className="grid max-w-3xl gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Revise antes de agendar</CardTitle>
            <CardDescription>
              Ao agendar, a cirurgia entra na agenda do médico e das secretárias delegadas
              {toInvite > 0 ? ` e ${toInvite === 1 ? "1 convite sai" : `${toInvite} convites saem`} por e-mail para a equipe` : ""}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Row label="Médico responsável">{b.doctorName}</Row>
              <Row label="Especialidade" href={`${base}/dados`}>{b.specialty?.name ?? "Não informada"}</Row>
              <Row label="Convênio" href={`${base}/dados`}>
                {b.insurance?.plan ? `${b.insurance.plan.payer?.name} · ${b.insurance.plan.name} · ${b.insurance.card_number}` : "Particular / sem convênio"}
              </Row>
              <Row label="Procedimentos" href={`${base}/procedimentos`}>
                {b.procedures.length === 0 ? (
                  <span className="text-muted-foreground">Nenhum</span>
                ) : (
                  <ul className="grid gap-1">
                    {b.procedures.map((p) => (
                      <li key={p.id}>
                        {p.description}
                        <span className="text-sm text-muted-foreground">
                          {p.quantity > 1 && ` · ${p.quantity}x`}
                          {p.laterality !== "nao_se_aplica" && ` · ${LATERALITY_LABEL[p.laterality]}`}
                          {p.is_primary && " · principal"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Row>
              <Row label="Hospital" href={`${base}/local`}>
                {b.hospital ? `${b.hospital.name}${b.hospital.unit ? ` · ${b.hospital.unit}` : ""}` : <span className="text-muted-foreground">A definir</span>}
              </Row>
              <Row label="Data e horário" href={`${base}/local`}>
                {s.scheduled_start ? (
                  <span className="tabular">{formatDateTimeSP(s.scheduled_start)} · {durationLabel(s.duration_minutes)}</span>
                ) : (
                  <span className="text-muted-foreground">A definir</span>
                )}
              </Row>
              {s.admin_notes && <Row label="Observações" href={`${base}/local`}>{s.admin_notes}</Row>}
              <Row label="Equipe" href={`${base}/equipe`}>
                {members.length === 0 ? (
                  <span className="text-muted-foreground">Ninguém ainda (dá para montar depois de agendar)</span>
                ) : (
                  <ul className="grid gap-1">
                    {members.map((m) => (
                      <li key={m.id}>
                        {m.professional?.full_name} <span className="text-sm text-muted-foreground">· {TEAM_ROLE_LABEL[m.role]}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Row>
            </dl>
          </CardContent>
        </Card>

        <Warnings warnings={warnings} />

        {missing.length > 0 ? (
          <div role="status" className="flex items-start gap-3 rounded-md border bg-card px-4 py-3 text-sm">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
            <p>Para agendar, falta {missing.join(", ")}. O rascunho continua salvo.</p>
          </div>
        ) : (
          <ActionForm action={scheduleSurgery} submitLabel="Confirmar agendamento" pendingLabel="Agendando…">
            <input type="hidden" name="surgery_id" value={s.id} />
            <input type="hidden" name="version" value={s.version} />
          </ActionForm>
        )}

        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-destructive">Descartar este rascunho</summary>
          <ActionForm action={discardDraft} submitLabel="Descartar rascunho" variant="destructive" className="mt-3">
            <input type="hidden" name="surgery_id" value={s.id} />
            <p className="text-muted-foreground">O rascunho e o histórico dele são apagados. Cirurgias agendadas não se apagam: elas são canceladas.</p>
          </ActionForm>
        </details>
      </div>
    </StepShell>
  );
}
