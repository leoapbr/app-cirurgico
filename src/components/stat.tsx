import { cn } from "@/lib/utils";

/** Número de destaque dos painéis (pós-alta, financeiro). */
export function Stat({ label, value, hint, tone }: { label: string; value: number | string; hint?: string; tone?: "alert" | "warn" }) {
  return (
    <div className={cn("rounded-lg border bg-card px-4 py-3", tone === "alert" && "border-destructive/40", tone === "warn" && "border-warning-foreground/40")}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("tabular text-2xl font-bold", tone === "alert" && "text-destructive")}>{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
