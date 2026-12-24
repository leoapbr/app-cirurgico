import Link from "next/link";
import type { Metadata } from "next";
import { BellRing, Send, SendHorizontal } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { ALERT_KIND_LABEL, QUESTION_KIND_LABEL, type ConfigQuestion } from "@/lib/followup";
import { createClient } from "@/lib/supabase/server";
import { textareaClass } from "../../pacientes/patient-fields";
import { saveQuestion, setQuestionActive, setSurveySending } from "./actions";

export const metadata: Metadata = { title: "Questionário pós-alta" };

export default async function SurveyConfigPage() {
  const ctx = await requireOrg("/configuracoes/pesquisa");
  const supabase = await createClient();
  const canEdit = ctx.activeOrg.roles.includes("medico") || ctx.activeOrg.roles.includes("admin");
  const [{ data }, { data: sending }] = await Promise.all([
    supabase
    .from("survey_questions")
    .select("id, kind, text, options, alert_options, alert_kind, required, active, position")
    .eq("organization_id", ctx.activeOrg.organization_id)
    .order("active", { ascending: false })
    .order("position")
    .order("created_at"),
    supabase.rpc("survey_sending_enabled", { p_org: ctx.activeOrg.organization_id }),
  ]);
  const enabled = sending === true;
  const questions = (data as ConfigQuestion[] | null) ?? [];

  return (
    <div className="grid gap-6">
      <Link href="/acompanhamento" className="text-sm text-muted-foreground hover:underline">← Acompanhamento</Link>
      <PageHeader
        title="Questionário pós-alta"
        description="As perguntas que a paciente recebe no dia seguinte à alta e os critérios que abrem um alerta para a equipe. Mudanças valem para as pesquisas enviadas daqui em diante."
      />
      <section
        aria-label="Envio do questionário"
        className={enabled ? "grid gap-3 rounded-lg border border-primary/40 bg-card p-4" : "grid gap-3 rounded-lg border bg-card p-4"}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {enabled ? <Send className="size-5 shrink-0 text-primary" aria-hidden /> : <SendHorizontal className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
            <div>
              <p className="font-semibold">
                Envio do questionário: <Badge variant={enabled ? "success" : "outline"}>{enabled ? "Ativado" : "Desativado"}</Badge>
              </p>
              <p className="text-sm text-muted-foreground">
                {enabled
                  ? "A pesquisa sai para a paciente no dia seguinte à alta registrada."
                  : "Nenhuma pesquisa é enviada. A alta continua sendo registrada normalmente."}
              </p>
            </div>
          </div>
          {canEdit && (
            <ActionForm action={setSurveySending} submitLabel={enabled ? "Desativar envio" : "Ativar envio"} variant={enabled ? "outline" : "default"} pendingLabel="Salvando…">
              <input type="hidden" name="enabled" value={enabled ? "0" : "1"} />
            </ActionForm>
          )}
        </div>
      </section>
      <Alert>
        A pesquisa não é triagem diagnóstica nem canal de emergência. Os critérios de alerta precisam ser definidos e validados pela equipe médica; os que vêm
        prontos são sugestão inicial (PRD módulo 09).
      </Alert>
      {!canEdit && <Alert>Só médico ou administrador altera o questionário. Você vê para consulta.</Alert>}

      <Card>
        <CardHeader>
          <CardTitle>Perguntas</CardTitle>
          <CardDescription>
            Respostas marcadas com <BellRing className="inline size-3.5 align-[-2px] text-destructive" aria-label="alerta" /> abrem um alerta: sintoma (prioridade alta,
            tarefa para o médico), pedido de contato (média, para a secretária) ou dúvida (baixa).
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <ol className="divide-y border-t">
            {questions.map((q) => (
              <li key={q.id} className="grid gap-2 px-6 py-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className={q.active ? "font-semibold" : "font-semibold text-muted-foreground line-through"}>
                      {q.text}
                      {!q.required && <span className="font-normal text-muted-foreground"> (opcional)</span>}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {QUESTION_KIND_LABEL[q.kind]}
                      {q.kind === "opcoes" && `: ${q.options.join(" · ")}`}
                    </p>
                    {q.alert_kind && (
                      <p className="flex items-center gap-1.5 text-sm text-destructive">
                        <BellRing className="size-3.5 shrink-0" aria-hidden />
                        {ALERT_KIND_LABEL[q.alert_kind]}
                        {q.kind === "texto" ? " quando preenchida" : ` quando a resposta for ${q.alert_options.join(" ou ")}`}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {!q.active && <Badge variant="outline">Desativada</Badge>}
                    {canEdit && (
                      <ActionForm action={setQuestionActive} submitLabel={q.active ? "Desativar" : "Reativar"} size="sm" variant="ghost" inline>
                        <input type="hidden" name="id" value={q.id} />
                        <input type="hidden" name="active" value={q.active ? "0" : "1"} />
                      </ActionForm>
                    )}
                  </div>
                </div>
                {canEdit && (
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold text-muted-foreground hover:text-foreground">Editar</summary>
                    <QuestionForm q={q} />
                  </details>
                )}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>Nova pergunta</CardTitle>
            <CardDescription>Curta e sem pedir dado clínico detalhado. Ex.: “Está conseguindo se alimentar?”.</CardDescription>
          </CardHeader>
          <CardContent>
            <QuestionForm nextPosition={(questions.at(-1)?.position ?? 0) + 10} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function QuestionForm({ q, nextPosition = 0 }: { q?: ConfigQuestion; nextPosition?: number }) {
  const k = q?.id ?? "nova";
  return (
    <ActionForm action={saveQuestion} submitLabel={q ? "Salvar pergunta" : "Incluir pergunta"} pendingLabel="Salvando…" className="mt-3 gap-3">
      {q && <input type="hidden" name="id" value={q.id} />}
      {q && <input type="hidden" name="kind" value={q.kind} />}
      <Field label="Pergunta" htmlFor={`q-text-${k}`}>
        <Input id={`q-text-${k}`} name="text" required minLength={5} maxLength={200} defaultValue={q?.text ?? ""} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tipo de resposta" htmlFor={`q-kind-${k}`} hint={q ? "O tipo não muda: crie outra pergunta." : undefined}>
          <Select id={`q-kind-${k}`} name={q ? undefined : "kind"} defaultValue={q?.kind ?? "opcoes"} disabled={Boolean(q)}>
            <option value="opcoes">Escolha entre opções</option>
            <option value="sim_nao">Sim ou não</option>
            <option value="texto">Texto livre</option>
          </Select>
        </Field>
        <Field label="Ordem" htmlFor={`q-pos-${k}`} hint="Menor aparece antes.">
          <Input id={`q-pos-${k}`} name="position" type="number" min={0} max={999} defaultValue={q?.position ?? nextPosition} />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium">
          <input type="checkbox" name="required" defaultChecked={q?.required ?? true} /> Resposta obrigatória
        </label>
      </div>
      <Field label="Opções (para escolha entre opções)" htmlFor={`q-opts-${k}`} hint="Uma por linha, de 2 a 8.">
        <textarea id={`q-opts-${k}`} name="options" rows={3} className={textareaClass} defaultValue={q?.options.join("\n") ?? ""} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Respostas que abrem alerta" htmlFor={`q-alert-${k}`} hint="Uma por linha, iguais às opções (ou Sim / Não). Texto livre: qualquer texto.">
          <textarea id={`q-alert-${k}`} name="alert_options" rows={2} className={textareaClass} defaultValue={q?.alert_options.join("\n") ?? ""} />
        </Field>
        <Field label="Tipo de alerta" htmlFor={`q-akind-${k}`}>
          <Select id={`q-akind-${k}`} name="alert_kind" defaultValue={q?.alert_kind ?? ""}>
            <option value="">Não gera alerta</option>
            <option value="sintoma">Sintoma (prioridade alta)</option>
            <option value="contato">Pedido de contato (média)</option>
            <option value="duvida">Dúvida (baixa)</option>
          </Select>
        </Field>
      </div>
    </ActionForm>
  );
}
