import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next } from "next/font/google";
import "./globals.css";

// Atkinson Hyperlegible: desenhada para leitura rápida e sem ambiguidade (1/l/I, 0/O),
// útil para nomes, registros e horários lidos às pressas no centro cirúrgico.
const atkinson = Atkinson_Hyperlegible_Next({
  subsets: ["latin", "latin-ext"],
  variable: "--font-atkinson",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "App Cirúrgico", template: "%s · App Cirúrgico" },
  description: "Planejamento e coordenação de equipes cirúrgicas (protótipo com dados fictícios).",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0e3b35" },
    { media: "(prefers-color-scheme: dark)", color: "#091714" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`h-full antialiased ${atkinson.variable}`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
