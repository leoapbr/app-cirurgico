import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { canManageProfessionals } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { createHospital, createProcedure, setHospitalActive, setProcedureActive } from "./actions";

export const metadata: Metadata = { title: "Hospitais e procedimentos" };

type Hospital = { id: string; organization_id: string | null; name: string; unit: string | null; city: string | null; state: string | null; cnes: string | null; active: boolean; is_synthetic: boolean };
type Procedure = {
  id: string;
  organization_id: string | null;
  code: string | null;
  description: string;
  active: boolean;
  catalog: { source: string; name: string } | null;
  specialty: { name: string } | null;
};

export default async function CatalogosPage() {
  const ctx = await requireOrg("/catalogos");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const [canManage, { data: hData }, { data: pData }, { data: specData }] = await Promise.all([
    canManageProfessionals(ctx, supabase),
    supabase.from("hospitals").select("id, organization_id, name, unit, city, state, cnes, active, is_synthetic").or(`organization_id.is.null,organization_id.eq.${orgId}`).order("name"),
    supabase
      .from("procedures")
      .select("id, organization_id, code, description, active, catalog:procedure_catalogs(source, name), specialty:specialties(name)")
      .or(`organization_id.is.null,organization_id.eq.${orgId}`)
      .order("description")
      .limit(500),
    supabase.from("specialties").select("id, name").eq("active", true).eq("kind", "especialidade").order("name"),
  ]);
  const hospitals = (hData as Hospital[] | null) ?? [];
  const procedures = (pData as unknown as Procedure[] | null) ?? [];
  const own = procedures.filter((p) => p.organization_id);
  const shared = procedures.filter((p) => !p.organization_id);
  const specialties = (specData as { id: string; name: string }[] | null) ?? [];
  const go = specialties.find((s) => s.name === "Ginecologia e Obstetrícia")?.id ?? "";

  return (
    <div className="grid gap-8">
      <PageHeader
        title="Hospitais e procedimentos"
        description="Catálogo de demonstração compartilhado, mais o que a sua organização cadastrar. O que é da organização só ela vê."
      />

      <section aria-labelledby="hosp" className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader>
            <CardTitle id="hosp">Hospitais</CardTitle>
            <CardDescription>Inativar tira o hospital das novas cirurgias; as que já usam continuam com ele.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-md border">
              {hospitals.map((h) => (
                <li key={h.id} className={cn("flex flex-wrap items-center justify-between gap-2 px-4 py-3", !h.active && "opacity-70")}>
                  <div className="min-w-0">
                    <p className="font-semibold">{h.name}{h.unit ? ` · ${h.unit}` : ""}</p>
                    <p className="text-sm text-muted-foreground">
                      {[h.city && `${h.city}${h.state ? `/${h.state}` : ""}`, h.cnes && `CNES ${h.cnes}`].filter(Boolean).join(" · ") || "Sem endereço"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {h.organization_id ? (
                      h.active ? <Badge variant="success">Da organização</Badge> : <Badge variant="outline">Inativo</Badge>
                    ) : (
                      <Badge variant="secondary">Demonstração</Badge>
                    )}
                    {canManage && h.organization_id && (
                      <ActionForm action={setHospitalActive} submitLabel={h.active ? "Inativar" : "Reativar"} size="sm" variant="ghost" inline>
                        <input type="hidden" name="id" value={h.id} />
                        <input type="hidden" name="active" value={h.active ? "false" : "true"} />
                      </ActionForm>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {canManage && (
          <Card className="content-start">
            <CardHeader>
              <CardTitle>Cadastrar hospital</CardTitle>
              <CardDescription>Só o necessário para a agenda e para avisar a equipe.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={createHospital} submitLabel="Cadastrar hospital" resetOnSuccess>
                <Field label="Nome" htmlFor="h-name"><Input id="h-name" name="name" required maxLength={120} /></Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Unidade (opcional)" htmlFor="h-unit"><Input id="h-unit" name="unit" maxLength={80} placeholder="Ex.: Unidade Centro" /></Field>
                  <Field label="CNES (opcional)" htmlFor="h-cnes"><Input id="h-cnes" name="cnes" inputMode="numeric" maxLength={7} className="tabular" /></Field>
                  <Field label="Cidade" htmlFor="h-city"><Input id="h-city" name="city" maxLength={80} /></Field>
                  <Field label="UF" htmlFor="h-state"><Input id="h-state" name="state" maxLength={2} className="uppercase" /></Field>
                </div>
                <Field label="Endereço (opcional)" htmlFor="h-address"><Input id="h-address" name="address" maxLength={200} /></Field>
                <Field label="Telefone do centro cirúrgico (opcional)" htmlFor="h-phone"><Input id="h-phone" name="phone" inputMode="tel" maxLength={20} /></Field>
              </ActionForm>
            </CardContent>
          </Card>
        )}
      </section>

      <section aria-labelledby="proc" className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader>
            <CardTitle id="proc">Procedimentos</CardTitle>
            <CardDescription>
              A amostra de Ginecologia está sem código TUSS de propósito: os códigos oficiais entram com a tabela da ANS, conferidos pela médica.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="grid gap-2">
              <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-primary">Próprios da organização</h3>
              {own.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum ainda.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {own.map((p) => (
                    <li key={p.id} className={cn("flex flex-wrap items-center justify-between gap-2 px-4 py-2.5", !p.active && "opacity-70")}>
                      <div className="min-w-0">
                        <p className="font-medium">{p.description}</p>
                        <p className="text-sm text-muted-foreground">{p.code ? <span className="tabular">{p.code}</span> : "Sem código"}{p.specialty ? ` · ${p.specialty.name}` : ""}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {!p.active && <Badge variant="outline">Inativo</Badge>}
                        {canManage && (
                          <ActionForm action={setProcedureActive} submitLabel={p.active ? "Inativar" : "Reativar"} size="sm" variant="ghost" inline>
                            <input type="hidden" name="id" value={p.id} />
                            <input type="hidden" name="active" value={p.active ? "false" : "true"} />
                          </ActionForm>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="grid gap-2">
              <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">{shared[0]?.catalog?.name ?? "Catálogo compartilhado"}</h3>
              <ul className="grid gap-1 text-sm sm:grid-cols-2">
                {shared.map((p) => <li key={p.id} className="rounded-md bg-muted/50 px-3 py-1.5">{p.code ? `${p.code} · ` : ""}{p.description}</li>)}
              </ul>
            </div>
          </CardContent>
        </Card>
        {canManage && (
          <Card className="content-start">
            <CardHeader>
              <CardTitle>Cadastrar procedimento próprio</CardTitle>
              <CardDescription>Para procedimento sem código TUSS ou com código interno. Na cirurgia ele aparece com o selo “Próprio”, porque a operadora pode não aceitar.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={createProcedure} submitLabel="Cadastrar procedimento" resetOnSuccess>
                <Field label="Descrição" htmlFor="p-desc"><Input id="p-desc" name="description" required maxLength={300} /></Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Código interno (opcional)" htmlFor="p-code"><Input id="p-code" name="code" maxLength={20} className="tabular" /></Field>
                  <Field label="Especialidade" htmlFor="p-spec">
                    <Select id="p-spec" name="specialty_id" defaultValue={go}>
                      <option value="">Não informada</option>
                      {specialties.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                  </Field>
                </div>
              </ActionForm>
            </CardContent>
          </Card>
        )}
      </section>
    </div>
  );
}
