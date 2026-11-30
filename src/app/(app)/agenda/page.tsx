import Link from "next/link";
import type { Metadata } from "next";
import { after } from "next/server";
import { CalendarPlus, ChevronLeft, ChevronRight, LockKeyhole } from "lucide-react";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { patientDoctorOptions } from "@/lib/auth/permissions";
import { displayName } from "@/lib/patients";
import { sanitizeSearch } from "@/lib/professionals";
import { syncCalendar } from "@/lib/google/sync";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { TEAM_STATUS_BADGE, TEAM_STATUS_LABEL, type ConflictStatus, type TeamStatus } from "@/lib/team";
import { Badge } from "@/components/ui/badge";
import {
  STATUS_LABEL,
  SURGERY_STATUSES,
  addDays,
  addMonths,
  ANONYMIZED_PATIENT_LABEL,
  dayKeySP,
  durationLabel,
  formatTimeSP,
  monthLabel,
  monthStart,
  startOfDaySP,
  todaySP,
  weekStart,
  weekdayLabel,
  type SurgeryStatus,
} from "@/lib/surgeries";
import { cn } from "@/lib/utils";
import { StatusBadge } from "../cirurgias/surgery-ui";

export const metadata: Metadata = { title: "Agenda" };

type Row = {
  id: string;
  code: string;
  status: SurgeryStatus;
  scheduled_start: string | null;
  duration_minutes: number;
  responsible_doctor_id: string;
  patient: { full_name: string; social_name: string | null } | null;
  hospital: { name: string; unit: string | null } | null;
  procs: { description: string; is_primary: boolean }[];
  team_status: TeamStatus | null;
  conflict_status: ConflictStatus | null;
};

type Busy = { doctor_id: string; starts_at: string; ends_at: string };

const VIEWS = [
  { key: "lista", label: "Lista" },
  { key: "semana", label: "Semana" },
  { key: "mes", label: "Mês" },
] as const;
type View = (typeof VIEWS)[number]["key"];

// A paciente entra com junção interna só na busca por nome (o filtro precisa
// cortar as cirurgias). Fora dela, a cirurgia realizada de uma paciente excluída
// (LGPD, anonimizada) também aparece.
const selectFor = (byPatientName: boolean) => `id, code, status, scheduled_start, duration_minutes, responsible_doctor_id,
  patient:patients${byPatientName ? "!inner" : ""}(full_name, social_name), hospital:hospitals(name, unit),
  procs:surgery_procedures(description, is_primary), team_status, conflict_status`;

const STATUS_DOT: Record<SurgeryStatus, string> = {
  rascunho: "border-l-warning-foreground",
  agendada: "border-l-primary",
  realizada: "border-l-muted-foreground",
  cancelada: "border-l-border",
};

function primaryProcedure(r: Row) {
  return (r.procs.find((p) => p.is_primary) ?? r.procs[0])?.description ?? "Procedimento a definir";
}

