import Link from "next/link";
import type { Metadata } from "next";
import { Bell } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requireContext } from "@/lib/auth/dal";
import { notificationHref, renderNotification, type NotificationRow } from "@/lib/communication";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeSP } from "@/lib/surgeries";
import { cn } from "@/lib/utils";
import { markAllRead } from "../comunicacao/actions";

export const metadata: Metadata = { title: "Avisos" };

export default async function AvisosPage() {
  const ctx = await requireContext("/avisos");
  const supabase = await createClient();
  const { data } = await supabase
    .from("notifications")
    .select("id, surgery_id, organization_id, template, payload, read_at, created_at")
    .eq("recipient_user_id", ctx.userId)
    .eq("channel", "interno")
    .order("created_at", { ascending: false })
    .limit(100);
  const rows = (data as (Pick<NotificationRow, "id" | "surgery_id" | "template" | "payload" | "read_at" | "created_at"> & { organization_id: string })[] | null) ?? [];
  const unread = rows.filter((r) => !r.read_at).length;
  const manages = new Set(
    ctx.memberships.filter((m) => m.roles.includes("medico") || m.roles.includes("secretaria")).map((m) => m.organization_id),
  );

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Avisos"
        description="Lembretes de cirurgia, respostas da equipe, cancelamentos, reagendamentos e prazos do checklist. Para escolher o que chega por e-mail, veja Minha conta."
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{unread ? `${unread} ${unread === 1 ? "aviso novo" : "avisos novos"}` : "Nenhum aviso novo."}</p>
        <div className="flex items-center gap-3">
          <Link href="/conta#avisos" className="text-sm font-semibold text-primary hover:underline">Preferências</Link>
          {unread > 0 && <ActionForm action={markAllRead} submitLabel="Marcar todos como lidos" pendingLabel="…" size="sm" variant="outline" inline />}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          <Bell className="mx-auto mb-2 size-5" aria-hidden />
          Você ainda não recebeu avisos.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {rows.map((n) => {
            const t = renderNotification(n.template, n.payload);
            const href = notificationHref(n, manages.has(n.organization_id));
            return (
              <li key={n.id} className={cn("relative flex items-start gap-3 px-4 py-3", !n.read_at && "bg-success-soft/40")}>
                <span aria-hidden className={cn("mt-2 size-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-primary")} />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  {href ? (
                    <Link href={href} className="font-semibold after:absolute after:inset-0 hover:text-primary">{t.title}</Link>
                  ) : (
                    <p className="font-semibold">{t.title}</p>
                  )}
                  {t.body && <p className="text-sm text-muted-foreground">{t.body}</p>}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground tabular">{formatDateTimeSP(n.created_at)}</span>
                {!n.read_at && <span className="sr-only">(novo)</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
