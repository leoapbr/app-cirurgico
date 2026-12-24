import Link from "next/link";
import { BellRing, CircleCheck, ClipboardList, HeartPulse, Hospital } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import {
  ALERT_KIND_LABEL,
  ALERT_STATUS_LABEL,
  PRIORITY_BADGE,
  PRIORITY_LABEL,
  SURVEY_STATUS_BADGE,
  SURVEY_STATUS_LABEL,
  TASK_STATUS_LABEL,
  answerText,
  isAlertAnswer,
  type FollowupTask,
} from "@/lib/followup";
import { formatDate } from "@/lib/patients";
import { formatDateTimeSP, toInputParts, todaySP } from "@/lib/surgeries";
import { cn } from "@/lib/utils";
import type { FollowupBundle, SurgeryBundle } from "./data";
import { createTask, markAlertSeen, recordDischarge, resolveAlert, sendSurveyNow, setSurveyOptOut, setTaskStatus } from "./followup-actions";
import { SurveyLinkForm } from "./survey-link-form";

/** Aba Pós-alta: alta, pesquisa, alerta e tarefas da cirurgia realizada. */
export function FollowupPanel({ b, data }: { b: SurgeryBundle; data: FollowupBundle }) {
  const s = b.surgery;
  if (s.status !== "realizada") {
    return (
      <Alert>
        O acompanhamento pós-alta começa quando a cirurgia é marcada como realizada. Depois disso, registre a data da alta: a pesquisa à paciente sai no dia seguinte.
      </Alert>
    );
  }
  const today = todaySP();
  const canResend = data.sendingEnabled && data.survey && !["enviada", "respondida"].includes(data.survey.status);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Hospital className="size-5 text-primary" aria-hidden /> Alta hospitalar</CardTitle>
          <CardDescription>
            A pesquisa pós-alta sai no dia seguinte à data efetiva da alta, às 9h, e não no dia seguinte à cirurgia. Sem a alta registrada, nada é enviado.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {data.discharge ? (
            <p className="text-[0.9375rem]">
              Alta em <strong className="tabular">{formatDateTimeSP(data.discharge.discharged_at)}</strong>
              {data.discharge.recorded_by && <span className="text-muted-foreground"> · registrada por {data.names.get(data.discharge.recorded_by) ?? "alguém"}</span>}
              {data.discharge.note && <span className="block text-sm text-muted-foreground">{data.discharge.note}</span>}
            </p>
          ) : (
            <Alert variant="destructive">Sem data de alta. A pesquisa fica parada até a alta ser registrada.</Alert>
          )}
          {b.canWrite && <DischargeForm surgeryId={s.id} current={data.discharge?.discharged_at ?? null} note={data.discharge?.note ?? null} performedAt={s.performed_at} />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><HeartPulse className="size-5 text-primary" aria-hidden /> Pesquisa pós-alta</CardTitle>
          <CardDescription>
            Seis perguntas curtas, respondidas pela paciente num link seguro, sem conta. Não é triagem nem canal de emergência: a tela orienta procurar urgência se precisar.{" "}
            <Link href="/configuracoes/pesquisa" className="font-semibold text-primary hover:underline">Ver o questionário</Link>
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {!s.patient_id && <Alert>Paciente excluída a pedido dela: não há pesquisa.</Alert>}
          {!data.sendingEnabled && (
            <Alert>
              O envio do questionário está desativado nesta organização: nenhuma pesquisa nova sai.{" "}
              <Link href="/configuracoes/pesquisa" className="font-semibold underline">Ativar o envio</Link>
            </Alert>
          )}
          {data.sendingEnabled && s.patient_id && !data.survey && <p className="text-sm text-muted-foreground">A pesquisa é agendada quando a alta for registrada.</p>}
          {data.survey && (
            <div className="grid gap-1">
              <p className="flex flex-wrap items-center gap-2">
                <Badge variant={SURVEY_STATUS_BADGE[data.survey.status]}>{SURVEY_STATUS_LABEL[data.survey.status]}</Badge>
                <span className="text-sm text-muted-foreground">
                  {data.survey.status === "agendada" && `Sai em ${formatDateTimeSP(data.survey.scheduled_for)}`}
                  {data.survey.sent_at && `Enviada em ${formatDateTimeSP(data.survey.sent_at)} por ${data.survey.channel === "whatsapp" ? "WhatsApp" : "e-mail"}`}
                  {data.survey.status === "enviada" && data.survey.expires_at && ` · vale até ${formatDateTimeSP(data.survey.expires_at)}`}
                  {data.survey.answered_at && ` · respondida em ${formatDateTimeSP(data.survey.answered_at)}`}
                </span>
              </p>
              {data.survey.status_note && <p className="text-sm text-muted-foreground">{data.survey.status_note}</p>}
            </div>
          )}
          {s.patient_id && !data.channel && !data.optOut && data.survey?.status !== "respondida" && (
            <Alert variant="destructive">
              A paciente não tem e-mail nem telefone no cadastro. <Link href={`/pacientes/${s.patient_id}`} className="font-semibold underline">Completar o cadastro</Link> e depois enviar.
            </Alert>
          )}
          {data.channel === "whatsapp" && data.survey?.status !== "respondida" && (
            <p className="text-sm text-muted-foreground">Só há telefone no cadastro: a pesquisa sai por WhatsApp, que ainda não tem modelo aprovado. Mande o link à mão.</p>
          )}
          {b.canWrite && s.patient_id && (
            <div className="flex flex-wrap items-start gap-2">
              {canResend && (
                <ActionForm action={sendSurveyNow} submitLabel={data.survey?.status === "agendada" ? "Enviar agora" : "Enviar de novo"} size="sm" pendingLabel="Enviando…">
                  <input type="hidden" name="surgery_id" value={s.id} />
                </ActionForm>
              )}
              {data.survey?.status === "enviada" && <SurveyLinkForm surgeryId={s.id} />}
            </div>
          )}
          {data.survey?.status === "respondida" && data.survey.questions && (
            <dl className="grid gap-3 rounded-md border px-4 py-3">
              {data.survey.questions.map((q) => {
                const flag = isAlertAnswer(q, data.survey!.answers);
                return (
                  <div key={q.id} className="grid gap-0.5">
                    <dt className="text-sm text-muted-foreground">{q.text}</dt>
                    <dd className={cn("text-[0.9375rem]", flag && "font-semibold text-destructive")}>
                      {answerText(q, data.survey!.answers)}
                      {flag && <BellRing className="ml-1.5 inline size-4 align-[-3px]" aria-label="gerou alerta" />}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          {b.canWrite && s.patient_id && (
            <ActionForm action={setSurveyOptOut} submitLabel={data.optOut ? "Voltar a enviar a pesquisa" : "Paciente não quer receber a pesquisa"} size="sm" variant="ghost" inline>
              <input type="hidden" name="patient_id" value={s.patient_id} />
              <input type="hidden" name="surgery_id" value={s.id} />
              <input type="hidden" name="opt_out" value={data.optOut ? "0" : "1"} />
            </ActionForm>
          )}
          {data.optOut && <p className="text-sm text-muted-foreground">A paciente pediu para não receber a pesquisa.</p>}
        </CardContent>
      </Card>

      {data.alert && <AlertCard b={b} data={data} />}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ClipboardList className="size-5 text-primary" aria-hidden /> Tarefas</CardTitle>
          <CardDescription>Providências do acompanhamento, com responsável, prioridade e prazo. Alertas da pesquisa já abrem uma tarefa.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.tasks.length === 0 && <p className="border-t px-6 py-4 text-sm text-muted-foreground">Nenhuma tarefa.</p>}
          <ul className="divide-y border-t">
            {data.tasks.map((t) => (
              <TaskRow key={t.id} t={t} surgeryId={s.id} canEdit={b.canWrite} today={today} names={data.names} />
            ))}
          </ul>
          {b.canWrite && (
            <details className="border-t px-6 py-4">
              <summary className="cursor-pointer text-sm font-semibold text-primary">Nova tarefa</summary>
              <ActionForm action={createTask} submitLabel="Criar tarefa" pendingLabel="Salvando…" className="mt-3 gap-3">
                <input type="hidden" name="surgery_id" value={s.id} />
                <Field label="Tarefa" htmlFor="task-title">
                  <Input id="task-title" name="title" required minLength={3} maxLength={160} placeholder="Ex.: Ligar para confirmar o retorno" />
                </Field>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Responsável" htmlFor="task-who">
                    <Select id="task-who" name="responsible_user_id" defaultValue="">
                      <option value="">Sem responsável</option>
                      {data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Prioridade" htmlFor="task-priority">
                    <Select id="task-priority" name="priority" defaultValue="media">
                      <option value="alta">Alta</option>
                      <option value="media">Média</option>
                      <option value="baixa">Baixa</option>
                    </Select>
                  </Field>
                  <Field label="Prazo" htmlFor="task-due">
                    <Input id="task-due" name="due_on" type="date" defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function DischargeForm({ surgeryId, current, note, performedAt }: { surgeryId: string; current: string | null; note: string | null; performedAt: string | null }) {
  const parts = toInputParts(current ?? performedAt);
  return (
    <details open={!current}>
      <summary className="cursor-pointer text-sm font-semibold text-primary">{current ? "Corrigir a alta" : "Registrar a alta"}</summary>
      <ActionForm action={recordDischarge} submitLabel={current ? "Salvar correção" : "Registrar alta"} pendingLabel="Salvando…" className="mt-3 gap-3">
        <input type="hidden" name="surgery_id" value={surgeryId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Data da alta" htmlFor="dc-date">
            <Input id="dc-date" name="date" type="date" required defaultValue={current ? parts.date : ""} max={todaySP()} />
          </Field>
          <Field label="Horário" htmlFor="dc-time">
            <Input id="dc-time" name="time" type="time" required defaultValue={current ? parts.time : "12:00"} />
          </Field>
        </div>
        <Field label="Nota (opcional)" htmlFor="dc-note" hint="Sem dados clínicos: é uma nota administrativa.">
          <Input id="dc-note" name="note" maxLength={300} defaultValue={note ?? ""} />
        </Field>
      </ActionForm>
    </details>
  );
}

function AlertCard({ b, data }: { b: SurgeryBundle; data: FollowupBundle }) {
  const a = data.alert!;
  const hidden = (
    <>
      <input type="hidden" name="alert_id" value={a.id} />
      <input type="hidden" name="surgery_id" value={b.surgery.id} />
    </>
  );
  return (
    <Card className={cn(a.status !== "resolvido" && "border-destructive/50")}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <BellRing className="size-5 text-destructive" aria-hidden /> Alerta da pesquisa
          <Badge variant={PRIORITY_BADGE[a.priority]}>Prioridade {PRIORITY_LABEL[a.priority].toLowerCase()}</Badge>
          <Badge variant={a.status === "resolvido" ? "success" : "outline"}>{ALERT_STATUS_LABEL[a.status]}</Badge>
        </CardTitle>
        <CardDescription>{ALERT_KIND_LABEL[a.kind]} · recebido em {formatDateTimeSP(a.created_at)}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <ul className="list-disc pl-5 text-[0.9375rem]">
          {a.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
        <p className="text-sm text-muted-foreground">
          {a.seen_at ? `Visto por ${data.names.get(a.seen_by ?? "") ?? "alguém"} em ${formatDateTimeSP(a.seen_at)}` : "Ninguém viu ainda."}
          {a.resolved_at && ` · resolvido por ${data.names.get(a.resolved_by ?? "") ?? "alguém"} em ${formatDateTimeSP(a.resolved_at)}`}
        </p>
        {a.resolution_note && <p className="flex items-start gap-2 text-sm"><CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> {a.resolution_note}</p>}
        {a.status === "aberto" && (
          <ActionForm action={markAlertSeen} submitLabel="Marcar como visto" size="sm" variant="outline" inline>
            {hidden}
          </ActionForm>
        )}
        {b.canWrite && a.status !== "resolvido" && (
          <ActionForm action={resolveAlert} submitLabel="Resolver alerta" pendingLabel="Salvando…" size="sm" className="gap-2">
            {hidden}
            <Field label="O que foi feito" htmlFor="alert-note" hint="Fica no histórico da cirurgia.">
              <Input id="alert-note" name="note" required minLength={3} maxLength={500} placeholder="Ex.: Liguei, orientei e marquei retorno" />
            </Field>
          </ActionForm>
        )}
      </CardContent>
    </Card>
  );
}

function TaskRow({ t, surgeryId, canEdit, today, names }: { t: FollowupTask; surgeryId: string; canEdit: boolean; today: string; names: Map<string, string> }) {
  const overdue = t.status === "aberta" && t.due_on !== null && t.due_on < today;
  const hidden = (
    <>
      <input type="hidden" name="task_id" value={t.id} />
      <input type="hidden" name="surgery_id" value={surgeryId} />
    </>
  );
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 px-6 py-3">
      <div className="grid min-w-0 gap-0.5">
        <p className={cn("font-semibold", t.status !== "aberta" && "text-muted-foreground line-through")}>
          {t.title} <Badge variant={PRIORITY_BADGE[t.priority]} className="ml-1 align-middle">{PRIORITY_LABEL[t.priority]}</Badge>
        </p>
        <p className="text-sm text-muted-foreground">
          {t.responsible_user_id ? names.get(t.responsible_user_id) ?? "Responsável" : "Sem responsável"}
          {t.due_on && <span className={cn(overdue && "font-semibold text-destructive")}> · prazo {formatDate(t.due_on)}{overdue && " (vencido)"}</span>}
          {t.status !== "aberta" && t.done_at && ` · ${TASK_STATUS_LABEL[t.status].toLowerCase()} por ${names.get(t.done_by ?? "") ?? "alguém"} em ${formatDateTimeSP(t.done_at)}`}
        </p>
        {t.note && <p className="text-sm">{t.note}</p>}
      </div>
      {canEdit && (
        <div className="flex flex-wrap gap-1">
          {t.status === "aberta" ? (
            <>
              <ActionForm action={setTaskStatus} submitLabel="Concluir" pendingLabel="…" size="sm" inline>
                {hidden}
                <input type="hidden" name="status" value="concluida" />
              </ActionForm>
              <ActionForm action={setTaskStatus} submitLabel="Cancelar" pendingLabel="…" size="sm" variant="ghost" inline>
                {hidden}
                <input type="hidden" name="status" value="cancelada" />
              </ActionForm>
            </>
          ) : (
            <ActionForm action={setTaskStatus} submitLabel="Reabrir" pendingLabel="…" size="sm" variant="ghost" inline>
              {hidden}
              <input type="hidden" name="status" value="aberta" />
            </ActionForm>
          )}
        </div>
      )}
    </li>
  );
}
