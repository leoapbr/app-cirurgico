import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { canManageProfessionals } from "@/lib/auth/permissions";
import { TEAM_ROLE_LABEL, councilLabel, type Professional, type Specialty } from "@/lib/professionals";
import { createClient } from "@/lib/supabase/server";
import { STATUS_LABEL, formatDateTimeSP, type SurgeryStatus } from "@/lib/surgeries";
import { formatDateTime } from "@/lib/utils";
import {
  extendProfessionalInvitation,
  revokeProfessionalInvitation,
  setProfessionalActive,
  updateProfessional,
} from "../actions";
import { ProfessionalInviteForm } from "./invite-form";
import { Initials } from "../directory-table";
import { ProfessionalFields } from "../professional-fields";

export const metadata: Metadata = { title: "Profissional" };

type Invitation = {
  id: string;
  email: string;
  expires_at: string;
  accepted_at: string | null;
  declined_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

function inviteStatus(i: Invitation) {
  if (i.accepted_at) return <Badge>Aceito</Badge>;
  if (i.declined_at) return <Badge variant="destructive">Recusado</Badge>;
  if (i.revoked_at) return <Badge variant="outline">Cancelado</Badge>;
  if (new Date(i.expires_at) <= new Date()) return <Badge variant="warning">Expirado</Badge>;
  return <Badge variant="secondary">Pendente</Badge>;
}

export default async function ProfissionalPage({ params, searchParams }: PageProps<"/profissionais/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requireOrg(`/profissionais/${id}`);
  const supabase = await createClient();

  // O RLS só devolve cadastros da organização da pessoa; o filtro extra mantém a tela na organização ativa.
  const { data } = await supabase
    .from("professionals")
    .select("*")
    .eq("id", id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .maybeSingle();
  const prof = data as Professional | null;
  if (!prof) notFound();

  const canManage = await canManageProfessionals(ctx, supabase);

  // Cirurgias em que o profissional está na equipe. O RLS só devolve as que a pessoa logada pode ver.
  const { data: teamRows } = await supabase
    .from("surgery_team")
    .select("id, role, surgeries!inner(id, code, status, scheduled_start)")
    .eq("professional_id", prof.id)
    .eq("organization_id", ctx.activeOrg.organization_id)
    .is("closed_at", null)
    .limit(50);
  type TeamRow = {
    id: string;
    role: keyof typeof TEAM_ROLE_LABEL;
    surgeries: { id: string; code: string; status: SurgeryStatus; scheduled_start: string | null };
  };
  const surgeries = ((teamRows ?? []) as unknown as TeamRow[]).sort((a, b) =>
    (b.surgeries.scheduled_start ?? "").localeCompare(a.surgeries.scheduled_start ?? ""),
  );
  const [{ data: specRows }, { data: catalog }, invitations] = await Promise.all([
    supabase.from("professional_specialties").select("specialty_id").eq("professional_id", prof.id),
    supabase.from("specialties").select("id, name, kind").order("name"),
    canManage
      ? supabase
          .from("professional_invitations")
          .select("id, email, expires_at, accepted_at, declined_at, revoked_at, created_at")
          .eq("professional_id", prof.id)
          .order("created_at", { ascending: false })
          .limit(10)
      : Promise.resolve({ data: null }),
  ]);
  const specialties = (catalog as Specialty[] | null) ?? [];
  const selected = new Set((specRows ?? []).map((r) => r.specialty_id as string));
  const specNames = specialties.filter((s) => selected.has(s.id)).map((s) => s.name);
  const invites = (invitations.data as Invitation[] | null) ?? [];
  const openInvite = invites.find((i) => !i.accepted_at && !i.declined_at && !i.revoked_at);
  const linked = Boolean(prof.user_id);
  const isMe = prof.user_id === ctx.userId;
  const council = councilLabel(prof);

  return (
    <div className="grid gap-6">
      <Link href="/profissionais" className="text-sm text-muted-foreground hover:underline">← Profissionais</Link>
      {sp.criado === "1" && <Alert variant="success">Profissional cadastrado.</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-6">
        <div className="flex items-center gap-4">
          <Initials name={prof.full_name} className="size-14 text-lg" />
          <div className="grid gap-1">
            <h1 className="text-[1.75rem] font-bold leading-tight">{prof.full_name}</h1>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-[0.9375rem] text-muted-foreground">
              <span>{TEAM_ROLE_LABEL[prof.default_role]}</span>
              {council && <span className="tabular">{council}</span>}
              {specNames.length > 0 && <span>{specNames.join(", ")}</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {linked ? <Badge variant="success">Conta vinculada</Badge> : <Badge variant="secondary">Sem conta</Badge>}
          {!prof.active && <Badge variant="outline">Inativo</Badge>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>{canManage ? "Cadastro" : "Dados"}</CardTitle>
            {linked && (
              <CardDescription>
                {isMe
                  ? "Este é o seu cadastro. Nome, registro e especialidades você edita em Minha conta, e valem em todas as organizações."
                  : `Vinculado à conta do profissional desde ${formatDateTime(prof.linked_at)}. Nome, e-mail, registro e especialidades são mantidos por ele.`}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent>
            {canManage ? (
              <ActionForm action={updateProfessional} submitLabel="Salvar alterações" pendingLabel="Salvando…">
                <input type="hidden" name="professional_id" value={prof.id} />
                <ProfessionalFields specialties={specialties} value={prof} selectedSpecialties={selected} locked={linked} />
              </ActionForm>
            ) : (
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                {[
                  ["Função padrão", TEAM_ROLE_LABEL[prof.default_role]],
                  ["Registro", council ?? "—"],
                  ["E-mail", prof.email ?? "—"],
                  ["Telefone", prof.phone ?? "—"],
                  ["Especialidades", specNames.join(", ") || "—"],
                  ["Observações", prof.notes ?? "—"],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {isMe && (
              <p className="mt-4 text-sm">
                <Link href="/conta#perfil-profissional" className="text-primary hover:underline">Editar meus dados profissionais</Link>
              </p>
            )}
          </CardContent>
        </Card>

        <div className="grid content-start gap-6">
          {canManage && !linked && (
            <Card>
              <CardHeader>
                <CardTitle>Convite para vincular a conta</CardTitle>
                <CardDescription>
                  A pessoa aceita com uma conta do mesmo e-mail do cadastro, ou recusa sem conta. Vincular não dá acesso aos
                  dados da organização. O convite vale 7 dias.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                {!prof.active ? (
                  <p className="text-sm text-muted-foreground">Reative o cadastro para convidar.</p>
                ) : !prof.email ? (
                  <p className="text-sm text-muted-foreground">Cadastre o e-mail do profissional para enviar o convite.</p>
                ) : openInvite ? (
                  <div className="grid gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm">Enviado para {openInvite.email}</p>
                      {inviteStatus(openInvite)}
                    </div>
                    <p className="text-xs text-muted-foreground">Vence {formatDateTime(openInvite.expires_at)}</p>
                    <div className="flex flex-wrap gap-2">
                      <ActionForm action={extendProfessionalInvitation} submitLabel="Prorrogar 7 dias" size="sm" variant="outline" inline>
                        <input type="hidden" name="invitation_id" value={openInvite.id} />
                        <input type="hidden" name="days" value="7" />
                      </ActionForm>
                      <ActionForm action={revokeProfessionalInvitation} submitLabel="Cancelar" size="sm" variant="ghost" inline>
                        <input type="hidden" name="invitation_id" value={openInvite.id} />
                      </ActionForm>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Perdeu o link? Cancele e envie um novo; por segurança o link não fica guardado.
                    </p>
                  </div>
                ) : (
                  <ProfessionalInviteForm professionalId={prof.id} />
                )}
                {invites.filter((i) => i !== openInvite).length > 0 && (
                  <ul className="divide-y border-t text-sm">
                    {invites
                      .filter((i) => i !== openInvite)
                      .map((i) => (
                        <li key={i.id} className="flex items-center justify-between gap-2 py-2">
                          <span className="text-xs text-muted-foreground">{formatDateTime(i.created_at)}</span>
                          {inviteStatus(i)}
                        </li>
                      ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Situação</CardTitle>
                <CardDescription>
                  Cadastros não são apagados. Inativo some da lista e não pode ser chamado para novas cirurgias.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ActionForm
                  action={setProfessionalActive}
                  submitLabel={prof.active ? "Desativar profissional" : "Reativar profissional"}
                  variant={prof.active ? "outline" : "default"}
                >
                  <input type="hidden" name="professional_id" value={prof.id} />
                  <input type="hidden" name="active" value={prof.active ? "false" : "true"} />
                </ActionForm>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Cirurgias aqui</CardTitle>
              <CardDescription>Cirurgias desta organização com este profissional na equipe que você pode ver.</CardDescription>
            </CardHeader>
            <CardContent>
              {surgeries.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma cirurgia para mostrar.</p>
              ) : (
                <ul className="grid gap-2 text-sm">
                  {surgeries.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-2">
                      <Link href={`/cirurgias/${t.surgeries.id}`} className="font-semibold text-primary hover:underline">
                        {t.surgeries.code}
                      </Link>
                      <span className="text-muted-foreground">
                        {t.surgeries.scheduled_start ? formatDateTimeSP(t.surgeries.scheduled_start) : "Data a definir"} ·{" "}
                        {TEAM_ROLE_LABEL[t.role]} · {STATUS_LABEL[t.surgeries.status]}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
