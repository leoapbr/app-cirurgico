import Link from "next/link";
import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { canManageProfessionals } from "@/lib/auth/permissions";
import {
  TEAM_ROLES,
  TEAM_ROLE_LABEL,
  sanitizeSearch,
  type Professional,
  type Specialty,
  type TeamRole,
} from "@/lib/professionals";
import { createClient } from "@/lib/supabase/server";
import { addMeToDirectory } from "./actions";
import { DirectoryTable } from "./directory-table";

export const metadata: Metadata = { title: "Profissionais" };

type Row = Pick<
  Professional,
  "id" | "full_name" | "email" | "phone" | "council_type" | "council_number" | "council_state" | "default_role" | "active" | "user_id"
> & { professional_specialties: { specialty_id: string }[] };

export default async function ProfissionaisPage({ searchParams }: PageProps<"/profissionais">) {
  const ctx = await requireOrg("/profissionais");
  const sp = await searchParams;
  const q = sanitizeSearch(sp.q);
  const role = TEAM_ROLES.includes(sp.funcao as TeamRole) ? (sp.funcao as TeamRole) : "";
  const specialty = typeof sp.especialidade === "string" && /^[0-9a-f-]{36}$/.test(sp.especialidade) ? sp.especialidade : "";
  const showInactive = sp.inativos === "1";

  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;

  let query = supabase
    .from("professionals")
    .select(
      `id, full_name, email, phone, council_type, council_number, council_state, default_role, active, user_id,
       professional_specialties(specialty_id)`,
    )
    .eq("organization_id", orgId)
    .order("full_name")
    .limit(200);
  if (!showInactive) query = query.eq("active", true);
  if (role) query = query.eq("default_role", role);
  if (specialty) {
    const { data: withSpecialty } = await supabase
      .from("professional_specialties")
      .select("professional_id")
      .eq("organization_id", orgId)
      .eq("specialty_id", specialty)
      .limit(1000);
    query = query.in("id", (withSpecialty ?? []).map((r) => r.professional_id as string));
  }
  if (q) query = query.or(`full_name.ilike.*${q}*,email.ilike.*${q}*,council_number.ilike.*${q}*`);

  const [{ data, error }, { data: specs }, { data: mine }, canManage] = await Promise.all([
    query,
    supabase.from("specialties").select("id, name, kind").eq("active", true).order("name"),
    supabase.from("professionals").select("id").eq("organization_id", orgId).eq("user_id", ctx.userId).maybeSingle(),
    canManageProfessionals(ctx, supabase),
  ]);
  const rows = (data as unknown as Row[] | null) ?? [];
  const specialties = (specs as Specialty[] | null) ?? [];
  const specName = new Map(specialties.map((s) => [s.id, s.name]));
  const filtered = Boolean(q || role || specialty || showInactive);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Profissionais"
        description={<>Quem trabalha com {ctx.activeOrg.organization.name} nas cirurgias. Cada organização vê só o próprio cadastro, mesmo quando a pessoa atua em várias.</>}
        action={
          canManage && (
            <Button asChild>
              <Link href="/profissionais/novo"><UserPlus aria-hidden /> Cadastrar profissional</Link>
            </Button>
          )
        }
      />

      <div>
        <div>
          <form className="grid gap-4 sm:grid-cols-[1fr_200px_220px_auto_auto] sm:items-end" role="search">
            <Field label="Buscar" htmlFor="q">
              <Input id="q" name="q" defaultValue={q} placeholder="Nome, e-mail ou número do registro" />
            </Field>
            <Field label="Função" htmlFor="funcao">
              <Select id="funcao" name="funcao" defaultValue={role}>
                <option value="">Todas</option>
                {TEAM_ROLES.map((r) => (
                  <option key={r} value={r}>{TEAM_ROLE_LABEL[r]}</option>
                ))}
              </Select>
            </Field>
            <Field label="Especialidade" htmlFor="especialidade">
              <Select id="especialidade" name="especialidade" defaultValue={specialty}>
                <option value="">Todas</option>
                {specialties.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
            </Field>
            <label className="flex h-10 items-center gap-2 text-sm">
              <input type="checkbox" name="inativos" value="1" defaultChecked={showInactive} /> Incluir inativos
            </label>
            <div className="flex gap-2">
              <Button type="submit" variant="outline">Filtrar</Button>
              {filtered && (
                <Button asChild variant="ghost">
                  <Link href="/profissionais">Limpar</Link>
                </Button>
              )}
            </div>
          </form>
        </div>
      </div>

      {error && <p className="text-sm text-destructive">Não foi possível carregar o diretório.</p>}

      {rows.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{filtered ? "Nenhum profissional encontrado" : "Nenhum profissional cadastrado"}</CardTitle>
            <CardDescription>
              {filtered
                ? "Ajuste a busca ou os filtros."
                : canManage
                  ? "Cadastre cirurgiões, anestesistas, instrumentadores, auxiliares e neonatologistas com quem a organização trabalha."
                  : "Quem cadastra profissionais é o médico, a secretária com delegação ou o administrador."}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-2">
          <DirectoryTable
            rows={rows.map((p) => ({
              ...p,
              specialties: p.professional_specialties.map((sp) => specName.get(sp.specialty_id)).filter((n): n is string => Boolean(n)),
            }))}
          />
          <p className="text-xs text-muted-foreground">
            {rows.length === 200 ? "Mostrando os 200 primeiros. Use a busca para refinar." : `${rows.length} ${rows.length === 1 ? "profissional" : "profissionais"}`}
          </p>
        </div>
      )}

      {!mine && (
        <Card>
          <CardHeader>
            <CardTitle>Você ainda não está no diretório</CardTitle>
            <CardDescription>
              Se você também atua nas cirurgias desta organização, entre no diretório. Seu cadastro fica ligado à sua conta e
              seus dados profissionais são editados em Minha conta.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={addMeToDirectory} submitLabel="Entrar no diretório" className="sm:grid-cols-[260px_auto] sm:items-end">
              <Field label="Sua função padrão" htmlFor="me-role">
                <Select id="me-role" name="default_role" defaultValue={ctx.roles.includes("medico") ? "cirurgiao_principal" : "outra"}>
                  {TEAM_ROLES.map((r) => (
                    <option key={r} value={r}>{TEAM_ROLE_LABEL[r]}</option>
                  ))}
                </Select>
              </Field>
            </ActionForm>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
