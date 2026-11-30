import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Star } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { foldSearch } from "@/lib/authorizations";
import { LATERALITIES, LATERALITY_LABEL, isOpen, todaySP } from "@/lib/surgeries";
import { addSurgeryProcedure, removeSurgeryProcedure, setPrimaryProcedure, updateSurgeryProcedure } from "../../actions";
import { loadSurgery } from "../../data";
import { StepShell } from "../../surgery-ui";

export const metadata: Metadata = { title: "Procedimentos" };

type CatalogProcedure = {
  id: string;
  code: string | null;
  description: string;
  catalog: { source: "tuss_ans" | "propria" | "amostra"; name: string } | null;
};

const SOURCE_ORDER = { propria: 0, tuss_ans: 1, amostra: 2 } as const;

export default async function ProcedimentosPage({ params, searchParams }: PageProps<"/cirurgias/[id]/procedimentos">) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(`/cirurgias/${id}/procedimentos`);
  const b = await loadSurgery(ctx, id);
  if (!b.canWrite || !isOpen(b.surgery.status)) redirect(`/cirurgias/${id}`);

  const orgId = ctx.activeOrg.organization_id;
  const today = todaySP();
  const q = typeof sp.q === "string" ? foldSearch(sp.q) : [];
  let tussQuery = b.supabase
    .from("procedures")
    .select("id, code, description, catalog:procedure_catalogs!inner(source, name)")
    .eq("active", true)
    .eq("catalog.source", "tuss_ans")
    .or(`valid_to.is.null,valid_to.gte.${today}`)
    .order("code")
    .limit(30);
  for (const term of q) tussQuery = tussQuery.ilike("search_text", `%${term}%`);
  const [{ data }, { data: revData }, { data: found }] = await Promise.all([
    b.supabase
      .from("procedures")
      .select("id, code, description, catalog:procedure_catalogs!inner(source, name)")
      .eq("active", true)
      .in("catalog.source", ["propria", "amostra"])
      .or(`organization_id.is.null,organization_id.eq.${orgId}`)
      .order("description")
      .limit(500),
    b.supabase
      .from("procedure_reviews")
      .select("replaces_procedure_id, procedure:procedures(id, code, description, active, valid_to, catalog:procedure_catalogs(source, name))")
      .eq("organization_id", orgId),
    q.length ? tussQuery : Promise.resolve({ data: [] }),
  ]);
  const reviews = (revData as unknown as { replaces_procedure_id: string | null; procedure: (CatalogProcedure & { active: boolean; valid_to: string | null }) | null }[] | null) ?? [];
  const replaced = new Set(reviews.map((r) => r.replaces_procedure_id).filter(Boolean));
  const reviewed = reviews
    .map((r) => r.procedure)
    .filter((p): p is CatalogProcedure & { active: boolean; valid_to: string | null } => Boolean(p && p.active && (!p.valid_to || p.valid_to >= today)))
    .sort((a, b2) => a.description.localeCompare(b2.description, "pt-BR"));
  const catalog = ((data as unknown as CatalogProcedure[] | null) ?? [])
    .filter((p) => !replaced.has(p.id))
    .sort(
      (a, b2) => SOURCE_ORDER[a.catalog?.source ?? "amostra"] - SOURCE_ORDER[b2.catalog?.source ?? "amostra"] || a.description.localeCompare(b2.description, "pt-BR"),
    );
  const groups = new Map<string, CatalogProcedure[]>();
  if (reviewed.length) groups.set("TUSS conferidos pela médica", reviewed);
  for (const p of catalog) {
    const label = p.catalog?.source === "propria" ? "Procedimentos próprios da organização" : (p.catalog?.name ?? "Catálogo");
    groups.set(label, [...(groups.get(label) ?? []), p]);
  }
  const results = (found as unknown as CatalogProcedure[] | null) ?? [];
  const draft = b.surgery.status === "rascunho";
  const surgeryId = b.surgery.id;

  return (
    <StepShell b={b} current="procedimentos">
      {sp.nova === "1" && <Alert variant="success">Rascunho criado com o código {b.surgery.code}. Agora, os procedimentos.</Alert>}
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader>
            <CardTitle>Procedimentos da cirurgia</CardTitle>
            <CardDescription>
              O primeiro incluído é o principal. A cirurgia guarda o código e a descrição como estavam no catálogo no momento da inclusão.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {b.procedures.length === 0 ? (
              <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nenhum procedimento ainda. Inclua ao menos um para poder agendar.
              </p>
            ) : (
              <ul className="divide-y rounded-md border">
                {b.procedures.map((p) => (
                  <li key={p.id} className="grid gap-3 px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold">{p.description}</p>
                        <p className="text-sm text-muted-foreground">
                          {p.code ? <span className="tabular">{p.code}</span> : "Sem código"} · {p.catalog_label}
                        </p>
                      </div>
                      {p.is_primary ? (
                        <Badge variant="success">Principal</Badge>
                      ) : (
                        <ActionForm action={setPrimaryProcedure} submitLabel="Tornar principal" size="sm" variant="ghost" inline>
                          <input type="hidden" name="item_id" value={p.id} />
                          <input type="hidden" name="surgery_id" value={surgeryId} />
                        </ActionForm>
                      )}
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                      <ActionForm action={updateSurgeryProcedure} submitLabel="Salvar" size="sm" variant="outline" inline className="flex-wrap items-end">
                        <input type="hidden" name="item_id" value={p.id} />
                        <input type="hidden" name="surgery_id" value={surgeryId} />
                        <label className="grid gap-1 text-xs text-muted-foreground">
                          Quantidade
                          <Input name="quantity" type="number" min={1} max={99} defaultValue={p.quantity} className="h-8 w-20" />
                        </label>
                        <label className="grid gap-1 text-xs text-muted-foreground">
                          Lateralidade
                          <Select name="laterality" defaultValue={p.laterality} className="h-8 w-40 py-1">
                            {LATERALITIES.map((l) => (
                              <option key={l} value={l}>{LATERALITY_LABEL[l]}</option>
                            ))}
                          </Select>
                        </label>
                      </ActionForm>
                      {!(b.surgery.status === "agendada" && b.procedures.length === 1) && (
                        <ActionForm action={removeSurgeryProcedure} submitLabel="Remover" size="sm" variant="ghost" inline>
                          <input type="hidden" name="item_id" value={p.id} />
                          <input type="hidden" name="surgery_id" value={surgeryId} />
                        </ActionForm>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              {draft && b.procedures.length === 0 ? (
                <Button disabled>Seguir para hospital e horário</Button>
              ) : draft ? (
                <Button asChild>
                  <Link href={`/cirurgias/${surgeryId}/local`}>Seguir para hospital e horário</Link>
                </Button>
              ) : (
                <Button asChild variant="outline">
                  <Link href={`/cirurgias/${surgeryId}`}>Voltar para a cirurgia</Link>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="content-start">
          <CardHeader>
            <CardTitle>Incluir procedimento</CardTitle>
            <CardDescription>
              Primeiro, os códigos TUSS que a médica conferiu. Para outro código, busque na tabela TUSS da ANS abaixo.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <ActionForm action={addSurgeryProcedure} submitLabel="Incluir" resetOnSuccess>
              <input type="hidden" name="surgery_id" value={surgeryId} />
              <Field label="Procedimento" htmlFor="procedure_id">
                <Select id="procedure_id" name="procedure_id" required defaultValue="">
                  <option value="" disabled>Escolha…</option>
                  {[...groups.entries()].map(([label, items]) => (
                    <optgroup key={label} label={label}>
                      {items.map((p) => (
                        <option key={p.id} value={p.id}>{p.code ? `${p.code} · ` : ""}{p.description}</option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              </Field>
              <div className="grid grid-cols-[96px_1fr] gap-3">
                <Field label="Quantidade" htmlFor="quantity">
                  <Input id="quantity" name="quantity" type="number" min={1} max={99} defaultValue={1} />
                </Field>
                <Field label="Lateralidade" htmlFor="laterality">
                  <Select id="laterality" name="laterality" defaultValue="nao_se_aplica">
                    {LATERALITIES.map((l) => (
                      <option key={l} value={l}>{LATERALITY_LABEL[l]}</option>
                    ))}
                  </Select>
                </Field>
              </div>
            </ActionForm>
            <form method="get" className="grid gap-2 border-t pt-4" role="search">
              <Field label="Buscar na tabela TUSS (ANS)" htmlFor="tuss-q" hint="Código ou palavras da descrição, sem precisar de acento.">
                <div className="flex gap-2">
                  <Input id="tuss-q" name="q" defaultValue={typeof sp.q === "string" ? sp.q : ""} maxLength={80} placeholder="Ex.: histerectomia laparoscópica" />
                  <Button type="submit" variant="outline">Buscar</Button>
                </div>
              </Field>
            </form>
            {q.length > 0 && (
              results.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum código vigente com esses termos.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {results.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0 text-sm">
                        <p className="tabular font-semibold">{p.code}</p>
                        <p>{p.description}</p>
                      </div>
                      <ActionForm action={addSurgeryProcedure} submitLabel="Incluir" size="sm" variant="outline" inline>
                        <input type="hidden" name="surgery_id" value={surgeryId} />
                        <input type="hidden" name="procedure_id" value={p.id} />
                        <input type="hidden" name="quantity" value="1" />
                        <input type="hidden" name="laterality" value="nao_se_aplica" />
                      </ActionForm>
                    </li>
                  ))}
                  {results.length === 30 && <li className="px-3 py-2 text-xs text-muted-foreground">Mostrando os 30 primeiros. Refine a busca.</li>}
                </ul>
              )
            )}
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <Star className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>
                Não achou? Cadastre um procedimento próprio em{" "}
                <Link href="/catalogos" className="font-semibold text-primary hover:underline">Catálogos e convênios</Link>.
              </span>
            </p>
          </CardContent>
        </Card>
      </div>
    </StepShell>
  );
}
