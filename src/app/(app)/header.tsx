import { Banknote, Bell, Building2, CalendarCheck, HeartPulse, Megaphone, CalendarDays, FileCheck2, House, LibraryBig, LogOut, Settings, Stethoscope, UserRound, UsersRound } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { BrandName } from "@/components/brand";
import { Select } from "@/components/ui/input";
import type { AppContext } from "@/lib/auth/dal";
import { rolesLabel } from "@/lib/auth/roles";
import { NavLink } from "./nav-link";
import { switchOrganization } from "./org-actions";

function Nav({ ctx, unread }: { ctx: AppContext; unread: number }) {
  const isAdmin = ctx.roles.includes("admin");
  return (
    <nav aria-label="Principal" className="grid gap-0.5">
      <NavLink href="/"><House aria-hidden /> Início</NavLink>
      <NavLink href="/avisos">
        <Bell aria-hidden /> Avisos
        {unread > 0 && (
          <span className="ml-auto rounded-full bg-white px-1.5 text-xs font-bold text-rail tabular">
            {unread > 99 ? "99+" : unread}<span className="sr-only"> novos</span>
          </span>
        )}
      </NavLink>
      {ctx.activeOrg && (ctx.roles.includes("medico") || ctx.roles.includes("secretaria")) && (
        <>
          <NavLink href="/agenda"><CalendarDays aria-hidden /> Agenda</NavLink>
          <NavLink href="/pacientes"><UsersRound aria-hidden /> Pacientes</NavLink>
          <NavLink href="/autorizacoes"><FileCheck2 aria-hidden /> Autorizações</NavLink>
          <NavLink href="/acompanhamento"><HeartPulse aria-hidden /> Pós-alta</NavLink>
          <NavLink href="/financeiro"><Banknote aria-hidden /> Financeiro</NavLink>
          <NavLink href="/comunicacao"><Megaphone aria-hidden /> Comunicação</NavLink>
        </>
      )}
      {ctx.activeOrg && isAdmin && !ctx.roles.includes("medico") && !ctx.roles.includes("secretaria") && (
        <>
          <NavLink href="/acompanhamento"><HeartPulse aria-hidden /> Pós-alta (números)</NavLink>
          <NavLink href="/financeiro"><Banknote aria-hidden /> Financeiro (números)</NavLink>
        </>
      )}
      <NavLink href="/minhas-participacoes"><CalendarCheck aria-hidden /> Minhas participações</NavLink>
      {ctx.activeOrg && <NavLink href="/profissionais"><Stethoscope aria-hidden /> Profissionais</NavLink>}
      {ctx.activeOrg && (ctx.roles.includes("medico") || ctx.roles.includes("secretaria") || isAdmin) && (
        <NavLink href="/catalogos"><LibraryBig aria-hidden /> Catálogos e convênios</NavLink>
      )}
      <NavLink href="/organizacoes"><Building2 aria-hidden /> Organizações</NavLink>
      {isAdmin && <NavLink href="/configuracoes"><Settings aria-hidden /> Configurações</NavLink>}
      <NavLink href="/conta"><UserRound aria-hidden /> Minha conta</NavLink>
    </nav>
  );
}

function OrgBlock({ ctx }: { ctx: AppContext }) {
  if (!ctx.activeOrg) {
    return <p className="text-sm text-rail-muted">Nenhuma organização ativa</p>;
  }
  return (
    <div className="grid gap-2">
      <div>
        <p className="text-xs text-rail-muted">Organização ativa</p>
        <p className="font-semibold leading-snug text-white">{ctx.activeOrg.organization.name}</p>
        {ctx.roles.length > 0 && <p className="text-xs text-rail-foreground/80">{rolesLabel(ctx.roles)}</p>}
      </div>
      {ctx.memberships.length > 1 && (
        <ActionForm action={switchOrganization} submitLabel="Trocar" size="sm" variant="secondary" inline className="w-full [&>div]:shrink-0">
          <label htmlFor="org-switch" className="sr-only">Trocar de organização</label>
          <Select
            id="org-switch"
            name="organization_id"
            defaultValue={ctx.activeOrg.organization_id}
            className="h-8 min-w-0 flex-1 border-white/15 bg-white/8 px-2 text-sm text-white [&>option]:text-foreground"
          >
            {ctx.memberships.map((m) => (
              <option key={m.organization_id} value={m.organization_id}>{m.organization.name}</option>
            ))}
          </Select>
        </ActionForm>
      )}
    </div>
  );
}

function UserBlock({ ctx }: { ctx: AppContext }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-4">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-white">{ctx.profile.full_name ?? "Sem nome"}</p>
        <p className="truncate text-xs text-rail-muted">{ctx.email}</p>
      </div>
      <form action="/auth/sair" method="post">
        <button
          type="submit"
          className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-rail-foreground/85 hover:bg-white/8 hover:text-white"
        >
          <LogOut className="size-4" aria-hidden /> Sair
        </button>
      </form>
    </div>
  );
}

/**
 * Barra lateral em verde de campo cirúrgico no desktop; no celular vira uma barra
 * no topo com menu recolhível (funciona sem JavaScript).
 */
export function AppSidebar({ ctx, unread = 0 }: { ctx: AppContext; unread?: number }) {
  return (
    <>
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-8 overflow-y-auto bg-rail px-4 py-6 text-rail-foreground lg:flex">
        <BrandName className="px-2 text-lg text-white" />
        <div className="px-2"><OrgBlock ctx={ctx} /></div>
        <Nav ctx={ctx} unread={unread} />
        <div className="mt-auto px-2"><UserBlock ctx={ctx} /></div>
      </aside>

      <details className="group sticky top-0 z-20 bg-rail text-rail-foreground lg:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 [&::-webkit-details-marker]:hidden">
          <BrandName className="text-white" />
          <span className="flex items-center gap-2 text-sm">
            <span className="max-w-40 truncate text-rail-foreground/85">{ctx.activeOrg?.organization.name}</span>
            <span aria-hidden className="grid size-8 place-items-center rounded-md bg-white/10 text-white">
              <span className="group-open:hidden">☰</span>
              <span className="hidden group-open:inline">✕</span>
            </span>
            <span className="sr-only">Menu</span>
          </span>
        </summary>
        <div className="grid gap-6 border-t border-white/10 px-4 py-5">
          <OrgBlock ctx={ctx} />
          <Nav ctx={ctx} unread={unread} />
          <UserBlock ctx={ctx} />
        </div>
      </details>
    </>
  );
}
