import Link from "next/link";
import type { Metadata } from "next";
import { CalendarClock, Hospital, Stethoscope } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PublicShell } from "@/components/team-board";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/server";
import { durationLabel, formatDateTimeSP, hasStarted } from "@/lib/surgeries";
import { TEAM_ROLE_LABEL, type TeamRole } from "@/lib/team";
import { respondTeamInvite } from "./actions";

export const metadata: Metadata = { title: "Convite para cirurgia", referrer: "no-referrer" };

type Preview = {
  organization_name: string;
  doctor_name: string;
  professional_name: string;
  role: TeamRole;
  scheduled_start: string;
  duration_minutes: number;
  hospital: string | null;
  email_hint: string;
  expires_at: string;
  status: "pendente" | "aceito" | "recusado" | "cancelado" | "expirado" | "encerrada";
  reconfirm: boolean;
};

const STATUS_TEXT: Record<Exclude<Preview["status"], "pendente">, string> = {
  aceito: "Você confirmou participação nesta cirurgia.",
  recusado: "Você recusou este convite.",
  cancelado: "Este convite foi cancelado por quem enviou.",
  expirado: "Este convite expirou. Peça um novo a quem convidou.",
  encerrada: "Esta cirurgia já foi encerrada ou cancelada.",
};

/** Tela 4: aceitar ou recusar participação, sem conta, com dados mínimos (S4). */
export default async function EquipeConvitePage({ params }: PageProps<"/equipe/[token]">) {
  const { token } = await params;
  const supabase = await createClient();
  const [{ data }, { data: claims }] = await Promise.all([
    supabase.rpc("get_team_invite", { p_token: token }),
    supabase.auth.getClaims(),
  ]);
  const inv = (data as Preview[] | null)?.[0];
  const loggedIn = Boolean(claims?.claims?.sub);
  const canWithdraw = inv?.status === "aceito" && !hasStarted(inv.scheduled_start);

  return (
    <PublicShell>
      <div>
        <Card>
          <CardHeader>
            <CardTitle>{inv?.reconfirm && inv.status === "pendente" ? "Cirurgia reagendada: confirme de novo" : "Convite para cirurgia"}</CardTitle>
            {inv && (
              <CardDescription>
                <strong>{inv.doctor_name}</strong> ({inv.organization_name}) convida <strong>{inv.professional_name}</strong> para
                participar como <strong>{TEAM_ROLE_LABEL[inv.role].toLowerCase()}</strong>.
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="grid gap-5">
            {!inv && <Alert variant="destructive">Convite não encontrado. Confira o link recebido por e-mail; se ele foi reenviado, use o mais recente.</Alert>}
            {inv && (
              <dl className="grid gap-2 rounded-md border bg-muted/40 px-4 py-3 text-[0.9375rem]">
                <div className="flex items-center gap-2">
                  <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
                  <dt className="sr-only">Quando</dt>
                  <dd className="tabular">{formatDateTimeSP(inv.scheduled_start)} · {durationLabel(inv.duration_minutes)}</dd>
                </div>
                <div className="flex items-center gap-2">
                  <Hospital className="size-4 shrink-0 text-primary" aria-hidden />
                  <dt className="sr-only">Onde</dt>
                  <dd>{inv.hospital ?? "Hospital a definir"}</dd>
                </div>
                <div className="flex items-center gap-2">
                  <Stethoscope className="size-4 shrink-0 text-primary" aria-hidden />
                  <dt className="sr-only">Função</dt>
                  <dd>{TEAM_ROLE_LABEL[inv.role]}</dd>
                </div>
              </dl>
            )}
            {inv && inv.status !== "pendente" && <Alert variant={inv.status === "aceito" ? "success" : "default"}>{STATUS_TEXT[inv.status]}</Alert>}
            {inv?.status === "pendente" && (
              <>
                <p className="text-sm text-muted-foreground">
                  Enviado para {inv.email_hint}. Responda até {formatDateTimeSP(inv.expires_at)}. Não precisa de conta.
                </p>
                <ActionForm action={respondTeamInvite} submitLabel="Aceitar participação" pendingLabel="Enviando…">
                  <input type="hidden" name="token" value={token} />
                  <input type="hidden" name="answer" value="aceitar" />
                </ActionForm>
                <details className="border-t pt-4 text-sm">
                  <summary className="cursor-pointer font-semibold text-destructive">Não posso participar</summary>
                  <ActionForm action={respondTeamInvite} submitLabel="Recusar convite" variant="outline" className="mt-3">
                    <input type="hidden" name="token" value={token} />
                    <input type="hidden" name="answer" value="recusar" />
                    <Field label="Motivo (opcional)" htmlFor="note" hint="Quem convidou vê este texto.">
                      <Input id="note" name="note" maxLength={300} />
                    </Field>
                  </ActionForm>
                </details>
              </>
            )}
            {canWithdraw && (
              <details className="border-t pt-4 text-sm">
                <summary className="cursor-pointer font-semibold text-destructive">Preciso desistir</summary>
                <ActionForm action={respondTeamInvite} submitLabel="Desistir da participação" variant="outline" className="mt-3">
                  <input type="hidden" name="token" value={token} />
                  <input type="hidden" name="answer" value="recusar" />
                  <Field label="Motivo" htmlFor="note-w" hint="Obrigatório: a equipe precisa saber para substituir.">
                    <Input id="note-w" name="note" required minLength={3} maxLength={300} />
                  </Field>
                </ActionForm>
              </details>
            )}
            {inv && (
              <div className="border-t pt-4 text-sm text-muted-foreground">
                <p className="mb-2">Para ver os detalhes que sua função permite e acompanhar todas as suas cirurgias, entre no app.</p>
                <Button asChild variant="outline" size="sm">
                  <Link href={loggedIn ? "/minhas-participacoes" : `/entrar?next=${encodeURIComponent("/minhas-participacoes")}`}>
                    {loggedIn ? "Minhas participações" : "Entrar"}
                  </Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PublicShell>
  );
}
