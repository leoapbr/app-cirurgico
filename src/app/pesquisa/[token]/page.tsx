import type { Metadata } from "next";
import { Siren } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { BrandMark } from "@/components/brand";
import { DemoBanner } from "@/components/demo-banner";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { SurveyQuestion } from "@/lib/followup";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeSP } from "@/lib/surgeries";
import { textareaClass } from "../../(app)/pacientes/patient-fields";
import { answerSurvey } from "./actions";

export const metadata: Metadata = { title: "Pesquisa pós-alta", referrer: "no-referrer", robots: { index: false } };

type Survey = {
  organization_name: string;
  doctor_name: string;
  status: "agendada" | "enviada" | "respondida" | "expirada" | "sem_contato" | "bloqueada" | "cancelada";
  expires_at: string | null;
  questions: SurveyQuestion[] | null;
};

const CLOSED: Partial<Record<Survey["status"], string>> = {
  respondida: "Esta pesquisa já foi respondida. Obrigado! A equipe recebeu suas respostas.",
  expirada: "O prazo desta pesquisa terminou. Se precisar falar com a equipe, use os contatos do consultório.",
};

/** Pesquisa pós-alta, pela paciente, sem conta. Nada da cirurgia nem da paciente aparece aqui. */
export default async function PesquisaPage({ params }: PageProps<"/pesquisa/[token]">) {
  const { token } = await params;
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_patient_survey", { p_token: token });
  const sv = (data as Survey[] | null)?.[0];
  const open = sv?.status === "enviada";

  return (
    <div className="min-h-dvh bg-background">
      <div className="flex items-center gap-2.5 bg-rail px-4 py-3 font-bold text-white">
        <BrandMark /> App Cirúrgico
      </div>
      <DemoBanner />
      <main className="mx-auto grid w-full max-w-xl gap-5 px-4 py-8">
        <Alert variant="destructive" className="flex items-start gap-2">
          <Siren className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>
            <strong>Em caso de emergência</strong> (sangramento, febre alta, falta de ar, dor muito forte), procure um pronto-socorro ou ligue 192 (SAMU)
            agora. Esta pesquisa não é atendimento e a resposta da equipe pode demorar.
          </span>
        </Alert>
        <Card>
          <CardHeader>
            <CardTitle>Como você está depois da alta?</CardTitle>
            {sv && (
              <CardDescription>
                Pesquisa da equipe de {sv.doctor_name} ({sv.organization_name}). Leva um minuto.
                {open && sv.expires_at && ` Responda até ${formatDateTimeSP(sv.expires_at)}.`}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="grid gap-5">
            {!sv && <Alert variant="destructive">Pesquisa não encontrada. Confira o link recebido.</Alert>}
            {sv && !open && <Alert variant={sv.status === "respondida" ? "success" : "default"}>{CLOSED[sv.status] ?? "Esta pesquisa não está disponível."}</Alert>}
            {open && sv.questions && (
              <ActionForm action={answerSurvey} submitLabel="Enviar respostas" pendingLabel="Enviando…" className="gap-6">
                <input type="hidden" name="token" value={token} />
                {sv.questions.map((q, i) => (
                  <QuestionField key={q.id} q={q} n={i + 1} />
                ))}
              </ActionForm>
            )}
          </CardContent>
        </Card>
        <p className="text-center text-xs text-muted-foreground">Suas respostas vão só para a equipe que cuidou da sua cirurgia.</p>
      </main>
    </div>
  );
}

function QuestionField({ q, n }: { q: SurveyQuestion; n: number }) {
  const name = `q_${q.id}`;
  const label = (
    <>
      {n}. {q.text}
      {!q.required && <span className="font-normal text-muted-foreground"> (opcional)</span>}
    </>
  );
  if (q.kind === "texto") {
    return (
      <div className="grid gap-2">
        <label htmlFor={name} className="font-semibold">{label}</label>
        <textarea id={name} name={name} maxLength={1000} rows={3} required={q.required} className={textareaClass} />
      </div>
    );
  }
  const options = q.kind === "sim_nao" ? ["Sim", "Não"] : q.options;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 font-semibold">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o} className="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2.5 text-[0.9375rem] has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name={name} value={o} required={q.required} className="size-4 accent-[var(--primary)]" />
            {o}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
