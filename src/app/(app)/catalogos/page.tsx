import Link from "next/link";
import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { canManageProfessionals } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { createHospital, createPayer, createPayerPlan, createProcedure, setHospitalActive, setPayerPlanActive, setProcedureActive } from "./actions";

export const metadata: Metadata = { title: "Hospitais, procedimentos e convênios" };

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

type Payer = {
  id: string;
  organization_id: string | null;
  name: string;
  ans_code: string | null;
  active: boolean;
  is_synthetic: boolean;
  plans: { id: string; organization_id: string | null; name: string; active: boolean }[];
};

export default async function CatalogosPage() {
  const ctx = await requireOrg("/catalogos");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const [canManage, { data: hData }, { data: pData }, { data: specData }, { data: payData }, { data: tussData }] = await Promise.all([
    canManageProfessionals(ctx, supabase),
    supabase.from("hospitals").select("id, organization_id, name, unit, city, state, cnes, active, is_synthetic").or(`organization_id.is.null,organization_id.eq.${orgId}`).order("name"),
    supabase
      .from("procedures")
      .select("id, organization_id, code, description, active, catalog:procedure_catalogs!inner(source, name), specialty:specialties(name)")
      .in("catalog.source", ["propria", "amostra"])
      .or(`organization_id.is.null,organization_id.eq.${orgId}`)
      .order("description")
      .limit(500),
    supabase.from("specialties").select("id, name").eq("active", true).eq("kind", "especialidade").order("name"),
    supabase
      .from("payers")
      .select("id, organization_id, name, ans_code, active, is_synthetic, plans:payer_plans(id, organization_id, name, active)")
      .or(`organization_id.is.null,organization_id.eq.${orgId}`)
      .eq("active", true)
      .order("name"),
    supabase.from("procedure_reviews").select("id, replaces_procedure_id").eq("organization_id", orgId),
  ]);
  const payers = ((payData as unknown as Payer[] | null) ?? []).map((p) => ({
    ...p,
    plans: p.plans.filter((pl) => !pl.organization_id || pl.organization_id === orgId).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  }));
  const reviewedCount = ((tussData as { id: string }[] | null) ?? []).length;
  const hospitals = (hData as Hospital[] | null) ?? [];
  const procedures = (pData as unknown as Procedure[] | null) ?? [];
  const own = procedures.filter((p) => p.organization_id);
  const shared = procedures.filter((p) => !p.organization_id);
  const specialties = (specData as { id: string; name: string }[] | null) ?? [];
  const go = specialties.find((s) => s.name === "Ginecologia e Obstetrícia")?.id ?? "";

  return (
    <div className="grid gap-8">
      <PageHeader
        title="Hospitais, procedimentos e convênios"
        description="Catálogo compartilhado, mais o que a sua organização cadastrar. O que é da organização só ela vê."
      />

      <section aria-labelledby="tuss">
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
            <div className="grid gap-1">
              <CardTitle id="tuss">Códigos TUSS</CardTitle>
              <CardDescription>
                A tabela TUSS da ANS está disponível na escolha de procedimentos. A médica confere os códigos dos procedimentos que faz
                {reviewedCount ? `: ${reviewedCount} ${reviewedCount === 1 ? "conferido" : "conferidos"} até agora.` : "."}
              </CardDescription>
            </div>
            <Button asChild variant={reviewedCount ? "outline" : "default"}>
              <Link href="/catalogos/tuss">Conferência TUSS</Link>
            </Button>
          </CardHeader>
        </Card>
      </section>

      <section aria-labelledby="conv" className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader>
            <CardTitle id="conv">Operadoras e planos</CardTitle>
            <CardDescription>
              Bradesco Saúde, Care Plus e Omint vêm no catálogo, com registro ANS. Cadastre os planos exatos que aparecem nas carteirinhas; os planos da organização só ela vê.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-md border">
              {payers.map((p) => (
                <li key={p.id} className="grid gap-2 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">{p.name}</p>
                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                      {p.ans_code && <span className="tabular">ANS {p.ans_code}</span>}
                      {p.organization_id && <Badge variant="success">Da organização</Badge>}
                    </span>
                  </div>
                  <ul className="flex flex-wrap gap-1.5">
                    {p.plans.map((pl) => (
                      <li key={pl.id} className={cn("flex items-center gap-1 rounded-md border px-2 py-1 text-sm", !pl.active && "opacity-60")}>
                        {pl.name}
                        {canManage && pl.organization_id && (
                          <ActionForm action={setPayerPlanActive} submitLabel={pl.active ? "Inativar" : "Reativar"} size="sm" variant="ghost" inline>
                            <input type="hidden" name="id" value={pl.id} />
                            <input type="hidden" name="active" value={pl.active ? "false" : "true"} />
                          </ActionForm>
                        )}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {canManage && (
          <div className="grid content-start gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Cadastrar plano</CardTitle>
                <CardDescription>Nome do plano como está na carteirinha.</CardDescription>
              </CardHeader>
              <CardContent>
                <ActionForm action={createPayerPlan} submitLabel="Cadastrar plano" resetOnSuccess>
                  <Field label="Operadora" htmlFor="pl-payer">
                    <Select id="pl-payer" name="payer_id" required defaultValue="">
                      <option value="" disabled>Escolha…</option>
                      {payers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Plano" htmlFor="pl-name"><Input id="pl-name" name="name" required maxLength={120} /></Field>
                </ActionForm>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Outra operadora</CardTitle>
                <CardDescription>Se a operadora não estiver na lista. Só a organização vê.</CardDescription>
              </CardHeader>
              <CardContent>
                <details>
                  <summary className="cursor-pointer text-sm font-semibold text-primary">Cadastrar operadora</summary>
                  <ActionForm action={createPayer} submitLabel="Cadastrar operadora" resetOnSuccess className="mt-4">
                    <Field label="Nome" htmlFor="py-name"><Input id="py-name" name="name" required maxLength={120} /></Field>
                    <Field label="Registro ANS (opcional)" htmlFor="py-ans" hint="6 dígitos."><Input id="py-ans" name="ans_code" inputMode="numeric" maxLength={6} className="tabular" /></Field>
                    <Field label="Primeiro plano" htmlFor="py-plan"><Input id="py-plan" name="plan" required maxLength={120} /></Field>
                  </ActionForm>
                </details>
              </CardContent>
            </Card>
          </div>
        )}
      </section>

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
              Procedimentos próprios e a amostra de Ginecologia (sem código). Os códigos oficiais vêm da tabela TUSS, na conferência da médica.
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
