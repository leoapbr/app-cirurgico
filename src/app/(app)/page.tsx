import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, CalendarCheck, CalendarPlus, ClipboardCheck, FileCheck2, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CONFLICT_STATUS_LABEL, TEAM_STATUS_BADGE, TEAM_STATUS_LABEL, type ConflictStatus, type TeamStatus } from "@/lib/team";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { patientDoctorOptions } from "@/lib/auth/permissions";
import { authNeedsAction, type AuthSubstatus } from "@/lib/authorizations";
import { RESPONSIBLE_ROLE_LABEL, dueLabel } from "@/lib/checklist";
import { displayName } from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { dayKeySP, formatTimeSP, todaySP, weekdayLabel } from "@/lib/surgeries";

export const metadata: Metadata = { title: "Início" };


// Prioridade do painel: recusa primeiro (modelo de dados, subestado de equipe).
const TEAM_PRIORITY: Record<string, number> = { com_recusa: 0, conflito: 1, incompleta: 2, pendente: 3, sem_equipe: 4 };

/** "Dra. Helena Moraes" → "Dra. Helena"; "Paula Santos" → "Paula". */
function greetingName(full: string | null) {
  const parts = full?.trim().split(/\s+/) ?? [];
  if (!parts.length) return null;
  return /^(dra?|sra?)\.?$/i.test(parts[0]) && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0];
}

