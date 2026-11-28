import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { TEAM_ROLE_LABEL, councilLabel, type Professional } from "@/lib/professionals";
import { cn } from "@/lib/utils";

export type DirectoryRow = Pick<
  Professional,
  "id" | "full_name" | "email" | "phone" | "council_type" | "council_number" | "council_state" | "default_role" | "active" | "user_id"
> & { specialties: string[] };

export function initials(name: string) {
  const parts = name.replace(/^(dra?\.?|sr\.?|sra\.?)\s+/i, "").split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function Initials({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-sm font-bold text-primary", className)}
    >
      {initials(name)}
    </span>
  );
}

/** Lista do diretório: no desktop vira tabela com colunas; no celular, um bloco por pessoa. */
export function DirectoryTable({ rows }: { rows: DirectoryRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div
        role="row"
        className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.6fr)_auto] gap-4 border-b bg-muted/60 px-5 py-2.5 text-xs font-semibold text-muted-foreground md:grid"
      >
        <span role="columnheader">Profissional</span>
        <span role="columnheader">Função padrão</span>
        <span role="columnheader">Registro</span>
        <span role="columnheader">Especialidades</span>
        <span role="columnheader" className="w-32 text-right">Conta</span>
      </div>
      <ul className="divide-y">
        {rows.map((p) => {
          const council = councilLabel(p);
          return (
            <li
              key={p.id}
              className={cn(
                "relative grid gap-x-4 gap-y-1 px-5 py-3.5 hover:bg-muted/50 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.6fr)_auto] md:items-center",
                !p.active && "opacity-70",
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <Initials name={p.full_name} />
                <div className="min-w-0">
                  <Link href={`/profissionais/${p.id}`} className="font-semibold after:absolute after:inset-0 hover:text-primary">
                    {p.full_name}
                  </Link>
                  <p className="truncate text-sm text-muted-foreground">{p.phone ?? p.email ?? "Sem contato"}</p>
                </div>
              </div>
              <p className="pl-13 text-sm md:pl-0">{TEAM_ROLE_LABEL[p.default_role]}</p>
              <p className={cn("tabular pl-13 text-sm text-muted-foreground md:pl-0", !council && "hidden md:block")}>{council ?? "—"}</p>
              <p className={cn("pl-13 text-sm text-muted-foreground md:pl-0", !p.specialties.length && "hidden md:block")}>{p.specialties.join(", ") || "—"}</p>
              <div className="flex gap-2 pl-13 md:w-32 md:justify-end md:pl-0">
                {!p.active ? (
                  <Badge variant="outline">Inativo</Badge>
                ) : p.user_id ? (
                  <Badge variant="success">Vinculada</Badge>
                ) : (
                  <Badge variant="secondary">Sem conta</Badge>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
