import "server-only";
import type { GoogleEvent } from "./calendar-core";

// Chamadas HTTP ao Google (OAuth e Calendar API v3), sem biblioteca extra.

export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"];

export function googleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_TOKEN_KEY);
}

export function authorizeUrl(state: string, redirectUri: string) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID ?? "");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", state);
  return u.toString();
}

export class GoogleError extends Error {
  constructor(
    public status: number,
    public reason: string,
  ) {
    super(`Google ${status}: ${reason}`);
  }
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      ...body,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) throw new GoogleError(res.status, json.error ?? "token_error");
  return json;
}

/** Troca o código do retorno do OAuth pelos tokens. */
export async function exchangeCode(code: string, redirectUri: string) {
  const json = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  let email: string | null = null;
  if (json.id_token) {
    // Veio direto do Google por TLS, nesta mesma chamada: basta ler o e-mail.
    try {
      email = JSON.parse(Buffer.from(json.id_token.split(".")[1], "base64url").toString("utf8")).email ?? null;
    } catch {
      email = null;
    }
  }
  return {
    refreshToken: json.refresh_token ?? null,
    accessToken: json.access_token,
    scopes: (json.scope ?? "").split(" ").filter(Boolean),
    email,
  };
}

export async function accessTokenFrom(refreshToken: string) {
  const json = await tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });
  return json.access_token;
}

export async function revokeToken(token: string) {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => undefined);
}

const api = (calendarId: string, eventId?: string) =>
  `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events${eventId ? `/${eventId}` : ""}`;

/** Cria ou atualiza o evento com id fixo (idempotente). Devolve o etag. */
export async function putEvent(accessToken: string, calendarId: string, eventId: string, event: GoogleEvent): Promise<string | null> {
  const headers = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };
  let res = await fetch(api(calendarId, eventId), { method: "PUT", headers, body: JSON.stringify(event) });
  if (res.status === 404) {
    res = await fetch(api(calendarId), { method: "POST", headers, body: JSON.stringify({ id: eventId, ...event }) });
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new GoogleError(res.status, json.error?.message ?? "calendar_error");
  }
  const json = (await res.json().catch(() => ({}))) as { etag?: string };
  return json.etag ?? null;
}

/** Remove o evento; se já não existe, está tudo certo. */
export async function deleteEvent(accessToken: string, calendarId: string, eventId: string) {
  const res = await fetch(api(calendarId, eventId), { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok && res.status !== 404 && res.status !== 410) throw new GoogleError(res.status, "delete_error");
}
