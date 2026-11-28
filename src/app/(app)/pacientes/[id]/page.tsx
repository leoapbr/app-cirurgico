import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarDays, CalendarPlus, ShieldCheck } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { patientDoctorOptions } from "@/lib/auth/permissions";
import {
  ACCOMMODATION_LABEL,
  LEGAL_BASIS_LABEL,
  ageLabel,
  displayName,
  formatCpf,
  formatDate,
  type Patient,
  type PatientInsurance,
} from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeSP, type SurgeryStatus } from "@/lib/surgeries";
import { cn, formatDateTime } from "@/lib/utils";
import { addInsurance, requestErasure, setInsuranceActive, setPatientActive, updatePatient } from "../actions";
import { Initials } from "../../profissionais/directory-table";
import { StatusBadge } from "../../cirurgias/surgery-ui";
import { InsuranceFields, PatientFields, textareaClass, type PlanOption } from "../patient-fields";

export const metadata: Metadata = { title: "Paciente" };

type ErasureRequest = { id: string; status: "pendente" | "executada" | "recusada"; requested_at: string; decided_at: string | null; decision_note: string | null };

function Detail({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-[0.9375rem]">{children}</dd>
    </div>
  );
}

function insuranceExpired(i: PatientInsurance) {
  if (!i.valid_until) return false;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return i.valid_until < today;
}

