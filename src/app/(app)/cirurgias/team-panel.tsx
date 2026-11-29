import { CalendarX2, Mail, Phone, TriangleAlert, UserPlus } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { formatDateTimeSP, formatTimeSP, isOpen, toInputParts, todaySP } from "@/lib/surgeries";
import {
  CONFLICT_STATUS_LABEL,
  MEMBER_STATE_BADGE,
  MEMBER_STATE_LABEL,
  TEAM_ROLES,
  TEAM_ROLE_LABEL,
  TEAM_STATUS_BADGE,
  TEAM_STATUS_LABEL,
  memberState,
  missingRequiredRoles,
  openMembers,
  type TeamMember,
  type TeamRole,
} from "@/lib/team";
import type { SurgeryBundle, TeamBundle } from "./data";
import {
  addResponsibleToTeam,
  addTeamMember,
  ignoreConflict,
  recordTeamResponse,
  removeTeamMember,
  replaceTeamMember,
  sendPendingInvites,
} from "./team-actions";
import { ResendInviteForm } from "./team-forms";

const ROLE_OR_PERSON: Record<string, string> = { ...TEAM_ROLE_LABEL, responsavel: "Médico responsável" };

/** Selos dos subestados de equipe e agenda (calculados no banco). */
export function TeamChips({ team }: { team: Pick<TeamBundle, "teamStatus" | "conflictStatus"> }) {
  return (
    <span className="flex flex-wrap gap-2">
      {team.teamStatus && <Badge variant={TEAM_STATUS_BADGE[team.teamStatus]}>{TEAM_STATUS_LABEL[team.teamStatus]}</Badge>}
      {team.conflictStatus === "conflito" && <Badge variant="destructive">{CONFLICT_STATUS_LABEL.conflito}</Badge>}
      {team.conflictStatus === "ignorado" && <Badge variant="outline">{CONFLICT_STATUS_LABEL.ignorado}</Badge>}
    </span>
  );
}

function MemberDetail({ m }: { m: TeamMember }) {
  const st = memberState({ ...m, email: m.professional?.email ?? m.email });
  const bits: string[] = [];
  if (st === "pendente" && m.expires_at) bits.push(`Convite vale até ${formatDateTimeSP(m.expires_at)}`);
  if (st === "expirado") bits.push("Reenvie com nova data limite");
  if (m.reconfirm && m.status === "pendente") bits.push("Reagendada: pediu reconfirmação");
  if (m.status === "aceito" && m.response_channel === "automatico") bits.push("Médico responsável");
  if ((m.status === "aceito" || m.status === "recusado") && m.response_channel !== "automatico" && m.responded_at) {
    const via = m.response_channel === "manual" ? "registrado pela equipe" : m.response_channel === "link" ? "pelo link" : "pelo app";
    bits.push(`${m.status === "aceito" ? "Confirmou" : "Recusou"} em ${formatDateTimeSP(m.responded_at)} (${via})`);
  }
  return (
    <div className="grid gap-1 text-sm text-muted-foreground">
      {bits.length > 0 && <p>{bits.join(" · ")}</p>}
      {m.response_note && <p className="text-foreground">“{m.response_note}”</p>}
      <p className="flex flex-wrap gap-x-4">
        {m.professional?.email && (
          <span className="inline-flex items-center gap-1"><Mail className="size-3.5" aria-hidden /> {m.professional.email}</span>
        )}
        {m.professional?.phone && (
          <span className="inline-flex items-center gap-1"><Phone className="size-3.5" aria-hidden /> {m.professional.phone}</span>
        )}
      </p>
    </div>
  );
}

