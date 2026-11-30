import type { Metadata } from "next";
import { after } from "next/server";
import { CalendarClock, Hospital, Mail } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireContext } from "@/lib/auth/dal";
import { syncCalendar } from "@/lib/google/sync";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { STATUS_LABEL, durationLabel, formatDateTimeSP, hasStarted, type SurgeryStatus } from "@/lib/surgeries";
import { TEAM_ROLE_LABEL, type TeamRole } from "@/lib/team";
import { respondMyInvite } from "./actions";

export const metadata: Metadata = { title: "Minhas participações" };

type Assignment = {
  member_id: string;
  surgery_id: string;
  organization_name: string;
  surgery_code: string;
  surgery_status: SurgeryStatus;
  scheduled_start: string;
  duration_minutes: number;
  hospital: string | null;
  procedure: string | null;
  role: TeamRole;
  invite_status: "pendente" | "aceito" | "recusado" | "cancelado" | "expirado" | "encerrada";
  expires_at: string | null;
  reconfirm: boolean;
  doctor_name: string | null;
  doctor_email: string | null;
  patient_label: string | null;
  patient_detail: string | null;
};

const INVITE_BADGE: Record<Assignment["invite_status"], { label: string; variant: "success" | "warning" | "destructive" | "outline" }> = {
  pendente: { label: "Aguardando sua resposta", variant: "warning" },
  aceito: { label: "Você confirmou", variant: "success" },
  recusado: { label: "Você recusou", variant: "destructive" },
  cancelado: { label: "Convite cancelado", variant: "outline" },
  expirado: { label: "Convite expirado", variant: "outline" },
  encerrada: { label: "Encerrada", variant: "outline" },
};

/**
 * Tela 15: cirurgias em que a pessoa participa, de todas as organizações.
 * Visão reduzida (S2/P3): o banco decide o que da paciente cada função vê.
 */
export default async function MinhasParticipacoesPage() {
  const ctx = await requireContext("/minhas-participacoes");
  const supabase = await createClient();
  const base = await siteUrl();
  after(() => syncCalendar(supabase, ctx.userId, base).catch(() => undefined));
  const { data, error } = await supabase.rpc("my_surgery_assignments");
  const rows = (data as Assignment[] | null) ?? [];
  // Fica em "Próximas" até 6 horas depois do início.
  const upcoming = rows.filter((r) => !hasStarted(new Date(new Date(r.scheduled_start).getTime() + 6 * 3600_000).toISOString()) && r.surgery_status === "agendada");
  const past = rows.filter((r) => !upcoming.includes(r)).reverse();

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Minhas participações"
        description="Cirurgias para as quais você foi convidado, em qualquer organização. Você vê só o que a sua função precisa."
      />
      {error && <p className="text-sm text-destructive">Não foi possível carregar agora. Tente de novo.</p>}
      {!error && rows.length === 0 && (
        <Card>
          <CardContent className="py-8 text-sm text-muted-foreground">
            Nenhuma participação ainda. Os convites aparecem aqui quando o seu cadastro de profissional está vinculado a esta conta
            (Minha conta → Perfil profissional).
          </CardContent>
        </Card>
      )}
      {upcoming.length > 0 && (
        <section className="grid gap-3">
          <h2 className="text-lg font-bold">Próximas</h2>
          {upcoming.map((r) => (
            <AssignmentCard key={r.member_id} r={r} />
          ))}
        </section>
      )}
      {past.length > 0 && (
        <details className="grid gap-3">
          <summary className="cursor-pointer text-sm font-semibold text-muted-foreground">Anteriores, canceladas e recusadas ({past.length})</summary>
          <div className="mt-3 grid gap-3">
            {past.map((r) => (
              <AssignmentCard key={r.member_id} r={r} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function AssignmentCard({ r }: { r: Assignment }) {
  const badge = INVITE_BADGE[r.invite_status];
  const future = !hasStarted(r.scheduled_start);
  return (
    <Card>
      <CardContent className="grid gap-3 py-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {r.organization_name} · {TEAM_ROLE_LABEL[r.role]}
            </p>
            <p className="font-semibold">{r.procedure ?? "Procedimento a definir"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {r.surgery_status !== "agendada" && <Badge variant="outline">{STATUS_LABEL[r.surgery_status]}</Badge>}
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </div>
        </div>
        <dl className="grid gap-x-6 gap-y-1.5 text-[0.9375rem] sm:grid-cols-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
            <dt className="sr-only">Quando</dt>
            <dd className="tabular">{formatDateTimeSP(r.scheduled_start)} · {durationLabel(r.duration_minutes)}</dd>
          </div>
          <div className="flex items-center gap-2">
            <Hospital className="size-4 shrink-0 text-primary" aria-hidden />
            <dt className="sr-only">Onde</dt>
            <dd>{r.hospital ?? "A definir"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Paciente</dt>
            <dd>{r.patient_label ?? "—"} <span className="text-sm text-muted-foreground">· {r.patient_detail}</span></dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Responsável ({r.surgery_code})</dt>
            <dd className="flex flex-wrap items-center gap-x-2">
              {r.doctor_name ?? "Médico responsável"}
              {r.doctor_email && (
                <a href={`mailto:${r.doctor_email}`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  <Mail className="size-3.5" aria-hidden /> {r.doctor_email}
                </a>
              )}
            </dd>
          </div>
        </dl>
        {r.reconfirm && r.invite_status === "pendente" && (
          <p className="text-sm text-warning-foreground">A cirurgia mudou de data ou hospital. Confirme de novo.</p>
        )}
        {r.invite_status === "pendente" && (
          <div className="flex flex-wrap items-start gap-3 border-t pt-3">
            <ActionForm action={respondMyInvite} submitLabel="Aceitar" size="sm">
              <input type="hidden" name="member_id" value={r.member_id} />
              <input type="hidden" name="answer" value="aceitar" />
            </ActionForm>
            <details className="text-sm">
              <summary className="cursor-pointer py-1.5 font-semibold text-destructive">Recusar</summary>
              <ActionForm action={respondMyInvite} submitLabel="Confirmar recusa" variant="outline" size="sm" className="mt-2">
                <input type="hidden" name="member_id" value={r.member_id} />
                <input type="hidden" name="answer" value="recusar" />
                <Field label="Motivo (opcional)" htmlFor={`n-${r.member_id}`}>
                  <Input id={`n-${r.member_id}`} name="note" maxLength={300} />
                </Field>
              </ActionForm>
            </details>
          </div>
        )}
        {r.invite_status === "aceito" && future && (
          <details className="border-t pt-3 text-sm">
            <summary className="cursor-pointer font-semibold text-destructive">Preciso desistir</summary>
            <ActionForm action={respondMyInvite} submitLabel="Desistir da participação" variant="outline" size="sm" className="mt-2">
              <input type="hidden" name="member_id" value={r.member_id} />
              <input type="hidden" name="answer" value="recusar" />
              <Field label="Motivo" htmlFor={`w-${r.member_id}`}>
                <Input id={`w-${r.member_id}`} name="note" required minLength={3} maxLength={300} />
              </Field>
            </ActionForm>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
