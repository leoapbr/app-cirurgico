import Link from "next/link";
import { Banknote, FileWarning, Receipt, UsersRound } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import {
  BILLING_STATUS_BADGE,
  BILLING_STATUS_LABEL,
  GLOSA_STATUS_LABEL,
  money,
  ruleValueLabel,
  type BillingGlosa,
} from "@/lib/finance";
import { formatDate } from "@/lib/patients";
import { todaySP } from "@/lib/surgeries";
import { TEAM_ROLE_LABEL, type TeamRole } from "@/lib/team";
import { cn } from "@/lib/utils";
import { addGlosa, addPayment, addPayout, deletePayment, saveBilling, updateGlosa } from "./billing-actions";
import type { BillingBundle, SurgeryBundle } from "./data";

const amountInput = { inputMode: "decimal" as const, placeholder: "0,00", pattern: "[0-9.,]*" };
const toInput = (v: string | null) => (v === null ? "" : Number(v).toFixed(2).replace(".", ","));

/** Aba Faturamento: conta, recebimentos, glosas e honorários da cirurgia realizada. */
export function BillingPanel({ b, data, canConfigure }: { b: SurgeryBundle; data: BillingBundle; canConfigure: boolean }) {
  const s = b.surgery;
  if (s.status !== "realizada" || !data.billing) {
    return <Alert>O faturamento começa quando a cirurgia é marcada como realizada: a conta nasce sozinha, com o convênio da cirurgia.</Alert>;
  }
  const bl = data.billing;
  const today = todaySP();
  const hidden = (
    <>
      <input type="hidden" name="billing_id" value={bl.id} />
      <input type="hidden" name="surgery_id" value={s.id} />
    </>
  );
  const totalPercent = data.honorariums.filter((h) => h.kind === "percentual").reduce((n, h) => n + Number(h.value ?? 0), 0);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Receipt className="size-5 text-primary" aria-hidden /> Conta
            <Badge variant={BILLING_STATUS_BADGE[bl.status]}>{BILLING_STATUS_LABEL[bl.status]}</Badge>
          </CardTitle>
          <CardDescription>{bl.payer_label}. Registro manual: nada é enviado à operadora pelo app.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Amount label="Previsto" value={bl.expected_amount} />
            <Amount label="Faturado" value={bl.billed_amount} hint={bl.billed_on ? `em ${formatDate(bl.billed_on)}` : undefined} />
            <Amount label="Recebido" value={bl.received} />
            <Amount label="Glosa em aberto" value={bl.glosa_open} tone={Number(bl.glosa_open) > 0 ? "alert" : undefined} />
            <Amount label="Glosa perdida" value={bl.glosa_lost} />
            <Amount label="A receber" value={bl.pending} tone={Number(bl.pending) > 0 ? "warn" : undefined} />
          </dl>
          {bl.protocol && <p className="text-sm text-muted-foreground">Protocolo <span className="tabular">{bl.protocol}</span></p>}
          {bl.notes && <p className="text-sm">{bl.notes}</p>}
          {b.canWrite && (
            <details open={bl.status === "a_faturar"}>
              <summary className="cursor-pointer text-sm font-semibold text-primary">{bl.billed_on ? "Editar faturamento" : "Registrar faturamento"}</summary>
              <ActionForm action={saveBilling} submitLabel="Salvar" pendingLabel="Salvando…" className="mt-3 gap-3">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Valor previsto (R$)" htmlFor="bl-expected">
                    <Input id="bl-expected" name="expected_amount" {...amountInput} defaultValue={toInput(bl.expected_amount)} />
                  </Field>
                  <Field label="Valor faturado (R$)" htmlFor="bl-billed">
                    <Input id="bl-billed" name="billed_amount" {...amountInput} defaultValue={toInput(bl.billed_amount)} />
                  </Field>
                  <Field label="Faturado em" htmlFor="bl-date">
                    <Input id="bl-date" name="billed_on" type="date" max={today} defaultValue={bl.billed_on ?? ""} />
                  </Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                  <Field label="Protocolo da conta" htmlFor="bl-protocol">
                    <Input id="bl-protocol" name="protocol" maxLength={60} defaultValue={bl.protocol ?? ""} />
                  </Field>
                  <label className="flex items-center gap-2 pb-2 text-sm font-medium">
                    <input type="checkbox" name="in_analysis" defaultChecked={bl.in_analysis} /> Em análise na operadora
                  </label>
                </div>
                <Field label="Observações" htmlFor="bl-notes" hint="Sem dados clínicos.">
                  <Input id="bl-notes" name="notes" maxLength={1000} defaultValue={bl.notes ?? ""} />
                </Field>
              </ActionForm>
            </details>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Banknote className="size-5 text-primary" aria-hidden /> Recebimentos</CardTitle>
          <CardDescription>Cada valor que entrou, com a data e a divergência, se houver.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.payments.length === 0 && <p className="border-t px-6 py-4 text-sm text-muted-foreground">Nenhum recebimento registrado.</p>}
          <ul className="divide-y border-t">
            {data.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-6 py-3">
                <p>
                  <span className="tabular font-semibold">{money(p.amount)}</span>
                  <span className="text-sm text-muted-foreground"> · {formatDate(p.received_on)}</span>
                  {p.note && <span className="block text-sm">{p.note}</span>}
                </p>
                {b.canWrite && <RemoveButton id={p.id} surgeryId={s.id} kind="payment" />}
              </li>
            ))}
          </ul>
          {b.canWrite && (
            <details className="border-t px-6 py-4">
              <summary className="cursor-pointer text-sm font-semibold text-primary">Registrar recebimento</summary>
              <ActionForm action={addPayment} submitLabel="Registrar" pendingLabel="Salvando…" className="mt-3 gap-3">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Valor (R$)" htmlFor="pay-amount">
                    <Input id="pay-amount" name="amount" required {...amountInput} />
                  </Field>
                  <Field label="Recebido em" htmlFor="pay-date">
                    <Input id="pay-date" name="received_on" type="date" required max={today} defaultValue={today} />
                  </Field>
                  <Field label="Divergência (opcional)" htmlFor="pay-note">
                    <Input id="pay-note" name="note" maxLength={500} placeholder="Ex.: pago a menor" />
                  </Field>
                </div>
              </ActionForm>
            </details>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><FileWarning className="size-5 text-primary" aria-hidden /> Glosas e recursos</CardTitle>
          <CardDescription>Valor glosado, motivo e o andamento do recurso. Glosa revertida volta a ser devida; aceita sai do que falta receber.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.glosas.length === 0 && <p className="border-t px-6 py-4 text-sm text-muted-foreground">Nenhuma glosa.</p>}
          <ul className="divide-y border-t">
            {data.glosas.map((g) => <GlosaRow key={g.id} g={g} surgeryId={s.id} canEdit={b.canWrite} today={today} />)}
          </ul>
          {b.canWrite && bl.billed_on && (
            <details className="border-t px-6 py-4">
              <summary className="cursor-pointer text-sm font-semibold text-primary">Registrar glosa</summary>
              <ActionForm action={addGlosa} submitLabel="Registrar glosa" pendingLabel="Salvando…" className="mt-3 gap-3">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                  <Field label="Valor (R$)" htmlFor="gl-amount">
                    <Input id="gl-amount" name="amount" required {...amountInput} />
                  </Field>
                  <Field label="Motivo" htmlFor="gl-reason">
                    <Input id="gl-reason" name="reason" required minLength={3} maxLength={300} placeholder="Ex.: código não autorizado" />
                  </Field>
                </div>
              </ActionForm>
            </details>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><UsersRound className="size-5 text-primary" aria-hidden /> Honorários da equipe</CardTitle>
          <CardDescription>
            Previsto sobre o faturado e distribuível sobre o recebido, pela regra de cada função ou profissional. Pagamentos ficam registrados aqui; o app não transfere dinheiro.{" "}
            <Link href="/configuracoes/honorarios" className="font-semibold text-primary hover:underline">{canConfigure ? "Configurar regras" : "Ver regras"}</Link>
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 p-0">
          {totalPercent > 100 && <Alert variant="destructive" className="mx-6">As regras em percentual somam {totalPercent}% do valor: confira a configuração.</Alert>}
          {data.honorariums.length === 0 ? (
            <p className="border-t px-6 py-4 text-sm text-muted-foreground">Nenhum profissional confirmado na equipe.</p>
          ) : (
            <div className="overflow-x-auto border-t">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-6 py-2 font-medium">Profissional</th>
                    <th className="px-3 py-2 font-medium">Regra</th>
                    <th className="px-3 py-2 text-right font-medium">Previsto</th>
                    <th className="px-3 py-2 text-right font-medium">Distribuível</th>
                    <th className="px-3 py-2 text-right font-medium">Pago</th>
                    <th className="px-6 py-2 text-right font-medium">Pendente</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.honorariums.map((h) => (
                    <tr key={h.professional_id}>
                      <td className="px-6 py-2">
                        <span className="font-semibold">{h.professional_name}</span>
                        <span className="block text-xs text-muted-foreground">{h.role ? TEAM_ROLE_LABEL[h.role as TeamRole] : "Fora da equipe"}</span>
                      </td>
                      <td className={cn("px-3 py-2", !h.rule_id && h.role && "text-destructive")}>{h.role ? ruleValueLabel(h.kind, h.value) : "—"}</td>
                      <td className="tabular px-3 py-2 text-right">{money(h.expected)}</td>
                      <td className="tabular px-3 py-2 text-right">{money(h.distributable)}</td>
                      <td className="tabular px-3 py-2 text-right">{money(h.paid)}</td>
                      <td className={cn("tabular px-6 py-2 text-right", Number(h.pending) > 0 && "font-semibold")}>{money(h.pending)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.payouts.length > 0 && (
            <ul className="divide-y border-t">
              {data.payouts.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-6 py-2 text-sm">
                  <span>
                    Pago a {data.honorariums.find((h) => h.professional_id === p.professional_id)?.professional_name ?? "profissional"}:{" "}
                    <span className="tabular font-semibold">{money(p.amount)}</span> em {formatDate(p.paid_on)}
                    {p.note && <span className="text-muted-foreground"> · {p.note}</span>}
                  </span>
                  {b.canWrite && <RemoveButton id={p.id} surgeryId={s.id} kind="payout" />}
                </li>
              ))}
            </ul>
          )}
          {b.canWrite && data.honorariums.some((h) => h.role) && (
            <details className="border-t px-6 py-4">
              <summary className="cursor-pointer text-sm font-semibold text-primary">Registrar pagamento a profissional</summary>
              <ActionForm action={addPayout} submitLabel="Registrar pagamento" pendingLabel="Salvando…" className="mt-3 gap-3">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Profissional" htmlFor="po-prof">
                    <Select id="po-prof" name="professional_id" required defaultValue="">
                      <option value="" disabled>Escolha</option>
                      {data.honorariums.filter((h) => h.role).map((h) => (
                        <option key={h.professional_id} value={h.professional_id}>
                          {h.professional_name} · pendente {money(h.pending)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Valor (R$)" htmlFor="po-amount">
                      <Input id="po-amount" name="amount" required {...amountInput} />
                    </Field>
                    <Field label="Pago em" htmlFor="po-date">
                      <Input id="po-date" name="paid_on" type="date" required max={today} defaultValue={today} />
                    </Field>
                  </div>
                </div>
                <Field label="Observação (opcional)" htmlFor="po-note">
                  <Input id="po-note" name="note" maxLength={300} placeholder="Ex.: PIX, referência do repasse" />
                </Field>
              </ActionForm>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Amount({ label, value, hint, tone }: { label: string; value: string | null; hint?: string; tone?: "alert" | "warn" }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("tabular text-lg font-semibold", tone === "alert" && "text-destructive", tone === "warn" && "text-warning-foreground")}>{money(value)}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function RemoveButton({ id, surgeryId, kind }: { id: string; surgeryId: string; kind: "payment" | "payout" }) {
  return (
    <ActionForm action={deletePayment} submitLabel="Remover" pendingLabel="…" size="sm" variant="ghost" inline>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="surgery_id" value={surgeryId} />
      <input type="hidden" name="kind" value={kind} />
    </ActionForm>
  );
}

function GlosaRow({ g, surgeryId, canEdit, today }: { g: BillingGlosa; surgeryId: string; canEdit: boolean; today: string }) {
  const hidden = (
    <>
      <input type="hidden" name="glosa_id" value={g.id} />
      <input type="hidden" name="surgery_id" value={surgeryId} />
    </>
  );
  return (
    <li className="grid gap-2 px-6 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="tabular font-semibold">{money(g.amount)}</span>
        <Badge variant={g.status === "revertida" ? "success" : g.status === "aceita" ? "outline" : g.status === "em_recurso" ? "warning" : "destructive"}>
          {GLOSA_STATUS_LABEL[g.status]}
        </Badge>
        <span className="text-sm">{g.reason}</span>
      </div>
      <p className="text-sm text-muted-foreground">
        Registrada em {formatDate(g.created_at.slice(0, 10))}
        {g.appealed_on && ` · recurso em ${formatDate(g.appealed_on)}`}
        {g.appeal_protocol && ` (protocolo ${g.appeal_protocol})`}
        {g.resolved_on && ` · resolvida em ${formatDate(g.resolved_on)}`}
        {g.recovered_amount && ` · recuperado ${money(g.recovered_amount)}`}
      </p>
      {g.notes && <p className="text-sm">{g.notes}</p>}
      {canEdit && g.status === "aberta" && (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-primary">Entrar com recurso</summary>
            <ActionForm action={updateGlosa} submitLabel="Registrar recurso" pendingLabel="Salvando…" size="sm" className="mt-2 gap-2">
              {hidden}
              <input type="hidden" name="status" value="em_recurso" />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Data do recurso" htmlFor={`ap-date-${g.id}`}>
                  <Input id={`ap-date-${g.id}`} name="appealed_on" type="date" required max={today} defaultValue={today} />
                </Field>
                <Field label="Protocolo (opcional)" htmlFor={`ap-prot-${g.id}`}>
                  <Input id={`ap-prot-${g.id}`} name="appeal_protocol" maxLength={60} />
                </Field>
              </div>
            </ActionForm>
          </details>
          <ActionForm action={updateGlosa} submitLabel="Aceitar a glosa" pendingLabel="…" size="sm" variant="ghost" inline>
            {hidden}
            <input type="hidden" name="status" value="aceita" />
          </ActionForm>
        </div>
      )}
      {canEdit && g.status === "em_recurso" && (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-primary">Recurso deferido</summary>
            <ActionForm action={updateGlosa} submitLabel="Registrar reversão" pendingLabel="Salvando…" size="sm" className="mt-2 gap-2">
              {hidden}
              <input type="hidden" name="status" value="revertida" />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Valor recuperado (R$)" htmlFor={`rv-amount-${g.id}`} hint="Vazio = o valor todo.">
                  <Input id={`rv-amount-${g.id}`} name="recovered_amount" {...amountInput} />
                </Field>
                <Field label="Resolvido em" htmlFor={`rv-date-${g.id}`}>
                  <Input id={`rv-date-${g.id}`} name="resolved_on" type="date" required max={today} defaultValue={today} />
                </Field>
              </div>
            </ActionForm>
          </details>
          <ActionForm action={updateGlosa} submitLabel="Recurso negado" pendingLabel="…" size="sm" variant="ghost" inline>
            {hidden}
            <input type="hidden" name="status" value="aceita" />
          </ActionForm>
        </div>
      )}
    </li>
  );
}
