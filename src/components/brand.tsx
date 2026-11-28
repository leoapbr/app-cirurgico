import { cn } from "@/lib/utils";

/**
 * Marca: o foco cirúrgico visto de baixo (anel com seis lâmpadas em volta da central).
 * Evita a cruz vermelha, que é emblema protegido.
 */
export function BrandMark({ className }: { className?: string }) {
  const bulbs = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return { cx: 16 + Math.cos(a) * 8.2, cy: 16 + Math.sin(a) * 8.2 };
  });
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-7", className)} fill="none">
      <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="16" cy="16" r="3.2" fill="currentColor" />
      {bulbs.map((b, i) => (
        <circle key={i} cx={b.cx.toFixed(2)} cy={b.cy.toFixed(2)} r="2.1" fill="currentColor" opacity="0.75" />
      ))}
    </svg>
  );
}

export function BrandName({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-bold tracking-tight", className)}>
      <BrandMark />
      <span>App Cirúrgico</span>
    </span>
  );
}