function MemberActions({ b, m, team }: { b: SurgeryBundle; m: TeamMember; team: TeamBundle }) {
  const s = b.surgery;
  const st = memberState({ ...m, email: m.professional?.email ?? m.email });
  const others = team.directory.filter((p) => !openMembers(team.members).some((o) => o.professional_id === p.id));
  const canSend = s.status === "agendada" && m.status === "pendente" && Boolean(m.professional?.email);
  const surgeryDay = s.scheduled_start ? toInputParts(s.scheduled_start).date : todaySP();
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-primary">Ações</summary>
      <div className="mt-3 grid gap-5 rounded-md border bg-muted/40 p-4">
        {canSend && <ResendInviteForm surgeryId={s.id} memberId={m.id} minDate={todaySP()} maxDate={surgeryDay} />}
        {m.response_channel !== "automatico" && (
          <ActionForm action={recordTeamResponse} submitLabel="Registrar resposta" variant="outline" size="sm">
            <input type="hidden" name="surgery_id" value={s.id} />
            <input type="hidden" name="member_id" value={m.id} />
            <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
              <Field label="Resposta" htmlFor={`acc-${m.id}`}>
                <Select id={`acc-${m.id}`} name="accept" defaultValue={st === "aceito" ? "nao" : "sim"}>
                  <option value="sim">Confirmou</option>
                  <option value="nao">Recusou</option>
                </Select>
              </Field>
              <Field label="Como chegou" htmlFor={`note-${m.id}`} hint="Ex.: confirmou por telefone com a secretária.">
                <Input id={`note-${m.id}`} name="note" required minLength={3} maxLength={300} />
              </Field>
            </div>
          </ActionForm>
        )}
        {others.length > 0 && (
          <ActionForm action={replaceTeamMember} submitLabel="Substituir" variant="outline" size="sm">
            <input type="hidden" name="surgery_id" value={s.id} />
            <input type="hidden" name="member_id" value={m.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={`Quem entra como ${TEAM_ROLE_LABEL[m.role].toLowerCase()}`} htmlFor={`rep-${m.id}`}>
                <Select id={`rep-${m.id}`} name="professional_id" required defaultValue="">
                  <option value="" disabled>Escolha…</option>
                  {others.map((p) => (
                    <option key={p.id} value={p.id}>{p.full_name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Motivo (opcional)" htmlFor={`repr-${m.id}`}>
                <Input id={`repr-${m.id}`} name="reason" maxLength={300} />
              </Field>
            </div>
          </ActionForm>
        )}
        <ActionForm action={removeTeamMember} submitLabel="Remover da equipe" variant="destructive" size="sm">
          <input type="hidden" name="surgery_id" value={s.id} />
          <input type="hidden" name="member_id" value={m.id} />
          <Field label="Motivo (opcional)" htmlFor={`rem-${m.id}`}>
            <Input id={`rem-${m.id}`} name="reason" maxLength={300} />
          </Field>
        </ActionForm>
      </div>
    </details>
  );
}

/** Aba Equipe (e etapa Equipe do rascunho). */
export function TeamPanel({ b, team }: { b: SurgeryBundle; team: TeamBundle }) {
  const s = b.surgery;
  const editable = b.canWrite && isOpen(s.status);
  const open = openMembers(team.members);
  const closed = team.members.filter((m) => !open.includes(m));
  const missing = missingRequiredRoles(team.required, team.members);
  const available = team.directory.filter((p) => !open.some((o) => o.professional_id === p.id));
  const unsent = s.status === "agendada" && open.some((m) => m.status === "pendente" && !m.invited_at && m.professional?.email);
  const openConflicts = team.conflicts.filter((c) => !c.ignored);

  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <div className="grid content-start gap-6">
        <Card>
          <CardHeader className="gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Equipe</CardTitle>
              <TeamChips team={team} />
            </div>
            <CardDescription>
              {team.required.length
                ? `Funções obrigatórias nesta organização: ${team.required.map((r) => TEAM_ROLE_LABEL[r]).join(" e ")}.`
                : "Nenhuma função obrigatória configurada."}
              {missing.length > 0 && ` Falta confirmar: ${missing.map((r) => TEAM_ROLE_LABEL[r].toLowerCase()).join(", ")}.`}
              {s.status === "rascunho" && " Os convites saem por e-mail quando a cirurgia for agendada."}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {open.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ninguém na equipe ainda.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {open.map((m) => {
                  const st = memberState({ ...m, email: m.professional?.email ?? m.email });
                  return (
                    <li key={m.id} className="grid gap-2 px-4 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{TEAM_ROLE_LABEL[m.role]}</p>
                          <p className="font-semibold">{m.professional?.full_name ?? "Profissional"}</p>
                        </div>
                        <Badge variant={MEMBER_STATE_BADGE[st]}>{MEMBER_STATE_LABEL[st]}</Badge>
                      </div>
                      <MemberDetail m={m} />
                      {editable && <MemberActions b={b} m={m} team={team} />}
                    </li>
                  );
                })}
              </ul>
            )}
            {editable && unsent && (
              <ActionForm action={sendPendingInvites} submitLabel="Enviar convites que faltam" variant="outline" size="sm">
                <input type="hidden" name="surgery_id" value={s.id} />
              </ActionForm>
            )}
            {closed.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Removidos e substituídos ({closed.length})</summary>
                <ul className="mt-2 grid gap-1">
                  {closed.map((m) => (
                    <li key={m.id} className="text-muted-foreground">
                      {m.professional?.full_name} · {TEAM_ROLE_LABEL[m.role]} · {MEMBER_STATE_LABEL[m.status === "cancelado" ? "cancelado" : "substituido"]}
                      {m.closed_reason ? ` (${m.closed_reason})` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </CardContent>
        </Card>

        {editable && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><UserPlus className="size-5 text-primary" aria-hidden /> Incluir na equipe</CardTitle>
              <CardDescription>Escolha do diretório de profissionais desta organização. Quem tem e-mail recebe o convite e responde pelo link, sem precisar de conta.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {!team.responsibleInTeam && (
                <ActionForm action={addResponsibleToTeam} submitLabel={`Incluir ${b.doctorName} como cirurgião principal`} variant="outline" size="sm">
                  <input type="hidden" name="surgery_id" value={s.id} />
                </ActionForm>
              )}
              {available.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todos os profissionais do diretório já estão na equipe. Cadastre outros em Profissionais.</p>
              ) : (
                <ActionForm action={addTeamMember} submitLabel="Incluir">
                  <input type="hidden" name="surgery_id" value={s.id} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Profissional" htmlFor="team-prof">
                      <Select id="team-prof" name="professional_id" required defaultValue="">
                        <option value="" disabled>Escolha…</option>
                        {available.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.full_name} · {TEAM_ROLE_LABEL[p.default_role]}{p.email ? "" : " · sem e-mail"}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Função nesta cirurgia" htmlFor="team-role">
                      <Select id="team-role" name="role" required defaultValue={missing.find((r) => r !== "cirurgiao_principal") ?? ""}>
                        <option value="" disabled>Escolha…</option>
                        {TEAM_ROLES.map((r: TeamRole) => (
                          <option key={r} value={r}>{TEAM_ROLE_LABEL[r]}</option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                </ActionForm>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <div className="grid content-start gap-6">
        <Card className={openConflicts.length ? "border-destructive/30" : undefined}>
          <CardHeader className="flex-row items-start gap-3">
            {openConflicts.length ? (
              <TriangleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
            ) : (
              <CalendarX2 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            )}
            <div className="grid gap-1">
              <CardTitle>Conflitos de agenda</CardTitle>
              <CardDescription>
                Compara com as outras cirurgias de cada pessoa, inclusive em outras organizações, mostrando só o horário ocupado. É só um aviso.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            {!s.scheduled_start ? (
              <p className="text-muted-foreground">Defina data e horário para verificar.</p>
            ) : team.conflicts.length === 0 ? (
              <p className="text-muted-foreground">Nenhum choque de horário encontrado para o responsável e a equipe com conta.</p>
            ) : (
              <ul className="grid gap-3">
                {team.conflicts.map((c, i) => (
                  <li key={i} className="grid gap-2 rounded-md border px-3 py-2">
                    <p>
                      <span className="font-semibold">{c.person_name}</span> ({ROLE_OR_PERSON[c.role] ?? c.role}) está ocupado(a) em{" "}
                      <span className="tabular">{formatDateTimeSP(c.starts_at)}–{formatTimeSP(c.ends_at)}</span>.
                    </p>
                    {c.ignored ? (
                      <p className="text-muted-foreground">Ignorado: {c.ignore_reason}</p>
                    ) : (
                      editable && (
                        <details>
                          <summary className="cursor-pointer font-semibold text-primary">Ignorar com motivo</summary>
                          <ActionForm action={ignoreConflict} submitLabel="Ignorar este conflito" variant="outline" size="sm" className="mt-2">
                            <input type="hidden" name="surgery_id" value={s.id} />
                            <input type="hidden" name="user_id" value={c.subject_user_id} />
                            <Field label="Motivo" htmlFor={`ign-${i}`}>
                              <Input id={`ign-${i}`} name="reason" required minLength={5} maxLength={300} />
                            </Field>
                          </ActionForm>
                        </details>
                      )
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">Quem ainda não tem conta no app não entra nesta checagem.</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
