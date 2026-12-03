import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, Ban, ClipboardCheck, History, Pencil } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { ageLabel, displayName, formatDate } from "@/lib/patients";
import {
  CANCEL_REASONS,
  CANCEL_REASON_LABEL,
  EVENT_LABEL,
  FIELD_LABEL,
  LATERALITY_LABEL,
  formatDateTimeSP,
  formatEventValue,
  hasStarted,
  isOpen,
  missingToSchedule,
  toInputParts,
  todaySP,
  type SurgeryEvent,
} from "@/lib/surgeries";
import { checklistProgress, dueLabel } from "@/lib/checklist";
import type { NotificationRow } from "@/lib/communication";
import { TEAM_ROLE_LABEL, type TeamRole } from "@/lib/team";
import { cn } from "@/lib/utils";
import { textareaClass } from "../../pacientes/patient-fields";
import { cancelSurgery, performSurgery } from "../actions";
import { AuthBadge, AuthorizationPanel, DocumentsPanel } from "../authorization-panel";
import { ChecklistBadge, ChecklistPanel, ProgressBar } from "../checklist-panel";
import { NOTIFICATION_COLUMNS, NotificationList } from "../../comunicacao/notification-list";
import { BillingPanel } from "../billing-panel";
import { loadAuthorization, loadBilling, loadChecklist, loadFollowup, loadSurgery, loadTeam, loadWarnings, type SurgeryBundle } from "../data";
import { FollowupPanel } from "../followup-panel";
import { TeamChips, TeamPanel } from "../team-panel";
import { SurgeryHeader, Warnings } from "../surgery-ui";

export const metadata: Metadata = { title: "Cirurgia" };

