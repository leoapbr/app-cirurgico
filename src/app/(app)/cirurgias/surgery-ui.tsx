import Link from "next/link";
import type { ReactNode } from "react";
import { CalendarClock, Check, Hospital, TriangleAlert, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CHECKLIST_STATUS_BADGE, CHECKLIST_STATUS_LABEL } from "@/lib/checklist";
import { displayName, ageLabel } from "@/lib/patients";
import { ANONYMIZED_PATIENT_LABEL, STATUS_BADGE, STATUS_LABEL, durationLabel, formatDateTimeSP, type SurgeryStatus } from "@/lib/surgeries";
import { cn } from "@/lib/utils";
import type { SurgeryBundle, Warning } from "./data";

export function StatusBadge({ status }: { status: SurgeryStatus }) {
  return <Badge variant={STATUS_BADGE[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** Cabeçalho comum ao detalhe e às etapas: código, situação, paciente, quando e onde. */
export function SurgeryHeader({ b, action }: { b: SurgeryBundle; action?: ReactNode }) {
  const s = b.surgery;
  const patientName = b.patient ? displayName(b.patient) : s.anonymized_at ? ANONYMIZED_PATIENT_LABEL : "Paciente";
  return (
    <div className="grid gap-4 border-b pb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-1.5">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="tabular font-semibold tracking-wide text-primary">{s.code}</span>
            <StatusBadge status={s.status} />
            {s.status === "agendada" && (b.checklistStatus === "concluido" || b.checklistStatus === "atrasado") && (
              <Badge variant={CHECKLIST_STATUS_BADGE[b.checklistStatus]}>{CHECKLIST_STATUS_LABEL[b.checklistStatus]}</Badge>
            )}
            <Badge variant="secondary">Fictícia</Badge>
          </p>
          <h1 className="text-[1.75rem] font-bold leading-tight">{patientName}</h1>
          {b.patient && (
            <p className="text-[0.9375rem] text-muted-foreground">
              {ageLabel(b.patient.birth_date)} · Responsável: {b.doctorName}
            </p>
          )}
        </div>
        {action}
      </div>
      <dl className="grid gap-x-8 gap-y-2 text-[0.9375rem] sm:grid-cols-[auto_auto_1fr]">
        <div className="flex items-center gap-2">
          <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
          <dt className="sr-only">Data e horário</dt>
          <dd className="tabular">
            {s.scheduled_start ? (
              <>
                {formatDateTimeSP(s.scheduled_start)} <span className="text-muted-foreground">· {durationLabel(s.duration_minutes)}</span>
              </>
            ) : (
              <span className="text-muted-foreground">Data a definir</span>
            )}
          </dd>
        </div>
        <div className="flex items-center gap-2">
          <Hospital className="size-4 shrink-0 text-primary" aria-hidden />
          <dt className="sr-only">Hospital</dt>
          <dd>{b.hospital ? `${b.hospital.name}${b.hospital.unit ? ` · ${b.hospital.unit}` : ""}` : <span className="text-muted-foreground">Hospital a definir</span>}</dd>
        </div>
        <div className="flex items-center gap-2">
          <UserRound className="size-4 shrink-0 text-primary" aria-hidden />
          <dt className="sr-only">Convênio</dt>
          <dd className="text-muted-foreground">
            {b.insurance?.plan ? `${b.insurance.plan.payer?.name ?? ""} · ${b.insurance.plan.name}` : "Particular / sem convênio"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export const STEPS = [
  { key: "dados", label: "Paciente e convênio" },
  { key: "procedimentos", label: "Procedimentos" },
  { key: "local", label: "Hospital e horário" },
  { key: "equipe", label: "Equipe" },
  { key: "revisao", label: "Revisão" },
] as const;
export type StepKey = (typeof STEPS)[number]["key"];

/** Trilho das etapas do rascunho. Cada etapa já salva; dá para ir e voltar. */
export function WizardSteps({ b, current, teamDone = false }: { b: SurgeryBundle; current: StepKey; teamDone?: boolean }) {
  const done: Record<StepKey, boolean> = {
    equipe: teamDone,
    dados: true,
    procedimentos: b.procedures.length > 0,
    local: Boolean(b.surgery.hospital_id && b.surgery.scheduled_start),
    revisao: b.surgery.status !== "rascunho",
  };
  return (
    <nav aria-label="Etapas da cirurgia">
      <ol className="grid gap-2 sm:grid-cols-5">
        {STEPS.map((step, i) => {
          const isCurrent = step.key === current;
          return (
            <li key={step.key}>
              <Link
                href={`/cirurgias/${b.surgery.id}/${step.key}`}
                aria-current={isCurrent ? "step" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-md border bg-card px-3 py-2.5 text-sm hover:border-primary",
                  isCurrent && "border-primary bg-success-soft font-semibold",
                )}
              >
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-full border text-xs font-bold tabular",
                    done[step.key] && !isCurrent ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground",
                    isCurrent && "border-primary text-primary",
                  )}
                >
                  {done[step.key] && !isCurrent ? <Check className="size-3.5" aria-hidden /> : i + 1}
                </span>
                <span className="min-w-0">{step.label}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Topo das páginas de etapa: volta para a cirurgia e mostra o trilho se for rascunho. */
export function StepShell({ b, current, children, teamDone }: { b: SurgeryBundle; current: StepKey; children: ReactNode; teamDone?: boolean }) {
  return (
    <div className="grid gap-6">
      <Link href={`/cirurgias/${b.surgery.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {b.surgery.code}
      </Link>
      <SurgeryHeader b={b} />
      {b.surgery.status === "rascunho" && <WizardSteps b={b} current={current} teamDone={teamDone} />}
      {children}
    </div>
  );
}

const WARNING_TEXT: Record<Warning["kind"], (w: Warning) => string> = {
  mesmo_dia_paciente: (w) => `A paciente já tem a cirurgia ${w.surgery_code} neste mesmo dia${w.starts_at ? `, às ${formatDateTimeSP(w.starts_at).slice(-5)}` : ""}. Confira se não é duplicidade.`,
  paciente_outro_medico: () => "A paciente já tem outra cirurgia neste dia com outro médico da organização. Confira se não é duplicidade.",
  horario_medico: (w) => `O médico responsável já tem a cirurgia ${w.surgery_code} agendada em horário que se sobrepõe (${w.starts_at ? formatDateTimeSP(w.starts_at) : ""}).`,
};

/** Alertas não bloqueiam: o PRD pede só aviso (P5). */
export function Warnings({ warnings }: { warnings: Warning[] }) {
  if (!warnings.length) return null;
  return (
    <div role="status" className="grid gap-2 rounded-md border border-warning-foreground/25 bg-warning px-4 py-3 text-sm text-warning-foreground">
      <p className="flex items-center gap-2 font-semibold">
        <TriangleAlert className="size-4" aria-hidden /> Atenção
      </p>
      <ul className="grid list-disc gap-1 pl-5">
        {warnings.map((w, i) => (
          <li key={i}>{WARNING_TEXT[w.kind](w)}</li>
        ))}
      </ul>
      <p className="text-xs">Isto é só um aviso. Salvar e agendar continuam liberados.</p>
    </div>
  );
}
