import Link from "next/link";
import type { Metadata } from "next";
import { BellRing, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { patientDoctorOptions } from "@/lib/auth/permissions";
import {
  ALERT_KIND_LABEL,
  ALERT_STATUS_LABEL,
  PRIORITY_BADGE,
  PRIORITY_LABEL,
  SURVEY_STATUS_BADGE,
  SURVEY_STATUS_LABEL,
  responseRate,
  type AlertKind,
  type AlertStatus,
  type FollowupSummary,
  type Priority,
  type SurveyStatus,
} from "@/lib/followup";
import { formatDate } from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeSP, todaySP } from "@/lib/surgeries";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Acompanhamento pós-alta" };

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const uuidRe = /^[0-9a-f-]{36}$/;
const pick = (v: string | string[] | undefined, re: RegExp) => (typeof v === "string" && re.test(v) ? v : null);

type SurgeryRef = { id: string; code: string; responsible_doctor_id: string; hospital_id: string | null };

/** Painel de pacientes (PRD módulo 10): pesquisas, alertas, tarefas e o que falta registrar. */
export default async function AcompanhamentoPage({ searchParams }: PageProps<"/acompanhamento">) {
  const sp = await searchParams;
  const ctx = await requireOrg("/acompanhamento");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const roles = ctx.activeOrg.roles;
  const operates = roles.includes("medico") || roles.includes("secretaria");
  const from = pick(sp.de, dateRe);
  const to = pick(sp.ate, dateRe);
  const doctor = pick(sp.medico, uuidRe);
  const hospital = pick(sp.hospital, uuidRe);

  const [{ data: summary, error }, doctors, { data: hospitals }] = await Promise.all([
    supabase.rpc("followup_summary", { p_org: orgId, p_from: from, p_to: to, p_doctor: doctor, p_hospital: hospital }),
    patientDoctorOptions(ctx, supabase),
    supabase.from("hospitals").select("id, name").eq("active", true).or(`organization_id.is.null,organization_id.eq.${orgId}`).order("name").limit(200),
  ]);
  const s = (summary as FollowupSummary[] | null)?.[0] ?? null;
  const rate = s ? responseRate(s) : null;

  // Listas: o RLS mostra só as cirurgias que a pessoa acompanha. Admin não vê pacientes.
  const scoped = <T extends { surgery: SurgeryRef | null }>(rows: T[] | null) =>
    (rows ?? []).filter((r) => r.surgery && (!doctor || r.surgery.responsible_doctor_id === doctor) && (!hospital || r.surgery.hospital_id === hospital));
  const surgeryCols = "surgery:surgeries!inner(id, code, responsible_doctor_id, hospital_id)";
  const [alertsRes, tasksRes, surveysRes, performedRes] = operates
    ? await Promise.all([
        supabase.from("followup_alerts").select(`id, kind, priority, reasons, status, created_at, ${surgeryCols}`)
          .eq("organization_id", orgId).neq("status", "resolvido").order("created_at", { ascending: false }).limit(100),
        supabase.from("followup_tasks").select(`id, title, priority, due_on, responsible_user_id, ${surgeryCols}`)
          .eq("organization_id", orgId).eq("status", "aberta").order("due_on", { nullsFirst: false }).limit(100),
        supabase.from("patient_surveys").select(`id, status, sent_at, expires_at, status_note, ${surgeryCols}`)
          .eq("organization_id", orgId).in("status", ["enviada", "sem_contato", "expirada"]).order("updated_at", { ascending: false }).limit(100),
        supabase.from("surgeries").select("id, code, responsible_doctor_id, hospital_id, performed_at, surgery_discharges(surgery_id)")
          .eq("organization_id", orgId).eq("status", "realizada").not("patient_id", "is", null)
          .order("performed_at", { ascending: false }).limit(100),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];

  type AlertRow = { id: string; kind: AlertKind; priority: Priority; reasons: string[]; status: AlertStatus; created_at: string; surgery: SurgeryRef | null };
  type TaskRow = { id: string; title: string; priority: Priority; due_on: string | null; responsible_user_id: string | null; surgery: SurgeryRef | null };
  type SurveyRow = { id: string; status: SurveyStatus; sent_at: string | null; expires_at: string | null; status_note: string | null; surgery: SurgeryRef | null };
  const alerts = scoped(alertsRes.data as unknown as AlertRow[] | null);
  const tasks = scoped(tasksRes.data as unknown as TaskRow[] | null);
  const surveys = scoped(surveysRes.data as unknown as SurveyRow[] | null);
  const noDischarge = ((performedRes.data as unknown as (SurgeryRef & { performed_at: string; surgery_discharges: unknown })[] | null) ?? [])
    .filter((r) => {
      const d = r.surgery_discharges;
      return !(Array.isArray(d) ? d.length : d) && (!doctor || r.responsible_doctor_id === doctor) && (!hospital || r.hospital_id === hospital);
    });
  const userIds = [...new Set(tasks.map((t) => t.responsible_user_id).filter(Boolean))] as string[];
  const { data: people } = userIds.length ? await supabase.from("profiles").select("id, full_name, email").in("id", userIds) : { data: [] };
  const names = new Map(((people as { id: string; full_name: string | null; email: string }[] | null) ?? []).map((p) => [p.id, p.full_name ?? p.email]));
  const today = todaySP();
  const canConfigure = roles.includes("medico") || roles.includes("admin");

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Acompanhamento pós-alta"
        description="Pesquisas enviadas às pacientes depois da alta, alertas das respostas e as tarefas da equipe. A pesquisa não é triagem: os critérios de alerta são da equipe médica."
        action={
          canConfigure ? (
            <Button asChild variant="outline">
              <Link href="/configuracoes/pesquisa"><Settings2 aria-hidden /> Questionário</Link>
            </Button>
          ) : undefined
        }
      />

      <form className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end" method="get">
        <label className="grid gap-1 text-sm font-medium">Alta de<Input type="date" name="de" defaultValue={from ?? ""} /></label>
        <label className="grid gap-1 text-sm font-medium">até<Input type="date" name="ate" defaultValue={to ?? ""} /></label>
        <label className="grid gap-1 text-sm font-medium">
          Médico responsável
          <Select name="medico" defaultValue={doctor ?? ""}>
            <option value="">Todos</option>
            {doctors.map((d) => <option key={d.doctor_id} value={d.doctor_id}>{d.full_name}</option>)}
          </Select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Hospital
          <Select name="hospital" defaultValue={hospital ?? ""}>
            <option value="">Todos</option>
            {((hospitals as { id: string; name: string }[] | null) ?? []).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </Select>
        </label>
        <div className="flex gap-2">
          <Button type="submit">Filtrar</Button>
          {(from || to || doctor || hospital) && <Button asChild variant="ghost"><Link href="/acompanhamento">Limpar</Link></Button>}
        </div>
      </form>

      {error && <Alert variant="destructive">Não foi possível carregar os números.</Alert>}
      {s && (
        <section aria-label="Números do período" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Pesquisas enviadas" value={s.pesquisas_enviadas} hint={`${s.pesquisas_agendadas} agendadas`} />
          <Stat label="Taxa de resposta" value={rate === null ? "—" : `${rate}%`} hint={`${s.respondidas} respondidas · ${s.aguardando_resposta} aguardando`} />
          <Stat label="Pedidos de contato" value={s.pedidos_contato} />
          <Stat label="Alertas em aberto" value={s.alertas_abertos} tone={s.alertas_abertos ? "alert" : undefined}
            hint={s.horas_ate_resolver !== null ? `${s.alertas_resolvidos} resolvidos · média de ${Number(s.horas_ate_resolver).toLocaleString("pt-BR")} h` : `${s.alertas_resolvidos} resolvidos`} />
          <Stat label="Tarefas abertas" value={s.tarefas_abertas} tone={s.tarefas_atrasadas ? "alert" : undefined} hint={`${s.tarefas_atrasadas} atrasadas`} />
          <Stat label="Realizadas sem alta" value={s.realizadas_sem_alta} tone={s.realizadas_sem_alta ? "warn" : undefined} hint="pesquisa parada" />
          <Stat label="Sem contato da paciente" value={s.sem_contato} tone={s.sem_contato ? "warn" : undefined} />
          <Stat label="Expiradas / opt-out" value={`${s.expiradas} / ${s.bloqueadas}`} />
        </section>
      )}

      {!operates && (
        <Alert>Como administrador, você vê só os números da organização, sem pacientes nem cirurgias (LGPD).</Alert>
      )}

      {operates && (
        <>
          <p className="-mb-2 text-sm text-muted-foreground">Os números seguem o período escolhido. As listas abaixo mostram tudo o que está em aberto.</p>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><BellRing className="size-5 text-destructive" aria-hidden /> Alertas em aberto</CardTitle>
              <CardDescription>Respostas que bateram com os critérios de alerta. Registre quem viu e o que foi feito na aba Pós-alta da cirurgia.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <List empty="Nenhum alerta em aberto.">
                {alerts.map((a) => (
                  <Row key={a.id} href={`/cirurgias/${a.surgery!.id}?aba=pos-alta`} code={a.surgery!.code}
                    title={<>{ALERT_KIND_LABEL[a.kind]} <Badge variant={PRIORITY_BADGE[a.priority]}>{PRIORITY_LABEL[a.priority]}</Badge> <Badge variant="outline">{ALERT_STATUS_LABEL[a.status]}</Badge></>}
                    detail={`${a.reasons.join(" · ")} · ${formatDateTimeSP(a.created_at)}`} />
                ))}
              </List>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Tarefas abertas</CardTitle>
              <CardDescription>Providências com responsável e prazo, das mais urgentes para as mais tranquilas.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <List empty="Nenhuma tarefa aberta.">
                {tasks.map((t) => {
                  const overdue = t.due_on !== null && t.due_on < today;
                  return (
                    <Row key={t.id} href={`/cirurgias/${t.surgery!.id}?aba=pos-alta`} code={t.surgery!.code}
                      title={<>{t.title} <Badge variant={PRIORITY_BADGE[t.priority]}>{PRIORITY_LABEL[t.priority]}</Badge></>}
                      detail={
                        <>
                          {t.responsible_user_id ? (t.responsible_user_id === ctx.userId ? "Você" : names.get(t.responsible_user_id) ?? "Responsável") : "Sem responsável"}
                          {t.due_on && <span className={cn(overdue && "font-semibold text-destructive")}> · prazo {formatDate(t.due_on)}{overdue && " (vencido)"}</span>}
                        </>
                      } />
                  );
                })}
              </List>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Realizadas sem alta registrada</CardTitle>
                <CardDescription>Sem a data da alta, a pesquisa não sai.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <List empty="Todas as cirurgias realizadas têm alta registrada.">
                  {noDischarge.map((r) => (
                    <Row key={r.id} href={`/cirurgias/${r.id}?aba=pos-alta`} code={r.code} title="Registrar a alta" detail={`Realizada em ${formatDateTimeSP(r.performed_at)}`} />
                  ))}
                </List>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Pesquisas pedindo atenção</CardTitle>
                <CardDescription>Aguardando resposta, sem contato da paciente ou expiradas.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <List empty="Nenhuma pesquisa pendente.">
                  {surveys.map((v) => (
                    <Row key={v.id} href={`/cirurgias/${v.surgery!.id}?aba=pos-alta`} code={v.surgery!.code}
                      title={<Badge variant={SURVEY_STATUS_BADGE[v.status]}>{SURVEY_STATUS_LABEL[v.status]}</Badge>}
                      detail={v.status === "enviada" && v.expires_at ? `Vale até ${formatDateTimeSP(v.expires_at)}` : v.status_note ?? ""} />
                  ))}
                </List>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: number | string; hint?: string; tone?: "alert" | "warn" }) {
  return (
    <div className={cn("rounded-lg border bg-card px-4 py-3", tone === "alert" && "border-destructive/40", tone === "warn" && "border-warning-foreground/40")}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("tabular text-2xl font-bold", tone === "alert" && "text-destructive")}>{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function List({ children, empty }: { children: React.ReactNode[]; empty: string }) {
  if (children.length === 0) return <p className="border-t px-6 py-4 text-sm text-muted-foreground">{empty}</p>;
  return <ul className="divide-y border-t">{children}</ul>;
}

function Row({ href, code, title, detail }: { href: string; code: string; title: React.ReactNode; detail: React.ReactNode }) {
  return (
    <li>
      <Link href={href} className="grid gap-0.5 px-6 py-3 hover:bg-muted/50">
        <p className="flex flex-wrap items-center gap-2">
          <span className="tabular text-sm font-semibold text-primary">{code}</span>
          <span className="font-semibold">{title}</span>
        </p>
        {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
      </Link>
    </li>
  );
}
