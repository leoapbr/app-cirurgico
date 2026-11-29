import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { authorizeUrl, googleConfigured } from "@/lib/google/client";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

const STATE_COOKIE = "g_oauth_state";

/** Começa a conexão com o Google Agenda (a pessoa precisa estar logada). */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return NextResponse.redirect(new URL("/entrar?next=/conta", request.nextUrl.origin));
  if (!googleConfigured()) return NextResponse.redirect(new URL("/conta?google=indisponivel#google", request.nextUrl.origin));

  // state amarra o retorno a esta pessoa e a este navegador (contra CSRF).
  const state = `${randomBytes(24).toString("base64url")}.${data.claims.sub}`;
  const base = await siteUrl();
  const res = NextResponse.redirect(authorizeUrl(state, `${base}/api/google/retorno`));
  res.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: base.startsWith("https://"),
    sameSite: "lax",
    path: "/api/google",
    maxAge: 600,
  });
  return res;
}