export default async function AgendaPage({ searchParams }: PageProps<"/agenda">) {
  const ctx = await requireOrg("/agenda");
  const sp = await searchParams;
  const supabase = await createClient();
  const doctors = await patientDoctorOptions(ctx, supabase);
  const orgId = ctx.activeOrg.organization_id;

  if (!doctors.length) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Agenda" />
        <Card>
          <CardHeader className="flex-row items-start gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-primary">
              <LockKeyhole className="size-5" aria-hidden />
            </span>
            <div className="grid gap-1">
              <CardTitle>Você não tem agenda de cirurgias nesta organização</CardTitle>
              <CardDescription>
                {ctx.roles.includes("admin")
                  ? "Como administrador, você vê só contagens, nunca cirurgias nem pacientes (LGPD)."
                  : ctx.roles.includes("secretaria")
                    ? "A secretária vê a agenda dos médicos que a delegaram. Peça a delegação ao médico."
                    : "A agenda é do médico responsável e das secretárias que ele delegou. As cirurgias em que você participa como equipe estão em Minhas participações."}
              </CardDescription>
            </div>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const view: View = VIEWS.some((v) => v.key === sp.vista) ? (sp.vista as View) : "lista";
  const today = todaySP();
  const day = typeof sp.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.data) ? sp.data : today;
  const doctorFilter = doctors.some((d) => d.doctor_id === sp.medico) ? (sp.medico as string) : "";
  const statusFilter = SURGERY_STATUSES.includes(sp.situacao as SurgeryStatus) ? (sp.situacao as SurgeryStatus) : "";
  const rawQ = typeof sp.q === "string" ? sp.q : "";
  const q = sanitizeSearch(rawQ);
  const canWrite = doctors.some((d) => d.can_write);
  const doctorName = new Map(doctors.map((d) => [d.doctor_id, d.full_name]));

  // Período de cada visão (dias em São Paulo).
  const [from, to] =
    view === "semana" ? [weekStart(day), addDays(weekStart(day), 7)]
    : view === "mes" ? [weekStart(monthStart(day)), addDays(weekStart(addDays(addMonths(day, 1), -1)), 7)]
    : [day, addDays(day, 60)];

  const byCode = /^cir[-\s]?\d/i.test(q) || /^\d+$/.test(q);
  let query = supabase.from("surgeries").select(selectFor(Boolean(q) && !byCode)).eq("organization_id", orgId).order("scheduled_start").limit(500);
  if (doctorFilter) query = query.eq("responsible_doctor_id", doctorFilter);
  if (statusFilter) query = query.eq("status", statusFilter);
  else if (view === "lista") query = query.in("status", ["agendada", "rascunho"]);
  else query = query.neq("status", "cancelada");
  const searching = Boolean(q);
  if (searching) {
    // Busca: código ou nome da paciente, em qualquer data.
    query = byCode ? query.ilike("code", `%${q}%`) : query.or(`full_name.ilike.*${q}*,social_name.ilike.*${q}*`, { referencedTable: "patients" });
  } else {
    query = query.gte("scheduled_start", startOfDaySP(from)).lt("scheduled_start", startOfDaySP(to));
  }

  const draftsQuery = supabase
    .from("surgeries")
    .select(selectFor(false))
    .eq("organization_id", orgId)
    .eq("status", "rascunho")
    .is("scheduled_start", null)
    .order("created_at", { ascending: false })
    .limit(20);
  const [{ data, error }, { data: draftData }] = await Promise.all([
    query,
    view === "lista" && !searching && (!statusFilter || statusFilter === "rascunho")
      ? doctorFilter ? draftsQuery.eq("responsible_doctor_id", doctorFilter) : draftsQuery
      : Promise.resolve({ data: [] }),
  ]);
  const rows = (data as unknown as Row[] | null) ?? [];

  // "Ocupado" dos médicos fora desta agenda (outras organizações ou equipe de outro médico), só na semana (S13).
  const busy: Busy[] = [];
  if (view === "semana" && !searching) {
    const targets = doctorFilter ? [doctorFilter] : doctors.slice(0, 5).map((d) => d.doctor_id);
    const results = await Promise.all(
      targets.map((id) =>
        supabase.rpc("busy_slots", { p_org: orgId, p_user: id, p_from: startOfDaySP(from), p_to: startOfDaySP(to) }).then((r) =>
          ((r.data as { starts_at: string; ends_at: string }[] | null) ?? []).map((b) => ({ doctor_id: id, ...b })),
        ),
      ),
    );
    busy.push(...results.flat());
  }
  const busyByDay = new Map<string, Busy[]>();
  for (const b of busy) busyByDay.set(dayKeySP(b.starts_at), [...(busyByDay.get(dayKeySP(b.starts_at)) ?? []), b]);

  // Mantém o Google Agenda de quem abriu a agenda em dia (no máximo a cada 10 min).
  const base = await siteUrl();
  after(() => syncCalendar(supabase, ctx.userId, base).catch(() => undefined));
  const drafts = (draftData as unknown as Row[] | null) ?? [];

  const byDay = new Map<string, Row[]>();
  for (const r of rows) {
    const key = r.scheduled_start ? dayKeySP(r.scheduled_start) : "sem-data";
    byDay.set(key, [...(byDay.get(key) ?? []), r]);
  }

  const link = (params: Record<string, string>) => {
    const u = new URLSearchParams();
    const merged = { vista: view, data: day, medico: doctorFilter, situacao: statusFilter, ...params };
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "vista" && v === "lista") && !(k === "data" && v === today)) u.set(k, v);
    const s = u.toString();
    return s ? `/agenda?${s}` : "/agenda";
  };
  const step = view === "mes" ? (n: number) => addMonths(day, n) : view === "semana" ? (n: number) => addDays(day, 7 * n) : (n: number) => addDays(day, 30 * n);
  const periodLabel =
    view === "mes" ? monthLabel(day)
    : view === "semana" ? `Semana de ${weekdayLabel(weekStart(day), "short")} a ${weekdayLabel(addDays(weekStart(day), 6), "short")}`
    : day === today ? "A partir de hoje" : `A partir de ${weekdayLabel(day)}`;
  const multipleDoctors = doctors.length > 1;
  const showDoctor = multipleDoctors && !doctorFilter;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Agenda"
        description={
          multipleDoctors
            ? "Cirurgias dos médicos que delegaram a você. Cada médico vê só a própria agenda."
            : "Suas cirurgias nesta organização. Outros médicos do grupo não veem esta agenda."
        }
        action={
          canWrite && (
            <Button asChild>
              <Link href="/cirurgias/nova"><CalendarPlus aria-hidden /> Nova cirurgia</Link>
            </Button>
          )
        }
      />
      {sp.descartado === "1" && <Alert variant="success">Rascunho descartado.</Alert>}

      <form role="search" className={cn("grid gap-4 sm:items-end", multipleDoctors ? "sm:grid-cols-[1fr_220px_180px_auto]" : "sm:grid-cols-[1fr_180px_auto]")}>
        <input type="hidden" name="vista" value={view} />
        <Field label="Buscar" htmlFor="q">
          <Input id="q" name="q" defaultValue={rawQ} placeholder="Nome da paciente ou código (CIR-…)" maxLength={60} autoComplete="off" />
        </Field>
        {multipleDoctors && (
          <Field label="Médico" htmlFor="medico">
            <Select id="medico" name="medico" defaultValue={doctorFilter}>
              <option value="">Todos</option>
              {doctors.map((d) => <option key={d.doctor_id} value={d.doctor_id}>{d.full_name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Situação" htmlFor="situacao">
          <Select id="situacao" name="situacao" defaultValue={statusFilter}>
            <option value="">{view === "lista" ? "Agendadas e rascunhos" : "Todas, menos canceladas"}</option>
            {SURGERY_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select>
        </Field>
        <div className="flex gap-2">
          <Button type="submit" variant="outline">Filtrar</Button>
          {(rawQ || doctorFilter || statusFilter) && (
            <Button asChild variant="ghost"><Link href={view === "lista" ? "/agenda" : `/agenda?vista=${view}`}>Limpar</Link></Button>
          )}
        </div>
      </form>

      {!searching && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <Button asChild variant="outline" size="icon" className="size-9">
              <Link href={link({ data: step(-1) })} aria-label="Período anterior"><ChevronLeft aria-hidden /></Link>
            </Button>
            <Button asChild variant="outline" size="icon" className="size-9">
              <Link href={link({ data: step(1) })} aria-label="Próximo período"><ChevronRight aria-hidden /></Link>
            </Button>
            <Button asChild variant="ghost" size="sm"><Link href={link({ data: today })}>Hoje</Link></Button>
            <h2 className="ml-2 text-[1.0625rem] font-semibold first-letter:uppercase">{periodLabel}</h2>
          </div>
          <div role="tablist" aria-label="Visualização" className="flex rounded-md border bg-card p-0.5">
            {VIEWS.map((v) => (
              <Link
                key={v.key}
                role="tab"
                aria-selected={view === v.key}
                href={link({ vista: v.key })}
                className={cn("rounded px-3 py-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground", view === v.key && "bg-primary text-primary-foreground hover:text-primary-foreground")}
              >
                {v.label}
              </Link>
            ))}
          </div>
        </div>
      )}

      {error && <Alert variant="destructive">Não foi possível carregar a agenda.</Alert>}

      {(searching || view === "lista") && (
        <ListView byDay={byDay} drafts={drafts} showDoctor={showDoctor} doctorName={doctorName} empty={searching ? "Nenhuma cirurgia encontrada." : "Nenhuma cirurgia nos próximos 60 dias."} />
      )}
      {!searching && view === "semana" && <WeekView from={from} byDay={byDay} busyByDay={busyByDay} today={today} showDoctor={showDoctor} doctorName={doctorName} />}
      {!searching && view === "mes" && <MonthView from={from} to={to} month={day.slice(0, 7)} byDay={byDay} today={today} weekLink={(d) => link({ vista: "semana", data: d })} />}
    </div>
  );
}

function SurgeryLine({ r, showDoctor, doctorName }: { r: Row; showDoctor: boolean; doctorName: Map<string, string> }) {
  return (
    <li className={cn("relative grid gap-x-4 gap-y-1 border-l-4 px-4 py-3 hover:bg-muted/50 sm:grid-cols-[88px_minmax(0,1fr)_auto] sm:items-center", STATUS_DOT[r.status])}>
      <p className="tabular text-[0.9375rem] font-semibold">
        {r.scheduled_start ? formatTimeSP(r.scheduled_start) : "—"}
        <span className="block text-xs font-normal text-muted-foreground">{durationLabel(r.duration_minutes)}</span>
      </p>
      <div className="min-w-0">
        <Link href={`/cirurgias/${r.id}`} className="font-semibold after:absolute after:inset-0 hover:text-primary">
          {r.patient ? displayName(r.patient) : ANONYMIZED_PATIENT_LABEL}
        </Link>
        <p className="truncate text-sm text-muted-foreground">
          {primaryProcedure(r)} · {r.hospital ? `${r.hospital.name}${r.hospital.unit ? ` · ${r.hospital.unit}` : ""}` : "hospital a definir"}
          {showDoctor && ` · ${doctorName.get(r.responsible_doctor_id) ?? ""}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="tabular text-xs text-muted-foreground">{r.code}</span>
        {r.status === "agendada" && r.conflict_status === "conflito" && <Badge variant="destructive">Conflito de agenda</Badge>}
        {r.status === "agendada" && r.team_status && r.team_status !== "completa" && (
          <Badge variant={TEAM_STATUS_BADGE[r.team_status]}>{TEAM_STATUS_LABEL[r.team_status]}</Badge>
        )}
        <StatusBadge status={r.status} />
      </div>
    </li>
  );
}

function ListView({ byDay, drafts, showDoctor, doctorName, empty }: { byDay: Map<string, Row[]>; drafts: Row[]; showDoctor: boolean; doctorName: Map<string, string>; empty: string }) {
  const days = [...byDay.entries()].sort(([a], [b]) => (a === "sem-data" ? 1 : b === "sem-data" ? -1 : a.localeCompare(b)));
  return (
    <div className="grid gap-6">
      {drafts.length > 0 && (
        <section aria-labelledby="drafts" className="grid gap-2">
          <h3 id="drafts" className="text-sm font-bold uppercase tracking-[0.08em] text-warning-foreground">Rascunhos sem data</h3>
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {drafts.map((r) => <SurgeryLine key={r.id} r={r} showDoctor={showDoctor} doctorName={doctorName} />)}
          </ul>
        </section>
      )}
      {days.length === 0 && drafts.length === 0 && (
        <Card><CardHeader><CardTitle>{empty}</CardTitle><CardDescription>Ajuste o período ou os filtros.</CardDescription></CardHeader></Card>
      )}
      {days.map(([d, items]) => (
        <section key={d} aria-labelledby={`d-${d}`} className="grid gap-2">
          <h3 id={`d-${d}`} className="text-sm font-bold uppercase tracking-[0.08em] text-primary">
            {d === "sem-data" ? "Sem data" : weekdayLabel(d)}
          </h3>
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {items.map((r) => <SurgeryLine key={r.id} r={r} showDoctor={showDoctor} doctorName={doctorName} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function WeekView({ from, byDay, busyByDay, today, showDoctor, doctorName }: { from: string; byDay: Map<string, Row[]>; busyByDay: Map<string, Busy[]>; today: string; showDoctor: boolean; doctorName: Map<string, string> }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  return (
    <div className="grid gap-2 md:grid-cols-7">
      {days.map((d) => {
        const items = byDay.get(d) ?? [];
        return (
          <section key={d} aria-labelledby={`w-${d}`} className={cn("grid min-h-28 content-start gap-2 rounded-lg border bg-card p-2", d === today && "border-primary")}>
            <h3 id={`w-${d}`} className={cn("px-1 text-xs font-semibold capitalize text-muted-foreground", d === today && "text-primary")}>
              {weekdayLabel(d, "short")}
            </h3>
            {items.length === 0 && <p className="px-1 text-xs text-muted-foreground/70 md:hidden">Sem cirurgias</p>}
            {items.map((r) => (
              <Link
                key={r.id}
                href={`/cirurgias/${r.id}`}
                className={cn("grid gap-0.5 rounded-md border-l-4 bg-muted/60 px-2 py-1.5 text-xs hover:bg-secondary", STATUS_DOT[r.status], r.status === "rascunho" && "bg-warning/60")}
              >
                <span className="tabular font-semibold">{r.scheduled_start ? formatTimeSP(r.scheduled_start) : ""} · {STATUS_LABEL[r.status]}</span>
                <span className="font-semibold text-foreground">{r.patient ? displayName(r.patient) : ANONYMIZED_PATIENT_LABEL}</span>
                <span className="line-clamp-2 text-muted-foreground">{primaryProcedure(r)}</span>
                <span className="truncate text-muted-foreground">{r.hospital?.name ?? "Hospital a definir"}</span>
                {showDoctor && <span className="truncate text-muted-foreground">{doctorName.get(r.responsible_doctor_id)}</span>}
                {r.status === "agendada" && r.team_status && r.team_status !== "completa" && (
                  <span className="truncate font-semibold text-warning-foreground">{TEAM_STATUS_LABEL[r.team_status]}</span>
                )}
              </Link>
            ))}
            {(busyByDay.get(d) ?? []).map((b, i) => (
              <p
                key={`b-${i}`}
                className="grid gap-0.5 rounded-md border border-dashed px-2 py-1.5 text-xs text-muted-foreground"
                title="Compromisso em outra agenda (outra organização ou equipe de outro médico). Os detalhes não aparecem aqui."
              >
                <span className="tabular font-semibold">{formatTimeSP(b.starts_at)}–{formatTimeSP(b.ends_at)}</span>
                <span>Ocupado{showDoctor ? ` · ${doctorName.get(b.doctor_id) ?? ""}` : ""}</span>
              </p>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function MonthView({ from, to, month, byDay, today, weekLink }: { from: string; to: string; month: string; byDay: Map<string, Row[]>; today: string; weekLink: (d: string) => string }) {
  const days: string[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) days.push(d);
  const names = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="grid grid-cols-7 border-b bg-muted/60 text-center text-xs font-semibold text-muted-foreground">
        {names.map((n) => <span key={n} className="py-2">{n}</span>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const items = byDay.get(d) ?? [];
          const inMonth = d.startsWith(month);
          return (
            <Link
              key={d}
              href={weekLink(d)}
              className={cn("grid min-h-20 content-start gap-1 border-b border-r p-1.5 text-xs hover:bg-muted/50 sm:min-h-24", !inMonth && "bg-muted/30 text-muted-foreground/60")}
              aria-label={`${weekdayLabel(d)}: ${items.length} ${items.length === 1 ? "cirurgia" : "cirurgias"}`}
            >
              <span className={cn("tabular grid size-6 place-items-center rounded-full font-semibold", d === today && "bg-primary text-primary-foreground")}>
                {Number(d.slice(8))}
              </span>
              {items.slice(0, 3).map((r) => (
                <span key={r.id} className={cn("hidden truncate rounded border-l-[3px] bg-muted/70 px-1 py-0.5 sm:block", STATUS_DOT[r.status])}>
                  <span className="tabular">{r.scheduled_start ? formatTimeSP(r.scheduled_start) : ""}</span> {r.patient ? displayName(r.patient).split(" ")[0] : ""}
                </span>
              ))}
              {items.length > 0 && <span className="font-semibold text-primary sm:hidden">{items.length}</span>}
              {items.length > 3 && <span className="hidden font-semibold text-primary sm:block">+{items.length - 3}</span>}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
