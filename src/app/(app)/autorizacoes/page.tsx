import Link from "next/link";
import type { Metadata } from "next";
import { TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { AUTH_STATUSES, AUTH_STATUS_BADGE, AUTH_STATUS_LABEL, authNeedsAction, type AuthStatus, type AuthSubstatus } from "@/lib/authorizations";
import { displayName, formatDate } from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { ANONYMIZED_PATIENT_LABEL, dayKeySP, formatDateTimeSP, todaySP, type SurgeryStatus } from "@/lib/surgeries";
import { cn } from "@/lib/utils";
import { StatusBadge } from "../cirurgias/surgery-ui";

export const metadata: Metadata = { title: "Autorizações" };

type Row = {
  id: string;
  code: string;
  status: SurgeryStatus;
  scheduled_start: string | null;
  patient: { full_name: string; social_name: string | null } | null;
  insurance: { plan: { name: string; payer: { name: string } | null } | null } | null;
  authorization_status: AuthSubstatus | null;
  authorizations: { status: AuthStatus; protocol: string | null; requested_on: string | null; responded_on: string | null; valid_until: string | null }[];
};

const FILTERS = [{ key: "pendentes", label: "Pedem ação" }, { key: "todas", label: "Todas" }] as const;

/** Dias entre hoje e a cirurgia (São Paulo). */
function daysUntil(iso: string | null, today: string) {
  if (!iso) return null;
  return Math.round((Date.parse(dayKeySP(iso)) - Date.parse(today)) / 86400000);
}

export default async function AutorizacoesPage({ searchParams }: PageProps<"/autorizacoes">) {
  const sp = await searchParams;
  const ctx = await requireOrg("/autorizacoes");
  const supabase = await createClient();
  const filter = sp.ver === "todas" ? "todas" : "pendentes";
  const statusFilter = AUTH_STATUSES.includes(sp.status as AuthStatus) ? (sp.status as AuthStatus) : null;

  // O RLS mostra só as cirurgias de quem a pessoa responde (médico ou delegação).
  const { data } = await supabase
    .from("surgeries")
    .select(
      `id, code, status, scheduled_start, authorization_status,
       patient:patients(full_name, social_name),
       insurance:patient_insurances(plan:payer_plans(name, payer:payers(name))),
       authorizations(status, protocol, requested_on, responded_on, valid_until)`,
    )
    .eq("organization_id", ctx.activeOrg.organization_id)
    .in("status", ["rascunho", "agendada"])
    .not("patient_insurance_id", "is", null)
    .eq("authorizations.active", true)
    .order("scheduled_start", { ascending: true, nullsFirst: false })
    .limit(300);
  const all = (data as unknown as Row[] | null) ?? [];
  const counts = new Map<AuthSubstatus, number>();
  for (const r of all) if (r.authorization_status) counts.set(r.authorization_status, (counts.get(r.authorization_status) ?? 0) + 1);
  const rows = all.filter((r) =>
    statusFilter ? r.authorization_status === statusFilter : filter === "todas" || authNeedsAction(r.authorization_status),
  );
  const today = todaySP();

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Autorizações"
        description="Cirurgias em rascunho ou agendadas com convênio, pela situação da autorização. O registro é manual: atualize na aba Convênio e TUSS de cada cirurgia."
      />

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === "pendentes" ? "/autorizacoes" : "/autorizacoes?ver=todas"}
            aria-current={!statusFilter && filter === f.key ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-semibold text-muted-foreground hover:border-primary",
              !statusFilter && filter === f.key && "border-primary bg-success-soft text-primary",
            )}
          >
            {f.label}
          </Link>
        ))}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        {AUTH_STATUSES.filter((st) => counts.get(st)).map((st) => (
          <Link
            key={st}
            href={`/autorizacoes?status=${st}`}
            aria-current={statusFilter === st ? "page" : undefined}
            className={cn("rounded-full", statusFilter === st && "ring-2 ring-primary ring-offset-2 ring-offset-background")}
          >
            <Badge variant={AUTH_STATUS_BADGE[st]}>
              {AUTH_STATUS_LABEL[st]} <span className="tabular">{counts.get(st)}</span>
            </Badge>
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          {filter === "pendentes" && !statusFilter ? "Nenhuma autorização pedindo ação agora." : "Nenhuma cirurgia nesta situação."}
        </p>
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y">
              {rows.map((r) => {
                const a = r.authorizations[0];
                const days = daysUntil(r.scheduled_start, today);
                const urgent = days !== null && days <= 7 && r.authorization_status !== "aprovado";
                const expires = a?.valid_until && r.scheduled_start && a.valid_until < dayKeySP(r.scheduled_start);
                const name = r.patient ? displayName(r.patient) : ANONYMIZED_PATIENT_LABEL;
                return (
                  <li key={r.id}>
                    <Link href={`/cirurgias/${r.id}?aba=convenio`} className="grid gap-2 px-4 py-3 hover:bg-muted/50 md:grid-cols-[1fr_auto] md:items-center">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="tabular text-sm font-semibold text-primary">{r.code}</span>
                          <span className="font-semibold">{name}</span>
                          <StatusBadge status={r.status} />
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {r.insurance?.plan ? `${r.insurance.plan.payer?.name} · ${r.insurance.plan.name}` : "Convênio"} ·{" "}
                          {r.scheduled_start ? formatDateTimeSP(r.scheduled_start) : "data a definir"}
                          {a?.protocol && <> · protocolo <span className="tabular">{a.protocol}</span></>}
                          {a?.requested_on && <> · solicitada em <span className="tabular">{formatDate(a.requested_on)}</span></>}
                        </p>
                        {(urgent || expires) && (
                          <p className="mt-1 flex items-center gap-1.5 text-sm text-destructive">
                            <TriangleAlert className="size-4 shrink-0" aria-hidden />
                            {urgent && (days! < 0 ? "Data da cirurgia já passou" : days === 0 ? "Cirurgia hoje" : `Cirurgia em ${days} ${days === 1 ? "dia" : "dias"}`)}
                            {urgent && expires && " · "}
                            {expires && `Senha vence em ${formatDate(a!.valid_until)}, antes da cirurgia`}
                          </p>
                        )}
                      </div>
                      {r.authorization_status && (
                        <Badge variant={AUTH_STATUS_BADGE[r.authorization_status]}>{AUTH_STATUS_LABEL[r.authorization_status]}</Badge>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
