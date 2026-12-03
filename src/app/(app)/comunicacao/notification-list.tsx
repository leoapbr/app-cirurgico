import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import {
  CHANNEL_LABEL,
  NOTIFICATION_STATUS_BADGE,
  NOTIFICATION_STATUS_LABEL,
  TEMPLATE_LABEL,
  maskRecipient,
  renderNotification,
  type NotificationRow,
} from "@/lib/communication";
import { formatDateTimeSP } from "@/lib/surgeries";
import { cancelNotification, retryNotification } from "./actions";

export const NOTIFICATION_COLUMNS =
  "id, surgery_id, channel, recipient, recipient_user_id, template, status, attempts, error, queued, category, payload, scheduled_for, next_attempt_at, sent_at, read_at, created_at";

/** Lista da caixa de saída (e da aba Mensagens): o que saiu, para quem, por qual canal e o resultado. */
export function NotificationList({
  rows,
  canAct,
  codes,
  names,
}: {
  rows: NotificationRow[];
  canAct: boolean;
  codes?: Map<string, string>;
  names: Map<string, string>;
}) {
  if (rows.length === 0) {
    return <p className="rounded-md border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">Nenhuma mensagem por aqui.</p>;
  }
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {rows.map((n) => {
        const text = n.queued ? renderNotification(n.template, n.payload) : { title: TEMPLATE_LABEL[n.template] ?? n.template, body: "" };
        const who = (n.recipient_user_id && names.get(n.recipient_user_id)) || maskRecipient(n.channel, n.recipient);
        const code = n.surgery_id ? codes?.get(n.surgery_id) : null;
        return (
          <li key={n.id} className="grid gap-2 px-4 py-3 md:grid-cols-[1fr_auto] md:items-start">
            <div className="grid min-w-0 gap-0.5">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant="outline">{CHANNEL_LABEL[n.channel]}</Badge>
                <span className="font-semibold">{TEMPLATE_LABEL[n.template] ?? n.template}</span>
                {n.category === "acompanhamento" && <span className="text-xs text-muted-foreground">lembrete</span>}
                {code && n.surgery_id && (
                  <Link href={`/cirurgias/${n.surgery_id}?aba=mensagens`} className="tabular text-xs font-semibold text-primary hover:underline">{code}</Link>
                )}
              </p>
              <p className="text-[0.9375rem]">{text.title}</p>
              {text.body && <p className="text-sm text-muted-foreground">{text.body}</p>}
              <p className="text-xs text-muted-foreground">
                Para {who} · criado {formatDateTimeSP(n.created_at)}
                {n.sent_at && ` · processado ${formatDateTimeSP(n.sent_at)}`}
                {n.queued && n.attempts > 0 && ` · ${n.attempts} ${n.attempts === 1 ? "tentativa" : "tentativas"}`}
                {n.status === "pendente" && n.next_attempt_at && ` · nova tentativa ${formatDateTimeSP(n.next_attempt_at)}`}
              </p>
              {n.error && <p className="text-xs text-destructive">{n.error}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 md:justify-end">
              <Badge variant={NOTIFICATION_STATUS_BADGE[n.status]}>{NOTIFICATION_STATUS_LABEL[n.status]}</Badge>
              {canAct && n.queued && n.channel !== "interno" && n.status === "falhou" && (
                <ActionForm action={retryNotification} submitLabel="Reenviar" pendingLabel="…" size="sm" variant="outline" inline>
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="surgery_id" value={n.surgery_id ?? ""} />
                </ActionForm>
              )}
              {canAct && n.queued && n.status === "pendente" && (
                <ActionForm action={cancelNotification} submitLabel="Cancelar" pendingLabel="…" size="sm" variant="ghost" inline>
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="surgery_id" value={n.surgery_id ?? ""} />
                </ActionForm>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
