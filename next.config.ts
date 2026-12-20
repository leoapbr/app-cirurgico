import type { NextConfig } from "next";

// cacheComponents fica desligado de propósito: quase todas as telas dependem
// da sessão do usuário e preferimos renderização dinâmica explícita a cache
// por usuário enquanto a base de segurança (fatia A) amadurece.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Documentos da cirurgia (fatia F): até 10 MB por arquivo, mais o formulário.
  experimental: { serverActions: { bodySizeLimit: "11mb" } },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // HTTPS obrigatório por 2 anos (o navegador ignora em http://localhost).
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          // CSP mínima que não quebra os scripts do Next: bloqueia plugins, troca de <base>,
          // envio de formulários para outros sites e exibição do app dentro de outro site.
          {
            key: "Content-Security-Policy",
            value: "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
