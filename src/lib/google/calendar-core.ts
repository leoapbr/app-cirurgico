import { createHash } from "node:crypto";
import { TEAM_ROLE_LABEL, type TeamRole } from "@/lib/team";

// Parte pura da sincronização com o Google Agenda (testável sem rede).

export type FeedItem = {
  surgery_id: string;
  surgery_code: string;
  organization_name: string;
  scheduled_start: string;
  duration_minutes: number;
  hospital: string | null;
  relation: "responsavel" | "delegacao" | TeamRole;
  doctor_name: string | null;
};

export type GoogleEvent = {
  summary: string;
  location?: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  status: "confirmed";
  source: { title: string; url: string };
  reminders: { useDefault: boolean };
  transparency: "opaque";
};

/**
 * Id do evento no Google, sempre o mesmo para a mesma cirurgia: é isso que
 * torna a sincronização idempotente (criar de novo só atualiza). O Google
 * aceita letras a–v e dígitos (base32hex); o uuid em hex cabe nisso.
 */
export function eventIdFor(surgeryId: string) {
  const hex = surgeryId.toLowerCase().replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error("id de cirurgia inválido");
  return `cir${hex}`;
}

function relationLabel(r: FeedItem["relation"]) {
  if (r === "responsavel") return "responsável";
  if (r === "delegacao") return "agenda delegada";
  return TEAM_ROLE_LABEL[r]?.toLowerCase() ?? "equipe";
}

/** Evento sem dado da paciente nem procedimento: o Google é um terceiro. */
export function buildEvent(item: FeedItem, appUrl: string): GoogleEvent {
  const start = new Date(item.scheduled_start);
  const end = new Date(start.getTime() + item.duration_minutes * 60_000);
  const detail = item.relation === "responsavel" || item.relation === "delegacao" ? `/cirurgias/${item.surgery_id}` : "/minhas-participacoes";
  const url = `${appUrl.replace(/\/$/, "")}${detail}`;
  return {
    summary: `Cirurgia ${item.surgery_code} (${relationLabel(item.relation)})`,
    ...(item.hospital ? { location: item.hospital } : {}),
    description: [
      `Organização: ${item.organization_name}`,
      item.doctor_name ? `Médico responsável: ${item.doctor_name}` : null,
      `Detalhes no App Cirúrgico (exige login): ${url}`,
      "Criado pelo App Cirúrgico. Alterações feitas aqui no Google são substituídas na próxima sincronização.",
    ]
      .filter(Boolean)
      .join("\n"),
    start: { dateTime: start.toISOString(), timeZone: "America/Sao_Paulo" },
    end: { dateTime: end.toISOString(), timeZone: "America/Sao_Paulo" },
    status: "confirmed",
    source: { title: "App Cirúrgico", url },
    reminders: { useDefault: true },
    transparency: "opaque",
  };
}

export function contentHash(ev: GoogleEvent) {
  return createHash("sha256").update(JSON.stringify(ev)).digest("hex");
}

export type ExistingRow = { id: string; surgery_id: string; content_hash: string | null; status: "sincronizado" | "erro" | "removido" };

/** O que fazer para o Google ficar igual ao feed: criar/atualizar, remover ou nada. */
export function planSync(feed: FeedItem[], existing: ExistingRow[], appUrl: string) {
  const bySurgery = new Map(existing.map((r) => [r.surgery_id, r]));
  const upserts: { item: FeedItem; event: GoogleEvent; hash: string; row?: ExistingRow }[] = [];
  let unchanged = 0;
  for (const item of feed) {
    const event = buildEvent(item, appUrl);
    const hash = contentHash(event);
    const row = bySurgery.get(item.surgery_id);
    if (row && row.status === "sincronizado" && row.content_hash === hash) {
      unchanged += 1;
      continue;
    }
    upserts.push({ item, event, hash, row });
  }
  const wanted = new Set(feed.map((f) => f.surgery_id));
  const removals = existing.filter((r) => !wanted.has(r.surgery_id) && r.status !== "removido");
  return { upserts, removals, unchanged };
}
