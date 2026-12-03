import Link from "next/link";
import type { Metadata } from "next";
import { FlaskConical } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { CHANNEL_LABEL, NOTIFICATION_STATUS_LABEL, TEMPLATE_LABEL, type Channel, type NotificationRow, type NotificationStatus } from "@/lib/communication";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { NOTIFICATION_COLUMNS, NotificationList } from "./notification-list";

export const metadata: Metadata = { title: "Comunicação" };

const FILTERS: { key: string; label: string; statuses: NotificationStatus[] | null }[] = [
  { key: "todas", label: "Todas", statuses: null },
  { key: "fila", label: "Na fila", statuses: ["pendente"] },
  { key: "falhas", label: "Falhas", statuses: ["falhou"] },
  { key: "bloqueadas", label: "Opt-out", statuses: ["bloqueado"] },
];

type Template = { key: string; channel: Channel; category: string; description: string; approved: boolean; active: boolean };

export default async function ComunicacaoPage({ searchParams }: PageProps<"/comunicacao">) {
  const sp = await searchParams;
  const ctx = await requireOrg("/comunicacao");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const filter = FILTERS.find((f) => f.key === sp.ver) ?? FILTERS[0];
  const canAct = ctx.activeOrg.roles.includes("medico") || ctx.activeOrg.roles.includes("secretaria");

  // O RLS mostra só as cirurgias que a pessoa acompanha (e os próprios avisos).
  let query = supabase
    .from("notifications")
    .select(NOTIFICATION_COLUMNS)
    .eq("organization_id", orgId)
    .not("surgery_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (filter.statuses) query = query.in("status", filter.statuses);
  const [{ data }, { data: tpl }] = await Promise.all([
    query,
    supabase.from("notification_templates").select("key, channel, category, description, approved, active").order("key").order("channel"),
  ]);
  const rows = (data as NotificationRow[] | null) ?? [];
  const surgeryIds = [...new Set(rows.map((r) => r.surgery_id).filter(Boolean))] as string[];
  const userIds = [...new Set(rows.map((r) => r.recipient_user_id).filter(Boolean))] as string[];
  const [{ data: surgeries }, { data: people }] = await Promise.all([
    surgeryIds.length ? supabase.from("surgeries").select("id, code").in("id", surgeryIds) : Promise.resolve({ data: [] }),
    userIds.length ? supabase.from("profiles").select("id, full_name, email").in("id", userIds) : Promise.resolve({ data: [] }),
  ]);
  const codes = new Map(((surgeries as { id: string; code: string }[] | null) ?? []).map((s) => [s.id, s.code]));
  const names = new Map(((people as { id: string; full_name: string | null; email: string }[] | null) ?? []).map((p) => [p.id, p.full_name ?? p.email]));
  const templates = (tpl as Template[] | null) ?? [];
  const byKey = new Map<string, Template[]>();
  for (const t of templates) byKey.set(t.key, [...(byKey.get(t.key) ?? []), t]);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Comunicação"
        description="Tudo o que o sistema avisou ou vai avisar sobre as cirurgias que você acompanha: convites, lembretes à equipe, confirmações, cancelamentos e prazos do checklist."
      />
      <Alert>
        <span className="flex items-start gap-2">
          <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>Modo sandbox.</strong> E-mails e WhatsApp da fila não saem do sistema: o envio é simulado e fica registrado aqui. Os avisos no app chegam de
            verdade. O provedor oficial entra quando a organização escolher.
          </span>
        </span>
      </Alert>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === "todas" ? "/comunicacao" : `/comunicacao?ver=${f.key}`}
            aria-current={filter.key === f.key ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-semibold text-muted-foreground hover:border-primary",
              filter.key === f.key && "border-primary bg-success-soft text-primary",
            )}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <NotificationList rows={rows} canAct={canAct} codes={codes} names={names} />

      <Card>
        <CardHeader>
          <CardTitle>Modelos de mensagem</CardTitle>
          <CardDescription>
            Só modelos aprovados saem. Os de WhatsApp precisam de aprovação do provedor antes do primeiro envio. Nenhum leva dado da paciente: código da
            cirurgia, data, hospital e função, com link que exige login.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y rounded-md border">
            {[...byKey.entries()].map(([key, list]) => (
              <li key={key} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{TEMPLATE_LABEL[key] ?? key}</p>
                  <p className="text-sm text-muted-foreground">{list[0].description} · {list[0].category === "acompanhamento" ? "lembrete (respeita opt-out)" : "transacional"}</p>
                </div>
                <span className="flex flex-wrap gap-1.5">
                  {list.map((t) => (
                    <Badge key={t.channel} variant={t.approved && t.active ? "success" : "outline"}>
                      {CHANNEL_LABEL[t.channel]}{!t.approved && " · aguardando aprovação"}
                    </Badge>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">Situações: {Object.values(NOTIFICATION_STATUS_LABEL).join(", ")}.</p>
        </CardContent>
      </Card>
    </div>
  );
}
