import Link from "next/link";
import type { Metadata } from "next";
import { Settings2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Stat } from "@/components/stat";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import {
  BILLING_STATUSES,
  BILLING_STATUS_BADGE,
  BILLING_STATUS_LABEL,
  money,
  type BillingStatus,
  type FinanceBreakdownRow,
  type FinanceSummary,
  type HonorariumReportRow,
} from "@/lib/finance";
import { formatDate } from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeSP } from "@/lib/surgeries";

export const metadata: Metadata = { title: "Financeiro" };

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const uuidRe = /^[0-9a-f-]{36}$/;
const pick = (v: string | string[] | undefined, re: RegExp) => (typeof v === "string" && re.test(v) ? v : null);

type BillingRow = {
  id: string;
  status: BillingStatus;
  payer_label: string;
  expected_amount: string | null;
  billed_amount: string | null;
  billed_on: string | null;
  surgery: { id: string; code: string; responsible_doctor_id: string; performed_at: string } | null;
};

/** Faturamento, recebimentos, glosas e honorários (PRD módulos 12 e 13). Só registro: o app não transfere dinheiro. */
export default async function FinanceiroPage({ searchParams }: PageProps<"/financeiro">) {
  const sp = await searchParams;
  const ctx = await requireOrg("/financeiro");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const roles = ctx.activeOrg.roles;
  const operates = roles.includes("medico") || roles.includes("secretaria");
  const from = pick(sp.de, dateRe);
  const to = pick(sp.ate, dateRe);
  const doctor = pick(sp.medico, uuidRe);
  const payer = pick(sp.convenio, uuidRe);
  const status = typeof sp.situacao === "string" && (BILLING_STATUSES as string[]).includes(sp.situacao) ? (sp.situacao as BillingStatus) : null;
  const filters = { p_org: orgId, p_from: from, p_to: to, p_doctor: doctor, p_payer: payer };

  const [summaryRes, byPayer, byDoctor, byMonth, report, { data: doctorRows }, { data: payerRows }] = await Promise.all([
    supabase.rpc("finance_summary", filters),
    supabase.rpc("finance_breakdown", { ...filters, p_group: "convenio" }),
    supabase.rpc("finance_breakdown", { ...filters, p_group: "medico" }),
    supabase.rpc("finance_breakdown", { ...filters, p_group: "mes" }),
    supabase.rpc("honorarium_report", filters),
    supabase
      .from("memberships")
      .select("user_id, profile:profiles!memberships_user_id_fkey(full_name, email)")
      .eq("organization_id", orgId)
      .eq("status", "ativo")
      .contains("roles", ["medico"]),
    supabase.from("payers").select("id, name").or(`organization_id.is.null,organization_id.eq.${orgId}`).eq("active", true).order("name").limit(300),
  ]);
  const s = (summaryRes.data as FinanceSummary[] | null)?.[0] ?? null;
  const doctors = ((doctorRows as unknown as { user_id: string; profile: { full_name: string | null; email: string } | null }[] | null) ?? [])
    .map((d) => ({ id: d.user_id, name: d.profile?.full_name ?? d.profile?.email ?? "Médico" }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const payers = (payerRows as { id: string; name: string }[] | null) ?? [];

  // Contas uma a uma: o RLS mostra só as cirurgias que a pessoa acompanha. Admin não vê.
  let billings: BillingRow[] = [];
  if (operates) {
    let q = supabase
      .from("surgery_billings")
      .select("id, status, payer_label, expected_amount, billed_amount, billed_on, surgery:surgeries!inner(id, code, responsible_doctor_id, performed_at)")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (status) q = q.eq("status", status);
    if (payer) q = q.eq("payer_id", payer);
    if (doctor) q = q.eq("surgery.responsible_doctor_id", doctor);
    if (from) q = q.gte("surgery.performed_at", `${from}T00:00:00-03:00`);
    if (to) q = q.lte("surgery.performed_at", `${to}T23:59:59.999-03:00`);
    const { data } = await q;
    billings = ((data as unknown as BillingRow[] | null) ?? []).filter((b) => b.surgery);
  }
  const canConfigure = roles.includes("medico") || roles.includes("admin");
  const anyFilter = from || to || doctor || payer || status;
  const keep = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ de: from, ate: to, medico: doctor, convenio: payer, situacao: status, ...extra })) if (v) p.set(k, v);
    const qs = p.toString();
    return qs ? `/financeiro?${qs}` : "/financeiro";
  };

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Financeiro"
        description="Faturamento das cirurgias realizadas, recebimentos, glosas e honorários da equipe. É controle e registro: nenhum valor é transferido pelo app."
        action={
          canConfigure ? (
            <Button asChild variant="outline">
              <Link href="/configuracoes/honorarios"><Settings2 aria-hidden /> Regras de honorários</Link>
            </Button>
          ) : undefined
        }
      />

      <form className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end" method="get">
        <label className="grid gap-1 text-sm font-medium">Realizada de<Input type="date" name="de" defaultValue={from ?? ""} /></label>
        <label className="grid gap-1 text-sm font-medium">até<Input type="date" name="ate" defaultValue={to ?? ""} /></label>
        <label className="grid gap-1 text-sm font-medium">
          Médico responsável
          <Select name="medico" defaultValue={doctor ?? ""}>
            <option value="">Todos</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Convênio
          <Select name="convenio" defaultValue={payer ?? ""}>
            <option value="">Todos</option>
            {payers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </label>
        {status && <input type="hidden" name="situacao" value={status} />}
        <div className="flex gap-2">
          <Button type="submit">Filtrar</Button>
          {anyFilter && <Button asChild variant="ghost"><Link href="/financeiro">Limpar</Link></Button>}
        </div>
      </form>

      {summaryRes.error && <Alert variant="destructive">Não foi possível carregar os números.</Alert>}
      {s && (
        <section aria-label="Números do período" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="A faturar" value={s.a_faturar} tone={s.a_faturar ? "warn" : undefined} hint={`${money(s.a_faturar_previsto)} previstos · ${s.contas} contas no período`} />
          <Stat label="Faturado" value={money(s.faturado)} />
          <Stat label="Recebido" value={money(s.recebido)} />
          <Stat label="Pendente de recebimento" value={money(s.pendente)} tone={Number(s.pendente) > 0 ? "warn" : undefined} hint="faturado − recebido − glosas" />
          <Stat label="Glosado em aberto" value={money(s.glosado)} tone={Number(s.glosado) > 0 ? "alert" : undefined} hint={`${money(s.em_recurso)} em recurso`} />
          <Stat label="Glosa perdida" value={money(s.glosa_perdida)} hint={`${money(s.recuperado)} recuperados em recurso`} />
          <Stat label="Honorários previstos" value={money(s.honorarios_previstos)} hint={`${money(s.honorarios_distribuiveis)} distribuíveis pelo recebido`} />
          <Stat label="Honorários pagos" value={money(s.honorarios_pagos)} />
        </section>
      )}

      {!operates && <Alert>Como administrador, você vê só os números da organização, sem pacientes nem cirurgias (LGPD).</Alert>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Breakdown title="Por convênio" rows={(byPayer.data as FinanceBreakdownRow[] | null) ?? []} />
        <Breakdown title="Por mês" rows={(byMonth.data as FinanceBreakdownRow[] | null) ?? []} />
      </div>
      {((byDoctor.data as FinanceBreakdownRow[] | null) ?? []).length > 1 && (
        <Breakdown title="Por médico responsável" rows={(byDoctor.data as FinanceBreakdownRow[] | null) ?? []} />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Honorários por profissional</CardTitle>
          <CardDescription>
            Previsto: pela regra, sobre o valor faturado. Distribuível: sobre o que já foi recebido. Pendente: distribuível menos o que já foi pago.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <HonorariumTable rows={(report.data as HonorariumReportRow[] | null) ?? []} />
        </CardContent>
      </Card>

      {operates && (
        <Card>
          <CardHeader>
            <CardTitle>Contas das cirurgias</CardTitle>
            <CardDescription>A conta nasce quando a cirurgia é marcada como realizada. Abra a cirurgia para faturar, lançar recebimentos e glosas.</CardDescription>
            <nav aria-label="Situação da conta" className="flex flex-wrap gap-1.5 pt-2">
              <Button asChild size="sm" variant={status ? "ghost" : "secondary"}><Link href={keep({ situacao: null })}>Todas</Link></Button>
              {BILLING_STATUSES.map((st) => (
                <Button key={st} asChild size="sm" variant={status === st ? "secondary" : "ghost"}>
                  <Link href={keep({ situacao: st })}>{BILLING_STATUS_LABEL[st]}</Link>
                </Button>
              ))}
            </nav>
          </CardHeader>
          <CardContent className="p-0">
            {billings.length === 0 ? (
              <p className="border-t px-6 py-4 text-sm text-muted-foreground">Nenhuma conta com esses filtros.</p>
            ) : (
              <ul className="divide-y border-t">
                {billings.map((b) => (
                  <li key={b.id}>
                    <Link href={`/cirurgias/${b.surgery!.id}?aba=faturamento`} className="grid gap-0.5 px-6 py-3 hover:bg-muted/50 sm:grid-cols-[1fr_auto] sm:items-center">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="tabular text-sm font-semibold text-primary">{b.surgery!.code}</span>
                          <Badge variant={BILLING_STATUS_BADGE[b.status]}>{BILLING_STATUS_LABEL[b.status]}</Badge>
                          <span className="text-sm">{b.payer_label}</span>
                        </p>
                        <p className="text-sm text-muted-foreground">
                          Realizada em {formatDateTimeSP(b.surgery!.performed_at)}
                          {b.billed_on && ` · faturada em ${formatDate(b.billed_on)}`}
                        </p>
                      </div>
                      <p className="tabular text-sm font-semibold sm:text-right">
                        {b.billed_amount !== null ? money(b.billed_amount) : <span className="text-muted-foreground">previsto {money(b.expected_amount)}</span>}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: FinanceBreakdownRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        {rows.length === 0 ? (
          <p className="border-t px-6 py-4 text-sm text-muted-foreground">Sem contas no período.</p>
        ) : (
          <table className="w-full border-t text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="px-6 py-2 font-medium" scope="col"></th>
                <th className="px-2 py-2 text-right font-medium" scope="col">Contas</th>
                <th className="px-2 py-2 text-right font-medium" scope="col">Faturado</th>
                <th className="px-2 py-2 text-right font-medium" scope="col">Recebido</th>
                <th className="px-2 py-2 text-right font-medium" scope="col">Glosado</th>
                <th className="py-2 pl-2 pr-6 text-right font-medium" scope="col">Pendente</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.group_key}>
                  <th className="px-6 py-2 text-left font-semibold" scope="row">{r.group_label}</th>
                  <td className="tabular px-2 py-2 text-right">{r.contas}</td>
                  <td className="tabular px-2 py-2 text-right">{money(r.faturado)}</td>
                  <td className="tabular px-2 py-2 text-right">{money(r.recebido)}</td>
                  <td className="tabular px-2 py-2 text-right">{money(r.glosado)}</td>
                  <td className="tabular py-2 pl-2 pr-6 text-right">{money(r.pendente)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

function HonorariumTable({ rows }: { rows: HonorariumReportRow[] }) {
  if (rows.length === 0) return <p className="border-t px-6 py-4 text-sm text-muted-foreground">Sem honorários no período.</p>;
  return (
    <table className="w-full border-t text-sm">
      <thead className="text-left text-muted-foreground">
        <tr>
          <th className="px-6 py-2 font-medium" scope="col">Profissional</th>
          <th className="px-2 py-2 text-right font-medium" scope="col">Cirurgias</th>
          <th className="px-2 py-2 text-right font-medium" scope="col">Previsto</th>
          <th className="px-2 py-2 text-right font-medium" scope="col">Distribuível</th>
          <th className="px-2 py-2 text-right font-medium" scope="col">Pago</th>
          <th className="py-2 pl-2 pr-6 text-right font-medium" scope="col">Pendente</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {rows.map((r) => (
          <tr key={r.professional_id}>
            <th className="px-6 py-2 text-left font-semibold" scope="row">
              {r.professional_name}
              {r.sem_regra > 0 && <Badge variant="warning" className="ml-2">{r.sem_regra} sem regra</Badge>}
            </th>
            <td className="tabular px-2 py-2 text-right">{r.cirurgias}</td>
            <td className="tabular px-2 py-2 text-right">{money(r.previsto)}</td>
            <td className="tabular px-2 py-2 text-right">{money(r.distribuivel)}</td>
            <td className="tabular px-2 py-2 text-right">{money(r.pago)}</td>
            <td className="tabular py-2 pl-2 pr-6 text-right font-semibold">{money(r.pendente)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
