import type { ReactNode } from "react";

/** Cabeçalho de página: título, contexto em uma frase e, se houver, a ação principal à direita. */
export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6">
      <div className="grid gap-1.5">
        <h1 className="text-[1.75rem] font-bold leading-tight">{title}</h1>
        {description && <p className="max-w-2xl text-[0.9375rem] text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}
