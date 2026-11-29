import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eventIdFor, planSync, type ExistingRow, type FeedItem } from "./calendar-core";
import { GoogleError, accessTokenFrom, deleteEvent, googleConfigured, putEvent } from "./client";
import { decryptToken } from "./token-crypto";

export type SyncResult =
  | { state: "sem_conexao" | "nao_configurado" | "recente" }
  | { state: "erro"; message: string }
  | { state: "ok"; created: number; removed: number; unchanged: number; failed: number };

const MIN_INTERVAL_MS = 10 * 60_000;

type Connection = { id: string; refresh_token_enc: string; calendar_id: string; last_sync_at: string | null };

/**
 * Deixa o Google Agenda da pessoa igual ao que o app diz (my_calendar_feed).
 * Idempotente: o id do evento é fixo por cirurgia e cada evento guarda o hash
 * do conteúdo; rodar duas vezes seguidas não muda nada no Google.
 * Roda com a sessão da própria pessoa: só mexe na conexão dela.
 */
export async function syncCalendar(
  supabase: SupabaseClient,
  userId: string,
  appUrl: string,
  opts: { force?: boolean } = {},
): Promise<SyncResult> {
  if (!googleConfigured()) return { state: "nao_configurado" };
  const { data: conn } = await supabase
    .from("calendar_connections")
    .select("id, refresh_token_enc, calendar_id, last_sync_at")
    .eq("user_id", userId)
    .maybeSingle();
  const c = conn as Connection | null;
  if (!c) return { state: "sem_conexao" };
  if (!opts.force && c.last_sync_at && Date.now() - new Date(c.last_sync_at).getTime() < MIN_INTERVAL_MS) {
    return { state: "recente" };
  }

  let access: string;
  try {
    access = await accessTokenFrom(decryptToken(c.refresh_token_enc));
  } catch (err) {
    const message =
      err instanceof GoogleError && err.reason === "invalid_grant"
        ? "A permissão do Google expirou ou foi retirada. Conecte de novo."
        : "Não foi possível falar com o Google agora.";
    await supabase.from("calendar_connections").update({ status: "erro", last_error: message }).eq("id", c.id);
    return { state: "erro", message };
  }

  const [{ data: feedData, error: feedError }, { data: rows }] = await Promise.all([
    supabase.rpc("my_calendar_feed"),
    supabase.from("calendar_events").select("id, surgery_id, content_hash, status").eq("connection_id", c.id),
  ]);
  if (feedError) return { state: "erro", message: "Não foi possível ler suas cirurgias." };
  const plan = planSync((feedData as FeedItem[] | null) ?? [], (rows as ExistingRow[] | null) ?? [], appUrl);

  let created = 0;
  let removed = 0;
  let failed = 0;
  for (const u of plan.upserts) {
    const externalId = eventIdFor(u.item.surgery_id);
    try {
      const etag = await putEvent(access, c.calendar_id, externalId, u.event);
      const values = { etag, content_hash: u.hash, status: "sincronizado", attempts: 0, last_error: null, synced_at: new Date().toISOString() };
      if (u.row) await supabase.from("calendar_events").update(values).eq("id", u.row.id);
      else
        await supabase
          .from("calendar_events")
          .insert({ connection_id: c.id, user_id: userId, surgery_id: u.item.surgery_id, external_id: externalId, ...values });
      created += 1;
    } catch (err) {
      failed += 1;
      const last_error = err instanceof GoogleError ? `Google ${err.status}` : "Falha ao gravar no Google";
      if (u.row) await supabase.from("calendar_events").update({ status: "erro", last_error, content_hash: null }).eq("id", u.row.id);
      else
        await supabase
          .from("calendar_events")
          .insert({ connection_id: c.id, user_id: userId, surgery_id: u.item.surgery_id, external_id: externalId, status: "erro", last_error, attempts: 1 });
    }
  }
  for (const r of plan.removals) {
    try {
      await deleteEvent(access, c.calendar_id, eventIdFor(r.surgery_id));
      await supabase.from("calendar_events").update({ status: "removido", content_hash: null, last_error: null, synced_at: new Date().toISOString() }).eq("id", r.id);
      removed += 1;
    } catch {
      failed += 1;
      await supabase.from("calendar_events").update({ status: "erro", last_error: "Falha ao remover no Google" }).eq("id", r.id);
    }
  }

  await supabase
    .from("calendar_connections")
    .update({
      status: failed ? "erro" : "ativo",
      last_error: failed ? `${failed} ${failed === 1 ? "evento não sincronizou" : "eventos não sincronizaram"}; tentaremos de novo` : null,
      last_sync_at: new Date().toISOString(),
    })
    .eq("id", c.id);
  return { state: "ok", created, removed, unchanged: plan.unchanged, failed };
}

/** Apaga do Google os eventos criados pelo app (ao desconectar). Melhor esforço. */
export async function removeAllEvents(supabase: SupabaseClient, userId: string) {
  if (!googleConfigured()) return;
  const { data: conn } = await supabase.from("calendar_connections").select("id, refresh_token_enc, calendar_id").eq("user_id", userId).maybeSingle();
  const c = conn as Omit<Connection, "last_sync_at"> | null;
  if (!c) return;
  try {
    const refresh = decryptToken(c.refresh_token_enc);
    const access = await accessTokenFrom(refresh);
    const { data: rows } = await supabase.from("calendar_events").select("surgery_id, status").eq("connection_id", c.id).neq("status", "removido");
    for (const r of (rows as { surgery_id: string }[] | null) ?? []) {
      await deleteEvent(access, c.calendar_id, eventIdFor(r.surgery_id)).catch(() => undefined);
    }
    return refresh;
  } catch {
    return undefined;
  }
}