export default async function PacientePage({ params, searchParams }: PageProps<"/pacientes/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requireOrg(`/pacientes/${id}`);
  const supabase = await createClient();

  // A ficha completa só sai por get_patient, que confere o acesso e registra a leitura.
  const { data } = await supabase.rpc("get_patient", { p_patient: id });
  const patient = (data as Patient[] | null)?.[0];
  if (!patient || patient.organization_id !== ctx.activeOrg.organization_id) notFound();

  const [doctors, { data: insData }, { data: planData }, { data: reqData }, { data: surgData }] = await Promise.all([
    patientDoctorOptions(ctx, supabase),
    supabase
      .from("patient_insurances")
      .select("id, payer_plan_id, card_number, valid_until, accommodation, active, created_at, plan:payer_plans(name, payer:payers(name))")
      .eq("patient_id", patient.id)
      .order("active", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase.from("payer_plans").select("id, name, payer:payers(name)").eq("active", true),
    supabase
      .from("patient_erasure_requests")
      .select("id, status, requested_at, decided_at, decision_note")
      .eq("patient_id", patient.id)
      .order("requested_at", { ascending: false })
      .limit(5),
    supabase
      .from("surgeries")
      .select("id, code, status, scheduled_start, procs:surgery_procedures(description, is_primary)")
      .eq("patient_id", patient.id)
      .order("scheduled_start", { ascending: false, nullsFirst: true })
      .limit(20),
  ]);
  const surgeries =
    (surgData as unknown as { id: string; code: string; status: SurgeryStatus; scheduled_start: string | null; procs: { description: string; is_primary: boolean }[] }[] | null) ?? [];
  const canCreateSurgery = patient.active && doctors.some((d) => d.can_write);
  const doctor = doctors.find((d) => d.doctor_id === patient.responsible_doctor_id);
  const canWrite = Boolean(doctor?.can_write);
  const insurances = (insData as unknown as PatientInsurance[] | null) ?? [];
  const plans = ((planData as unknown as PlanOption[] | null) ?? []).sort((a, b) =>
    `${a.payer?.name}${a.name}`.localeCompare(`${b.payer?.name}${b.name}`, "pt-BR"),
  );
  const requests = (reqData as ErasureRequest[] | null) ?? [];
  const pendingRequest = requests.find((r) => r.status === "pendente");
  const name = displayName(patient);

  return (
    <div className="grid gap-6">
      <Link href="/pacientes" className="text-sm text-muted-foreground hover:underline">← Pacientes</Link>
      {sp.criado === "1" && <Alert variant="success">Paciente cadastrado.</Alert>}
      {sp.convenio === "erro" && (
        <Alert variant="destructive">O paciente foi salvo, mas o convênio não. Registre o convênio abaixo.</Alert>
      )}
      {sp.ja_cadastrado === "1" && (
        <Alert>Este CPF já estava cadastrado. Esta é a ficha existente; nada novo foi criado.</Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-6">
        <div className="flex items-center gap-4">
          <Initials name={name} className="size-14 text-lg" />
          <div className="grid gap-1">
            <h1 className="text-[1.75rem] font-bold leading-tight">{name}</h1>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-[0.9375rem] text-muted-foreground">
              {patient.social_name && <span>Registro: {patient.full_name}</span>}
              <span className="tabular">{formatDate(patient.birth_date)} · {ageLabel(patient.birth_date)}</span>
              <span>Responsável: {doctor?.full_name ?? "outro médico da organização"}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {patient.active ? <Badge variant="success">Ativo</Badge> : <Badge variant="outline">Inativo</Badge>}
          <Badge variant="secondary">Fictício</Badge>
          {pendingRequest && <Badge variant="warning">Exclusão solicitada</Badge>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Dados cadastrais</CardTitle>
              <CardDescription>
                Cada abertura desta ficha fica registrada no histórico de acesso da organização (LGPD).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {canWrite ? (
                <ActionForm action={updatePatient} submitLabel="Salvar alterações" pendingLabel="Salvando…" className="gap-6">
                  <input type="hidden" name="patient_id" value={patient.id} />
                  <PatientFields value={patient} />
                </ActionForm>
              ) : (
                <dl className="grid gap-4 sm:grid-cols-2">
                  <Detail label="Nome completo">{patient.full_name}</Detail>
                  <Detail label="Nome social">{patient.social_name ?? "—"}</Detail>
                  <Detail label="CPF"><span className="tabular">{formatCpf(patient.cpf)}</span></Detail>
                  <Detail label="Telefone">{patient.phone ?? "—"}</Detail>
                  <Detail label="E-mail">{patient.email ?? "—"}</Detail>
                  <Detail label="Responsável">
                    {patient.guardian_name
                      ? `${patient.guardian_name}${patient.guardian_relationship ? ` (${patient.guardian_relationship})` : ""}${patient.guardian_phone ? ` · ${patient.guardian_phone}` : ""}`
                      : "—"}
                  </Detail>
                  <Detail label="Base legal">{LEGAL_BASIS_LABEL[patient.legal_basis]}</Detail>
                  <Detail label="Observações" className="sm:col-span-2">{patient.notes ?? "—"}</Detail>
                </dl>
              )}
              {patient.legal_basis === "consentimento" && patient.consent_recorded_at && (
                <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
                  <ShieldCheck className="size-4 text-primary" aria-hidden />
                  Consentimento registrado em {formatDateTime(patient.consent_recorded_at)}.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Convênios</CardTitle>
              <CardDescription>A carteirinha aparece só para o médico responsável e a secretária delegada.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5">
              {insurances.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum convênio registrado. Sem convênio, a cirurgia é tratada como particular.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {insurances.map((i) => (
                    <li key={i.id} className={cn("grid gap-2 px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center", !i.active && "opacity-70")}>
                      <div className="min-w-0">
                        <p className="font-semibold">{i.plan?.payer?.name} · {i.plan?.name}</p>
                        <p className="text-sm text-muted-foreground">
                          Carteirinha <span className="tabular">{i.card_number}</span> · {ACCOMMODATION_LABEL[i.accommodation]}
                          {i.valid_until && <> · validade <span className="tabular">{formatDate(i.valid_until)}</span></>}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!i.active ? (
                          <Badge variant="outline">Encerrado</Badge>
                        ) : insuranceExpired(i) ? (
                          <Badge variant="warning">Vencido</Badge>
                        ) : (
                          <Badge variant="success">Ativo</Badge>
                        )}
                        {canWrite && (
                          <ActionForm
                            action={setInsuranceActive}
                            submitLabel={i.active ? "Encerrar" : "Reativar"}
                            size="sm"
                            variant="ghost"
                            inline
                          >
                            <input type="hidden" name="insurance_id" value={i.id} />
                            <input type="hidden" name="active" value={i.active ? "false" : "true"} />
                          </ActionForm>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {canWrite && patient.active && (
                <details className="group rounded-md border bg-muted/30 px-4 py-3">
                  <summary className="cursor-pointer text-sm font-semibold text-primary">Registrar convênio</summary>
                  <ActionForm action={addInsurance} submitLabel="Registrar" className="mt-4" resetOnSuccess>
                    <input type="hidden" name="patient_id" value={patient.id} />
                    <InsuranceFields plans={plans} required idPrefix="add" />
                  </ActionForm>
                </details>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader className="flex-row items-start gap-3">
              <CalendarDays className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <div className="grid gap-1">
                <CardTitle>Cirurgias</CardTitle>
                <CardDescription>
                  {surgeries.length ? "As que você acompanha." : "Nenhuma cirurgia que você acompanhe."}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-3">
              {surgeries.length > 0 && (
                <ul className="divide-y rounded-md border">
                  {surgeries.map((s) => (
                    <li key={s.id} className="relative grid gap-0.5 px-3 py-2.5 hover:bg-muted/50">
                      <div className="flex items-center justify-between gap-2">
                        <Link href={`/cirurgias/${s.id}`} className="tabular text-sm font-semibold after:absolute after:inset-0 hover:text-primary">
                          {s.scheduled_start ? formatDateTimeSP(s.scheduled_start) : "Sem data"}
                        </Link>
                        <StatusBadge status={s.status} />
                      </div>
                      <p className="truncate text-sm text-muted-foreground">
                        {(s.procs.find((p) => p.is_primary) ?? s.procs[0])?.description ?? "Procedimento a definir"} · {s.code}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {canCreateSurgery && (
                <Button asChild variant="outline" size="sm" className="justify-self-start">
                  <Link href={`/cirurgias/nova?paciente=${patient.id}`}><CalendarPlus aria-hidden /> Nova cirurgia</Link>
                </Button>
              )}
            </CardContent>
          </Card>

          {canWrite && (
            <Card>
              <CardHeader>
                <CardTitle>Situação</CardTitle>
                <CardDescription>
                  {patient.active
                    ? "Inativar tira o paciente da lista e de novas cirurgias. Nada é apagado."
                    : `Inativo desde ${formatDateTime(patient.inactivated_at)}.`}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {patient.active ? (
                  <ActionForm action={setPatientActive} submitLabel="Inativar paciente" variant="outline">
                    <input type="hidden" name="patient_id" value={patient.id} />
                    <input type="hidden" name="active" value="false" />
                    <Field label="Motivo" htmlFor="inactive_reason">
                      <Input id="inactive_reason" name="inactive_reason" required minLength={3} maxLength={300} placeholder="Ex.: mudou de cidade" />
                    </Field>
                  </ActionForm>
                ) : (
                  <ActionForm action={setPatientActive} submitLabel="Reativar paciente">
                    <input type="hidden" name="patient_id" value={patient.id} />
                    <input type="hidden" name="active" value="true" />
                  </ActionForm>
                )}
              </CardContent>
            </Card>
          )}

          {canWrite && (
            <Card>
              <CardHeader>
                <CardTitle>Exclusão definitiva</CardTitle>
                <CardDescription>
                  Para pedido do titular dos dados (LGPD, art. 18). Quem executa é o administrador da organização, que não vê a ficha.
                  A exclusão não pode ser desfeita.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                {pendingRequest ? (
                  <p className="text-sm">
                    Pedido enviado em {formatDateTime(pendingRequest.requested_at)}. Aguardando o administrador.
                  </p>
                ) : (
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold text-destructive">Solicitar exclusão definitiva</summary>
                    <ActionForm action={requestErasure} submitLabel="Enviar pedido" variant="destructive" className="mt-3">
                      <input type="hidden" name="patient_id" value={patient.id} />
                      <Field label="Motivo e origem do pedido" htmlFor="reason" hint="Ex.: pedido do titular por e-mail em 28/11. Não escreva o nome nem outros dados do paciente.">
                        <textarea id="reason" name="reason" required minLength={10} maxLength={500} rows={3} className={textareaClass} />
                      </Field>
                    </ActionForm>
                  </details>
                )}
                {requests
                  .filter((r) => r.status === "recusada")
                  .slice(0, 1)
                  .map((r) => (
                    <p key={r.id} className="text-xs text-muted-foreground">
                      Último pedido recusado em {formatDateTime(r.decided_at)}: {r.decision_note}
                    </p>
                  ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