const TABS = [
  { key: "resumo", label: "Resumo" },
  { key: "equipe", label: "Equipe" },
  { key: "paciente", label: "Paciente" },
  { key: "convenio", label: "Convênio e TUSS" },
  { key: "documentos", label: "Documentos" },
  { key: "checklist", label: "Checklist" },
  { key: "pos-alta", label: "Pós-alta" },
  { key: "faturamento", label: "Faturamento" },
  { key: "mensagens", label: "Mensagens" },
  { key: "historico", label: "Histórico" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function CirurgiaPage({ params, searchParams }: PageProps<"/cirurgias/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(`/cirurgias/${id}`);
  const b = await loadSurgery(ctx, id);
  const tab: Tab = TABS.some((t) => t.key === sp.aba) ? (sp.aba as Tab) : "resumo";
  const s = b.surgery;

  return (
    <div className="grid gap-6">
      <Link href="/agenda" className="text-sm text-muted-foreground hover:underline">← Agenda</Link>
      {sp.agendada === "1" && <Alert variant="success">Cirurgia agendada. Ela já aparece na agenda.</Alert>}
      <SurgeryHeader
        b={b}
        action={
          b.canWrite && s.status === "rascunho" ? (
            <Button asChild>
              <Link href={`/cirurgias/${s.id}/${b.procedures.length ? "local" : "procedimentos"}`}>
                Continuar preenchimento <ArrowRight aria-hidden />
              </Link>
            </Button>
          ) : undefined
        }
      />

      <nav aria-label="Seções da cirurgia" className="-mt-2 flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "resumo" ? `/cirurgias/${s.id}` : `/cirurgias/${s.id}?aba=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-sm font-semibold text-muted-foreground hover:text-foreground",
              tab === t.key && "border-primary text-primary",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "resumo" && <Resumo b={b} />}
      {tab === "equipe" && <TeamPanel b={b} team={await loadTeam(b)} />}
      {tab === "paciente" && <Paciente b={b} />}
      {tab === "convenio" && <AuthorizationPanel b={b} auth={await loadAuthorization(b)} />}
      {tab === "documentos" && <DocumentsPanel b={b} auth={await loadAuthorization(b)} />}
      {tab === "checklist" && (
        <ChecklistPanel
          b={b}
          data={await loadChecklist(b)}
          canConfigure={ctx.activeOrg.roles.includes("medico") || ctx.activeOrg.roles.includes("admin")}
        />
      )}
      {tab === "pos-alta" && <FollowupPanel b={b} data={await loadFollowup(b)} />}
      {tab === "faturamento" && (
        <BillingPanel b={b} data={await loadBilling(b)} canConfigure={ctx.activeOrg.roles.includes("medico") || ctx.activeOrg.roles.includes("admin")} />
      )}
      {tab === "mensagens" && <Mensagens b={b} />}
      {tab === "historico" && <Historico b={b} />}
    </div>
  );
}

async function Resumo({ b }: { b: SurgeryBundle }) {
  const s = b.surgery;
  const warnings = await loadWarnings(b);
  const missing = s.status === "rascunho" ? missingToSchedule(s, b.procedures.length, b.patient?.active ?? false) : [];
  const open = isOpen(s.status);
  // Registrar realização só depois do horário marcado (o banco confere o mesmo).
  const canPerform = b.canWrite && s.status === "agendada" && hasStarted(s.scheduled_start);
  const [team, checklist] = await Promise.all([isOpen(s.status) ? loadTeam(b) : null, loadChecklist(b)]);
  const now = toInputParts(new Date().toISOString());

  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <div className="grid content-start gap-6">
        <Warnings warnings={warnings} />
        {s.status === "rascunho" && missing.length > 0 && (
          <Alert>Rascunho. Para agendar, falta {missing.join(", ")}.</Alert>
        )}
        {s.status === "cancelada" && (
          <Card className="border-destructive/30">
            <CardHeader className="flex-row items-start gap-3">
              <Ban className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
              <div className="grid gap-1">
                <CardTitle>Cancelada em {formatDateTimeSP(s.cancelled_at)}</CardTitle>
                <CardDescription>{s.cancel_reason ? CANCEL_REASON_LABEL[s.cancel_reason] : ""}</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-2 text-[0.9375rem]">
              <p>{s.cancel_note}</p>
              {s.expected_new_date && (
                <p className="text-muted-foreground">Previsão de nova data: <span className="tabular">{formatDate(s.expected_new_date)}</span></p>
              )}
            </CardContent>
          </Card>
        )}
        {s.status === "realizada" && (
          <Alert variant="success">
            Realizada em {formatDateTimeSP(s.performed_at)}.{s.performed_note ? ` ${s.performed_note}` : ""}
          </Alert>
        )}

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <div className="grid gap-1">
              <CardTitle>Procedimentos</CardTitle>
              <CardDescription>Código e descrição como estavam no catálogo quando foram incluídos.</CardDescription>
            </div>
            {b.canWrite && open && (
              <Button asChild variant="ghost" size="sm">
                <Link href={`/cirurgias/${s.id}/procedimentos`}><Pencil aria-hidden /> Alterar</Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {b.procedures.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhum procedimento incluído.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {b.procedures.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-semibold">{p.description}</p>
                      <p className="text-sm text-muted-foreground">
                        {p.code ? <span className="tabular">{p.code}</span> : "Sem código"} · {p.catalog_label}
                        {p.quantity > 1 && ` · ${p.quantity}x`}
                        {p.laterality !== "nao_se_aplica" && ` · ${LATERALITY_LABEL[p.laterality]}`}
                      </p>
                    </div>
                    {p.is_primary && <Badge variant="success">Principal</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <CardTitle>Dados da cirurgia</CardTitle>
            {b.canWrite && open && (
              <div className="flex gap-1">
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/cirurgias/${s.id}/local`}><Pencil aria-hidden /> {s.status === "agendada" ? "Reagendar" : "Hospital e horário"}</Link>
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/cirurgias/${s.id}/dados`}>Convênio</Link>
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div><dt className="text-xs text-muted-foreground">Especialidade</dt><dd>{b.specialty?.name ?? "—"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Médico responsável</dt><dd>{b.doctorName}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Agendada em</dt><dd className="tabular">{formatDateTimeSP(s.scheduled_at)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Criada em</dt><dd className="tabular">{formatDateTimeSP(s.created_at)}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Observações administrativas</dt><dd className="whitespace-pre-line">{s.admin_notes ?? "—"}</dd></div>
            </dl>
          </CardContent>
        </Card>
      </div>

      <div className="grid content-start gap-6">
        {team && (
          <Card>
            <CardHeader className="gap-2">
              <CardTitle>Equipe</CardTitle>
              <TeamChips team={team} />
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              {team.members.filter((m) => ["pendente", "aceito", "recusado"].includes(m.status)).length === 0 ? (
                <p className="text-muted-foreground">Ninguém na equipe ainda.</p>
              ) : (
                <ul className="grid gap-1.5">
                  {team.members
                    .filter((m) => ["pendente", "aceito", "recusado"].includes(m.status))
                    .map((m) => (
                      <li key={m.id} className="flex justify-between gap-2">
                        <span className="min-w-0 truncate">{m.professional?.full_name}</span>
                        <span className="shrink-0 text-muted-foreground">{TEAM_ROLE_LABEL[m.role]}</span>
                      </li>
                    ))}
                </ul>
              )}
              <Link href={`/cirurgias/${s.id}?aba=equipe`} className="font-semibold text-primary hover:underline">
                {b.canWrite ? "Montar e acompanhar a equipe" : "Ver equipe"}
              </Link>
            </CardContent>
          </Card>
        )}
        {checklist && checklist.items.length > 0 && (
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-3">
              <CardTitle>Checklist</CardTitle>
              <ChecklistBadge status={b.checklistStatus} />
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              <ProgressBar {...checklistProgress(checklist.items)} />
              {checklist.items
                .filter((i) => i.effective_status === "aberto")
                .slice(0, 3)
                .map((i) => (
                  <p key={i.id} className="flex items-start gap-2">
                    <ClipboardCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0">{i.title}{i.due_date && <span className="text-muted-foreground"> · {dueLabel(i.due_date, todaySP())}</span>}</span>
                  </p>
                ))}
              <Link href={`/cirurgias/${s.id}?aba=checklist`} className="font-semibold text-primary hover:underline">
                {b.canWrite ? "Abrir o checklist" : "Ver checklist"}
              </Link>
            </CardContent>
          </Card>
        )}
        {b.authStatus && b.authStatus !== "nao_se_aplica" && (
          <Card>
            <CardHeader className="gap-2">
              <CardTitle>Convênio</CardTitle>
              <div><AuthBadge status={b.authStatus} /></div>
            </CardHeader>
            <CardContent className="grid gap-2 text-sm">
              <p className="text-muted-foreground">{b.insurance?.plan ? `${b.insurance.plan.payer?.name} · ${b.insurance.plan.name}` : "Convênio"}</p>
              <Link href={`/cirurgias/${s.id}?aba=convenio`} className="font-semibold text-primary hover:underline">
                {b.canWrite ? "Acompanhar a autorização" : "Ver autorização"}
              </Link>
            </CardContent>
          </Card>
        )}
        {!b.canWrite && (
          <p className="rounded-md border bg-card px-4 py-3 text-sm text-muted-foreground">
            Você vê esta cirurgia só para consulta. Quem altera é o médico responsável ou a secretária com delegação para operar.
          </p>
        )}
        {canPerform && (
          <Card>
            <CardHeader>
              <CardTitle>Registrar realização</CardTitle>
              <CardDescription>Data efetiva, a partir do horário marcado. Os procedimentos realizados entram numa próxima etapa.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={performSurgery} submitLabel="Registrar realização" pendingLabel="Registrando…">
                <input type="hidden" name="surgery_id" value={s.id} />
                <input type="hidden" name="version" value={s.version} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Data" htmlFor="perf-date">
                    <Input id="perf-date" name="date" type="date" defaultValue={now.date} max={todaySP()} required />
                  </Field>
                  <Field label="Horário" htmlFor="perf-time">
                    <Input id="perf-time" name="time" type="time" defaultValue={now.time} required />
                  </Field>
                </div>
                <Field label="Nota (opcional)" htmlFor="performed_note" hint="Administrativa, sem dados clínicos.">
                  <Input id="performed_note" name="performed_note" maxLength={500} />
                </Field>
              </ActionForm>
            </CardContent>
          </Card>
        )}
        {b.canWrite && open && (
          <Card>
            <CardHeader>
              <CardTitle>Cancelar cirurgia</CardTitle>
              <CardDescription>
                Não precisa de aprovação. O médico responsável recebe o aviso com a nota justificativa e a previsão de nova data.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-destructive">Cancelar esta cirurgia</summary>
                <ActionForm action={cancelSurgery} submitLabel="Confirmar cancelamento" variant="destructive" className="mt-4">
                  <input type="hidden" name="surgery_id" value={s.id} />
                  <input type="hidden" name="version" value={s.version} />
                  <Field label="Motivo" htmlFor="cancel_reason">
                    <Select id="cancel_reason" name="cancel_reason" required defaultValue="">
                      <option value="" disabled>Escolha…</option>
                      {CANCEL_REASONS.map((r) => (
                        <option key={r} value={r}>{CANCEL_REASON_LABEL[r]}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Nota justificativa" htmlFor="cancel_note" hint="Vai para o histórico e para o aviso. Sem dados clínicos.">
                    <textarea id="cancel_note" name="cancel_note" required minLength={10} maxLength={500} rows={3} className={textareaClass} />
                  </Field>
                  <Field label="Previsão de nova data (opcional)" htmlFor="expected_new_date">
                    <Input id="expected_new_date" name="expected_new_date" type="date" min={todaySP()} />
                  </Field>
                </ActionForm>
              </details>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

async function Paciente({ b }: { b: SurgeryBundle }) {
  const p = b.patient;
  if (!p) {
    if (b.surgery.anonymized_at) {
      return (
        <p className="max-w-3xl text-sm text-muted-foreground">
          A paciente foi excluída a pedido dela (LGPD). Esta cirurgia realizada ficou sem os dados dela, e foram mantidos só data,
          hospital, equipe, procedimentos e convênio ({b.surgery.anonymized_insurance ?? "particular"}) para faturamento e honorários.
        </p>
      );
    }
    return <p className="text-sm text-muted-foreground">Paciente não disponível.</p>;
  }
  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>{displayName(p)}</CardTitle>
        <CardDescription>
          Aqui aparece só o necessário para coordenar a cirurgia. Contato, CPF e responsável ficam na ficha, e cada abertura dela é registrada.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        <dl className="grid gap-4 sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Nascimento</dt><dd className="tabular">{formatDate(p.birth_date)} · {ageLabel(p.birth_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Situação do cadastro</dt><dd>{p.active ? "Ativo" : "Inativo"}</dd></div>
          <div>
            <dt className="text-xs text-muted-foreground">Convênio desta cirurgia</dt>
            <dd>{b.insurance?.plan ? `${b.insurance.plan.payer?.name} · ${b.insurance.plan.name}` : "Particular"}</dd>
          </div>
          {p.social_name && <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">Nome de registro</dt><dd>{p.full_name}</dd></div>}
        </dl>
        <div>
          <Button asChild variant="outline">
            <Link href={`/pacientes/${p.id}`}>Abrir ficha completa <ArrowRight aria-hidden /></Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

async function Historico({ b }: { b: SurgeryBundle }) {
  const { data } = await b.supabase
    .from("surgery_events")
    .select("id, actor_id, kind, changes, note, created_at")
    .eq("surgery_id", b.surgery.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  const events = (data as SurgeryEvent[] | null) ?? [];
  const actorIds = [...new Set(events.map((e) => e.actor_id).filter(Boolean))] as string[];
  const { data: people } = actorIds.length
    ? await b.supabase.from("profiles").select("id, full_name, email").in("id", actorIds)
    : { data: [] };
  const names = new Map(((people as { id: string; full_name: string | null; email: string }[] | null) ?? []).map((p) => [p.id, p.full_name ?? p.email]));

  return (
    <Card className="max-w-3xl">
      <CardHeader className="flex-row items-start gap-3">
        <History className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="grid gap-1">
          <CardTitle>Histórico</CardTitle>
          <CardDescription>Quem mudou o quê e quando, com o valor anterior e o novo. Não pode ser editado nem apagado.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ol className="relative grid gap-5 border-l pl-5">
          {events.map((e) => {
            const role = e.changes.find((c) => c.field === "team_role")?.new as TeamRole | undefined;
            // Sem valor dos dois lados: removido na anonimização (LGPD).
            const changes = e.changes.filter(
              (c) => c.field !== "team_role" && !(e.kind === "cancelada" && c.field === "cancel_note") && !(c.old == null && c.new == null),
            );
            return (
              <li key={e.id} className="relative">
                <span aria-hidden className="absolute -left-[1.6875rem] top-1.5 size-2.5 rounded-full border-2 border-card bg-primary" />
                <p className="flex flex-wrap items-baseline gap-x-2 text-[0.9375rem]">
                  <span className="font-semibold">
                    {EVENT_LABEL[e.kind] ?? e.kind}
                    {role && TEAM_ROLE_LABEL[role] ? ` · ${TEAM_ROLE_LABEL[role]}` : ""}
                  </span>
                  <time className="text-sm text-muted-foreground" dateTime={e.created_at}>{formatDateTimeSP(e.created_at)}</time>
                </p>
                <p className="text-sm text-muted-foreground">
                  por{" "}
                  {e.actor_id
                    ? (names.get(e.actor_id) ?? "pessoa sem acesso a esta organização")
                    : role
                      ? "o próprio profissional, pelo link do convite"
                      : "sistema"}
                </p>
                {e.note && <p className="mt-1 text-sm">{e.note}</p>}
                {changes.length > 0 && e.kind !== "criada" && (
                  <ul className="mt-2 grid gap-1 rounded-md bg-muted/60 px-3 py-2 text-sm">
                    {changes.map((c, i) => (
                      <li key={i} className="grid gap-x-2 sm:grid-cols-[180px_1fr]">
                        <span className="text-muted-foreground">{FIELD_LABEL[c.field] ?? c.field}</span>
                        <span>
                          <span className="text-muted-foreground line-through decoration-muted-foreground/50">{formatEventValue(c.field, c.old)}</span>
                          {" → "}
                          <span className="font-medium">{formatEventValue(c.field, c.new)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

async function Mensagens({ b }: { b: SurgeryBundle }) {
  const { data } = await b.supabase
    .from("notifications")
    .select(NOTIFICATION_COLUMNS)
    .eq("surgery_id", b.surgery.id)
    .order("created_at", { ascending: false })
    .limit(200);
  const rows = (data as NotificationRow[] | null) ?? [];
  const ids = [...new Set(rows.map((r) => r.recipient_user_id).filter(Boolean))] as string[];
  const { data: people } = ids.length ? await b.supabase.from("profiles").select("id, full_name, email").in("id", ids) : { data: [] };
  const names = new Map(((people as { id: string; full_name: string | null; email: string }[] | null) ?? []).map((p) => [p.id, p.full_name ?? p.email]));
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Convites, lembretes à equipe, confirmações e avisos desta cirurgia, com o resultado de cada envio. E-mails e WhatsApp da fila estão em modo sandbox:
        o envio é simulado. <Link href="/comunicacao" className="font-semibold text-primary hover:underline">Ver toda a comunicação</Link>
      </p>
      <NotificationList rows={rows} canAct={b.canWrite} names={names} />
    </div>
  );
}
