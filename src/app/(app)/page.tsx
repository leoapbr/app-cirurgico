import type { Metadata } from "next";
import { CalendarDays, ClipboardCheck, FileCheck2, TriangleAlert, Users } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Início" };

const EMPTY_CARDS = [
  { icon: CalendarDays, title: "Próximas cirurgias", text: "As cirurgias agendadas aparecerão aqui.", slice: "D" },
  { icon: Users, title: "Equipe e convites", text: "Recusas e convites pendentes da equipe.", slice: "E" },
  { icon: FileCheck2, title: "Autorizações", text: "Pedidos de autorização em andamento.", slice: "F" },
  { icon: ClipboardCheck, title: "Checklist atrasado", text: "Itens de preparo com prazo vencido.", slice: "Checklist" },
  { icon: TriangleAlert, title: "Conflitos de agenda", text: "Choques de horário da equipe.", slice: "E" },
];

/** "Dra. Helena Moraes" → "Dra. Helena"; "Paula Santos" → "Paula". */
function greetingName(full: string | null) {
  const parts = full?.trim().split(/\s+/) ?? [];
  if (!parts.length) return null;
  return /^(dra?|sra?)\.?$/i.test(parts[0]) && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0];
}

export default async function DashboardPage() {
  const ctx = await requireOrg("/");
  const supabase = await createClient();
  const isAdmin = ctx.roles.includes("admin");
  const isSecretary = ctx.roles.includes("secretaria");

  const [counts, delegations] = await Promise.all([
    isAdmin ? supabase.rpc("org_admin_counts", { p_org: ctx.activeOrg.organization_id }) : Promise.resolve(null),
    isSecretary
      ? supabase
          .from("delegations")
          .select("id, doctor:profiles!delegations_doctor_user_id_fkey(full_name)")
          .eq("organization_id", ctx.activeOrg.organization_id)
          .eq("secretary_user_id", ctx.userId)
          .is("revoked_at", null)
      : Promise.resolve(null),
  ]);
  const c = (counts?.data as { active_members: number; pending_invitations: number; active_delegations: number }[] | null)?.[0];
  const delegatedBy = (delegations?.data as unknown as { id: string; doctor: { full_name: string | null } | null }[] | null) ?? [];

  const today = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Sao_Paulo" }).format(new Date());

  return (
    <div className="grid gap-8">
      <PageHeader
        title={`Olá, ${greetingName(ctx.profile.full_name) ?? ctx.email}`}
        description={<>Hoje é {today}. Você está em <strong className="text-foreground">{ctx.activeOrg.organization.name}</strong>.</>}
      />

      {isAdmin && c && (
        <section aria-labelledby="admin-counts" className="grid gap-3">
          <h2 id="admin-counts" className="text-[1.0625rem] font-semibold">Organização</h2>
          <dl className="grid divide-y rounded-lg border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {[
              ["Membros ativos", c.active_members],
              ["Convites pendentes", c.pending_invitations],
              ["Delegações ativas", c.active_delegations],
            ].map(([label, value]) => (
              <div key={label as string} className="flex items-baseline justify-between gap-3 px-5 py-4 sm:flex-col sm:items-start">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="tabular text-2xl font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">Como administrador você vê só contagens, nunca dados de pacientes.</p>
        </section>
      )}

      {isSecretary && (
        <Card>
          <CardHeader>
            <CardTitle>Médicos que delegaram a você</CardTitle>
            <CardDescription>Você opera a agenda e as cirurgias só desses médicos.</CardDescription>
          </CardHeader>
          <CardContent>
            {delegatedBy.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma delegação ativa. Peça ao médico ou ao administrador.</p>
            ) : (
              <ul className="divide-y">
                {delegatedBy.map((d) => (
                  <li key={d.id} className="py-2 font-medium">{d.doctor?.full_name ?? "Médico"}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <section aria-labelledby="ops" className="grid gap-3">
        <div>
          <h2 id="ops" className="text-[1.0625rem] font-semibold">Painel operacional</h2>
          <p className="text-sm text-muted-foreground">O que vai aparecer aqui conforme as próximas etapas forem entregues.</p>
        </div>
        <ul className="divide-y rounded-lg border bg-card">
          {EMPTY_CARDS.map(({ icon: Icon, title, text, slice }) => (
            <li key={title} className="flex items-start gap-4 px-5 py-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary text-primary">
                <Icon className="size-[18px]" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{title}</p>
                <p className="text-sm text-muted-foreground">{text}</p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground" title={`Fatia ${slice} do plano`}>Em breve</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