export default async function DashboardPage() {
  const ctx = await requireOrg("/");
  const supabase = await createClient();
  const isAdmin = ctx.roles.includes("admin");
  const isSecretary = ctx.roles.includes("secretaria");

  const doctors = await patientDoctorOptions(ctx, supabase);
  const [counts, delegations, upcoming, drafts, attention, myInvites, auths, checklist] = await Promise.all([
    isAdmin ? supabase.rpc("org_admin_counts", { p_org: ctx.activeOrg.organization_id }) : Promise.resolve(null),
    isSecretary
      ? supabase
          .from("delegations")
          .select("id, doctor:profiles!delegations_doctor_user_id_fkey(full_name)")
          .eq("organization_id", ctx.activeOrg.organization_id)
          .eq("secretary_user_id", ctx.userId)
          .is("revoked_at", null)
      : Promise.resolve(null),
    doctors.length
      ? supabase
          .from("surgeries")
          .select("id, code, scheduled_start, patient:patients(full_name, social_name), hospital:hospitals(name), procs:surgery_procedures(description, is_primary)")
          .eq("organization_id", ctx.activeOrg.organization_id)
          .eq("status", "agendada")
          .gte("scheduled_start", new Date().toISOString())
          .order("scheduled_start")
          .limit(6)
      : Promise.resolve(null),
    doctors.length
      ? supabase
          .from("surgeries")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", ctx.activeOrg.organization_id)
          .eq("status", "rascunho")
      : Promise.resolve(null),
    doctors.length
      ? supabase
          .from("surgeries")
          .select("id, code, scheduled_start, team_status, conflict_status, patient:patients(full_name, social_name)")
          .eq("organization_id", ctx.activeOrg.organization_id)
          .eq("status", "agendada")
          .gte("scheduled_start", new Date().toISOString())
          .order("scheduled_start")
          .limit(100)
      : Promise.resolve(null),
    supabase.rpc("my_surgery_assignments", { p_from: new Date().toISOString() }),
    doctors.length
      ? supabase
          .from("surgeries")
          .select("id, authorization_status")
          .eq("organization_id", ctx.activeOrg.organization_id)
          .in("status", ["rascunho", "agendada"])
          .not("patient_insurance_id", "is", null)
          .limit(300)
      : Promise.resolve(null),
    doctors.length ? supabase.rpc("checklist_pending", { p_org: ctx.activeOrg.organization_id }) : Promise.resolve(null),
  ]);
  type Attention = {
    id: string;
    code: string;
    scheduled_start: string;
    team_status: TeamStatus | null;
    conflict_status: ConflictStatus | null;
    patient: { full_name: string; social_name: string | null } | null;
  };
  const needs = ((attention?.data as unknown as Attention[] | null) ?? [])
    .map((r) => ({ ...r, key: r.conflict_status === "conflito" && r.team_status !== "com_recusa" ? "conflito" : (r.team_status ?? "completa") }))
    .filter((r) => r.key !== "completa")
    .sort((a, b) => (TEAM_PRIORITY[a.key] ?? 9) - (TEAM_PRIORITY[b.key] ?? 9) || a.scheduled_start.localeCompare(b.scheduled_start))
    .slice(0, 8);
  const authPending = ((auths?.data as { authorization_status: AuthSubstatus | null }[] | null) ?? []).filter((r) =>
    authNeedsAction(r.authorization_status),
  ).length;
  type Pending = { surgery_id: string; surgery_code: string; item_id: string; title: string; due_date: string; overdue: boolean; responsible_role: "medico" | "secretaria"; responsible_name: string | null };
  const checklistItems = (checklist?.data as Pending[] | null) ?? [];
  const checklistLate = checklistItems.filter((i) => i.overdue).length;
  const pendingForMe = ((myInvites.data as { invite_status: string }[] | null) ?? []).filter((r) => r.invite_status === "pendente").length;
  type Upcoming = {
    id: string;
    code: string;
    scheduled_start: string;
    patient: { full_name: string; social_name: string | null } | null;
    hospital: { name: string } | null;
    procs: { description: string; is_primary: boolean }[];
  };
  const next = (upcoming?.data as unknown as Upcoming[] | null) ?? [];
  const draftCount = drafts?.count ?? 0;
  const canWrite = doctors.some((d) => d.can_write);
  const today = todaySP();
  const c = (counts?.data as { active_members: number; pending_invitations: number; active_delegations: number }[] | null)?.[0];
  const delegatedBy = (delegations?.data as unknown as { id: string; doctor: { full_name: string | null } | null }[] | null) ?? [];

  const todayLabel = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Sao_Paulo" }).format(new Date());

  return (
    <div className="grid gap-8">
      <PageHeader
        title={`Olá, ${greetingName(ctx.profile.full_name) ?? ctx.email}`}
        description={<>Hoje é {todayLabel}. Você está em <strong className="text-foreground">{ctx.activeOrg.organization.name}</strong>.</>}
      />

      {isAdmin && c && (
        <section aria-labelledby="admin-counts" className="grid gap-3">
          <h2 id="admin-counts" className="text-[1.0625rem] font-semibold">Organização</h2>
          <dl className="grid divide-y rounded-lg border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {[
              ["Membros ativos", c.active_members],
              ["Convites pendentes", c.pending_invitations],
              ["Delegações ativas", c.active_delegations],
            ].map(([label, value]) => (
              <div key={label as string} className="flex items-baseline justify-between gap-3 px-5 py-4 sm:flex-col sm:items-start">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="tabular text-2xl font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">Como administrador você vê só contagens, nunca dados de pacientes.</p>
        </section>
      )}

      {isSecretary && (
        <Card>
          <CardHeader>
            <CardTitle>Médicos que delegaram a você</CardTitle>
            <CardDescription>Você opera a agenda e as cirurgias só desses médicos.</CardDescription>
          </CardHeader>
          <CardContent>
            {delegatedBy.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma delegação ativa. Peça ao médico ou ao administrador.</p>
            ) : (
              <ul className="divide-y">
                {delegatedBy.map((d) => (
                  <li key={d.id} className="py-2 font-medium">{d.doctor?.full_name ?? "Médico"}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {doctors.length > 0 && (
        <section aria-labelledby="next" className="grid gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="next" className="text-[1.0625rem] font-semibold">Próximas cirurgias</h2>
              {draftCount > 0 && (
                <p className="text-sm text-warning-foreground">
                  {draftCount === 1 ? "1 rascunho ainda não agendado." : `${draftCount} rascunhos ainda não agendados.`}{" "}
                  <Link href="/agenda?situacao=rascunho" className="font-semibold underline-offset-4 hover:underline">Ver rascunhos</Link>
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Button asChild variant="outline" size="sm"><Link href="/agenda">Agenda completa <ArrowRight aria-hidden /></Link></Button>
              {canWrite && <Button asChild size="sm"><Link href="/cirurgias/nova"><CalendarPlus aria-hidden /> Nova cirurgia</Link></Button>}
            </div>
          </div>
          {next.length === 0 ? (
            <p className="rounded-lg border bg-card px-5 py-4 text-sm text-muted-foreground">Nenhuma cirurgia agendada daqui para a frente.</p>
          ) : (
            <ul className="divide-y overflow-hidden rounded-lg border bg-card">
              {next.map((r) => {
                const d = dayKeySP(r.scheduled_start);
                return (
                  <li key={r.id} className="relative grid gap-x-4 gap-y-0.5 px-5 py-3 hover:bg-muted/50 sm:grid-cols-[170px_minmax(0,1fr)_auto] sm:items-center">
                    <p className="tabular text-sm">
                      <span className="font-semibold">{d === today ? "Hoje" : weekdayLabel(d, "short")}</span> · {formatTimeSP(r.scheduled_start)}
                    </p>
                    <div className="min-w-0">
                      <Link href={`/cirurgias/${r.id}`} className="font-semibold after:absolute after:inset-0 hover:text-primary">
                        {r.patient ? displayName(r.patient) : "Paciente"}
                      </Link>
                      <p className="truncate text-sm text-muted-foreground">
                        {(r.procs.find((p) => p.is_primary) ?? r.procs[0])?.description} · {r.hospital?.name}
                      </p>
                    </div>
                    <span className="tabular text-xs text-muted-foreground">{r.code}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {pendingForMe > 0 && (
        <Link
          href="/minhas-participacoes"
          className="flex items-center gap-3 rounded-lg border border-warning-foreground/25 bg-warning px-5 py-4 text-warning-foreground hover:brightness-[0.98]"
        >
          <CalendarCheck className="size-5 shrink-0" aria-hidden />
          <span className="font-semibold">
            {pendingForMe === 1 ? "Você tem 1 convite de cirurgia para responder." : `Você tem ${pendingForMe} convites de cirurgia para responder.`}
          </span>
          <ArrowRight className="ml-auto size-4" aria-hidden />
        </Link>
      )}

      {doctors.length > 0 && (
        <section aria-labelledby="team-ops" className="grid gap-3">
          <div>
            <h2 id="team-ops" className="flex items-center gap-2 text-[1.0625rem] font-semibold"><Users className="size-5 text-primary" aria-hidden /> Equipe e conflitos</h2>
            <p className="text-sm text-muted-foreground">Cirurgias agendadas que ainda precisam de atenção na equipe. Recusas aparecem primeiro.</p>
          </div>
          {needs.length === 0 ? (
            <p className="rounded-lg border bg-card px-5 py-4 text-sm text-muted-foreground">Todas as equipes das próximas cirurgias estão completas e sem conflito.</p>
          ) : (
            <ul className="divide-y overflow-hidden rounded-lg border bg-card">
              {needs.map((r) => {
                const d = dayKeySP(r.scheduled_start);
                return (
                  <li key={r.id} className="relative grid gap-x-4 gap-y-1 px-5 py-3 hover:bg-muted/50 sm:grid-cols-[170px_minmax(0,1fr)_auto] sm:items-center">
                    <p className="tabular text-sm">
                      <span className="font-semibold">{d === today ? "Hoje" : weekdayLabel(d, "short")}</span> · {formatTimeSP(r.scheduled_start)}
                    </p>
                    <Link href={`/cirurgias/${r.id}?aba=equipe`} className="min-w-0 truncate font-semibold after:absolute after:inset-0 hover:text-primary">
                      {r.patient ? displayName(r.patient) : "Paciente"} <span className="tabular text-xs font-normal text-muted-foreground">{r.code}</span>
                    </Link>
                    <span className="flex flex-wrap gap-1.5">
                      {r.conflict_status === "conflito" && <Badge variant="destructive">{CONFLICT_STATUS_LABEL.conflito}</Badge>}
                      {r.team_status && r.team_status !== "completa" && <Badge variant={TEAM_STATUS_BADGE[r.team_status]}>{TEAM_STATUS_LABEL[r.team_status]}</Badge>}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="ops" className="grid gap-3">
        <div>
          <h2 id="ops" className="text-[1.0625rem] font-semibold">Painel operacional</h2>
          <p className="text-sm text-muted-foreground">Pendências de autorização e de preparo das cirurgias que você acompanha.</p>
        </div>
        <ul className="divide-y rounded-lg border bg-card">
          {doctors.length > 0 && (
            <li className="relative flex items-start gap-4 px-5 py-4 hover:bg-muted/50">
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary text-primary">
                <FileCheck2 className="size-[18px]" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <Link href="/autorizacoes" className="font-semibold after:absolute after:inset-0 hover:text-primary">Autorizações</Link>
                <p className="text-sm text-muted-foreground">
                  {authPending === 0
                    ? "Nenhuma autorização de convênio pedindo ação."
                    : `${authPending} ${authPending === 1 ? "cirurgia com autorização pedindo ação" : "cirurgias com autorização pedindo ação"}.`}
                </p>
              </div>
              {authPending > 0 ? <Badge variant="warning" className="tabular">{authPending}</Badge> : <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
            </li>
          )}
          {doctors.length > 0 && (
            <li className="grid gap-3 px-5 py-4">
              <div className="flex items-start gap-4">
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary text-primary">
                  <ClipboardCheck className="size-[18px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">Checklist pré-operatório</p>
                  <p className="text-sm text-muted-foreground">
                    {checklistItems.length === 0
                      ? "Nenhum item vencido ou vencendo nos próximos 3 dias."
                      : checklistLate > 0
                        ? `${checklistLate} ${checklistLate === 1 ? "item com prazo vencido" : "itens com prazo vencido"}${checklistItems.length > checklistLate ? ` e ${checklistItems.length - checklistLate} vencendo em até 3 dias` : ""}.`
                        : `${checklistItems.length} ${checklistItems.length === 1 ? "item vence" : "itens vencem"} em até 3 dias.`}
                  </p>
                </div>
                {checklistLate > 0 && <Badge variant="destructive" className="tabular">{checklistLate}</Badge>}
              </div>
              {checklistItems.length > 0 && (
                <ul className="grid gap-1.5 pl-[3.25rem] text-sm">
                  {checklistItems.slice(0, 6).map((i) => (
                    <li key={i.item_id} className="flex flex-wrap items-baseline gap-x-2">
                      <Link href={`/cirurgias/${i.surgery_id}?aba=checklist#item-${i.item_id}`} className="font-semibold hover:text-primary">
                        {i.title}
                      </Link>
                      <span className="tabular text-xs text-muted-foreground">{i.surgery_code}</span>
                      <span className={i.overdue ? "text-destructive" : "text-muted-foreground"}>· {dueLabel(i.due_date, today)}</span>
                      <span className="text-muted-foreground">· {i.responsible_name ?? RESPONSIBLE_ROLE_LABEL[i.responsible_role]}</span>
                    </li>
                  ))}
                  {checklistItems.length > 6 && <li className="text-muted-foreground">e mais {checklistItems.length - 6}…</li>}
                </ul>
              )}
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
