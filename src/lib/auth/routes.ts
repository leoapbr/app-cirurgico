// Rotas que não exigem login (mapa de telas: 1, 2, 3 e o retorno dos e-mails do Auth).
const PUBLIC_EXACT = new Set(["/entrar", "/criar-conta", "/recuperar-senha"]);
const PUBLIC_PREFIXES = ["/convite/", "/equipe/", "/pesquisa/", "/auth/"];

export function isPublicPath(pathname: string) {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((p) => pathname.startsWith(p) && pathname.length > p.length);
}

/**
 * Só aceita redirecionar para caminhos internos (evita open redirect via ?next=).
 * Recusa qualquer caractere de controle ou espaço: o navegador descarta TAB e
 * quebras de linha ao ler a URL, então "/\t/site.com" viraria "//site.com".
 * Por fim, interpreta a URL e confere que ela continua na mesma origem.
 */
export function safeNext(next: unknown, fallback = "/") {
  if (typeof next !== "string" || next.length > 2048) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  if (/[\u0000-\u0020\u007f\\]/.test(next)) return fallback;
  const base = "http://interno.invalid";
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
