import { NextResponse, after, type NextRequest } from "next/server";
import { exchangeCode, googleConfigured } from "@/lib/google/client";
import { syncCalendar } from "@/lib/google/sync";
import { encryptToken } from "@/lib/google/token-crypto";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

const STATE_COOKIE = "g_oauth_state";

/** Retorno do Google: confere o state, guarda o refresh token cifrado e sincroniza. */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const back = (status: string) => {
    const res = NextResponse.redirect(new URL(`/conta?google=${status}#google`, origin));
    res.cookies.delete({ name: STATE_COOKIE, path: "/api/google" });
    return res;
  };
  if (!googleConfigured()) return back("indisponivel");

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  const state = request.nextUrl.searchParams.get("state") ?? "";
  const expected = request.cookies.get(STATE_COOKIE)?.value ?? "";
  if (!userId || !expected || state !== expected || !state.endsWith(`.${userId}`)) return back("erro");
  if (request.nextUrl.searchParams.get("error")) return back("cancelado");
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return back("erro");

  const base = await siteUrl();
  let tokens: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    tokens = await exchangeCode(code, `${base}/api/google/retorno`);
  } catch {
    return back("erro");
  }
  if (!tokens.refreshToken) return back("sem-permissao");
  if (!tokens.scopes.includes("https://www.googleapis.com/auth/calendar.events")) return back("sem-permissao");

  const { error } = await supabase.from("calendar_connections").upsert(
    {
      user_id: userId,
      account_email: tokens.email,
      scopes: tokens.scopes,
      refresh_token_enc: encryptToken(tokens.refreshToken),
      calendar_id: "primary",
      status: "ativo",
      last_error: null,
      last_sync_at: null,
    },
    { onConflict: "user_id" },
  );
  if (error) return back("erro");

  after(() => syncCalendar(supabase, userId, base, { force: true }).catch(() => undefined));
  return back("conectado");
}
