import { BrandMark } from "@/components/brand";
import { DemoBanner as DemoStrip } from "@/components/demo-banner";

// Exemplo fictício do que o app organiza: uma cirurgia e a confirmação de cada função da equipe.
const TEAM = [
  { role: "Cirurgiã principal", name: "Dra. Helena M.", status: "Confirmada", ok: true },
  { role: "Anestesista", name: "Dr. Caio R.", status: "Confirmado", ok: true },
  { role: "Auxiliar", name: "Dra. Lívia T.", status: "Confirmada", ok: true },
  { role: "Instrumentadora", name: "Paula S.", status: "Aguardando", ok: false },
];

/** Painel de marca das telas públicas: o "quadro" de uma cirurgia com a equipe sendo confirmada. */
export function TeamBoard() {
  return (
    <section
      aria-label="Exemplo fictício de cirurgia com a equipe"
      className="relative hidden overflow-hidden bg-rail px-10 py-12 text-rail-foreground lg:flex lg:flex-col lg:justify-between"
    >
      <BrandMark className="pointer-events-none absolute -right-24 -bottom-24 size-[26rem] text-white/[0.04]" />
      <div className="flex items-center gap-2.5 text-lg font-bold text-white">
        <BrandMark /> App Cirúrgico
      </div>

      <div className="relative grid max-w-md gap-8">
        <p className="text-[2rem] font-bold leading-[1.15] text-white">
          Cirurgia marcada, equipe confirmada, nada esquecido.
        </p>
        <div className="rounded-lg bg-white/[0.06] p-5 ring-1 ring-white/10">
          <div className="flex items-baseline justify-between gap-4">
            <p className="font-semibold text-white">Histerectomia videolaparoscópica</p>
            <time className="text-sm text-rail-muted">qui, 07:30</time>
          </div>
          <p className="text-sm text-rail-muted">Hospital Santa Aurora (fictício), sala 3</p>
          <ul className="mt-4 grid gap-2.5">
            {TEAM.map((t) => (
              <li key={t.role} className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <span className="block text-rail-muted">{t.role}</span>
                  <span className="text-white">{t.name}</span>
                </span>
                <span
                  className={
                    t.ok
                      ? "rounded-full bg-[#5fb8aa]/20 px-2.5 py-0.5 text-xs font-semibold text-[#9fe0d4]"
                      : "rounded-full bg-[#f6c879]/15 px-2.5 py-0.5 text-xs font-semibold text-[#f6c879]"
                  }
                >
                  {t.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <p className="relative text-xs text-rail-muted">Exemplo com dados fictícios.</p>
    </section>
  );
}

/** Moldura das telas públicas (entrar, criar conta, convites): painel de marca + conteúdo. */
export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <TeamBoard />
      <div className="flex flex-col">
        <div className="lg:hidden">
          <div className="flex items-center gap-2.5 bg-rail px-4 py-3 font-bold text-white">
            <BrandMark /> App Cirúrgico
          </div>
        </div>
        <DemoStrip />
        <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-10">
          <div className="w-full max-w-md">{children}</div>
        </main>
      </div>
    </div>
  );
}
