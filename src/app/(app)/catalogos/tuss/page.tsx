import Link from "next/link";
import type { Metadata } from "next";
import { CircleCheck, Search } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { TUSS_SUGGESTIONS, foldSearch } from "@/lib/authorizations";
import { formatDate } from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeSP, todaySP } from "@/lib/surgeries";
import { reviewTussCode, undoTussReview } from "../actions";

export const metadata: Metadata = { title: "Conferência TUSS" };

type Proc = { id: string; code: string | null; description: string; valid_to: string | null };
type Review = {
  id: string;
  procedure_id: string;
  replaces_procedure_id: string | null;
  note: string | null;
  reviewed_by: string | null;
  reviewed_at: string;
  procedure: Proc | null;
};

export default async function TussPage({ searchParams }: PageProps<"/catalogos/tuss">) {
  const sp = await searchParams;
  const ctx = await requireOrg("/catalogos/tuss");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const isDoctor = ctx.activeOrg.roles.includes("medico");
  const today = todaySP();
  const target = typeof sp.para === "string" && /^[0-9a-f-]{36}$/.test(sp.para) ? sp.para : "";
  const q = typeof sp.q === "string" ? foldSearch(sp.q) : [];
  const suggestedCodes = [...new Set(Object.values(TUSS_SUGGESTIONS).flat())];

  let search = supabase
    .from("procedures")
    .select("id, code, description, valid_to, catalog:procedure_catalogs!inner(source)")
    .eq("catalog.source", "tuss_ans")
    .eq("active", true)
    .or(`valid_to.is.null,valid_to.gte.${today}`)
    .order("code")
    .limit(30);
  for (const term of q) search = search.ilike("search_text", `%${term}%`);

  const [{ data: cat }, { data: sample }, { data: sug }, { data: rev }, { data: found }] = await Promise.all([
    supabase.from("procedure_catalogs").select("version, published_on, imported_at").eq("source", "tuss_ans").maybeSingle(),
    supabase
      .from("procedures")
      .select("id, code, description, valid_to, catalog:procedure_catalogs!inner(source)")
      .eq("catalog.source", "amostra")
      .order("description"),
    supabase
      .from("procedures")
      .select("id, code, description, valid_to, catalog:procedure_catalogs!inner(source)")
      .eq("catalog.source", "tuss_ans")
      .in("code", suggestedCodes),
    supabase
      .from("procedure_reviews")
      .select("id, procedure_id, replaces_procedure_id, note, reviewed_by, reviewed_at, procedure:procedures(id, code, description, valid_to)")
      .eq("organization_id", orgId)
      .order("reviewed_at", { ascending: false }),
    q.length ? search : Promise.resolve({ data: [] }),
  ]);
  const catalog = cat as { version: string; published_on: string | null; imported_at: string } | null;
  const samples = (sample as unknown as Proc[] | null) ?? [];
  const byCode = new Map(((sug as unknown as Proc[] | null) ?? []).map((p) => [p.code, p]));
  const reviews = (rev as unknown as Review[] | null) ?? [];
  const results = (found as unknown as Proc[] | null) ?? [];
  const reviewerIds = [...new Set(reviews.map((r) => r.reviewed_by).filter(Boolean))] as string[];
  const { data: people } = reviewerIds.length
    ? await supabase.from("profiles").select("id, full_name, email").in("id", reviewerIds)
    : { data: [] };
  const names = new Map(((people as { id: string; full_name: string | null; email: string }[] | null) ?? []).map((p) => [p.id, p.full_name ?? p.email]));
  const reviewOf = new Map(reviews.filter((r) => r.replaces_procedure_id).map((r) => [r.replaces_procedure_id, r]));
  const extra = reviews.filter((r) => !r.replaces_procedure_id);
  const reviewedCodes = new Set(reviews.map((r) => r.procedure_id));
  const targetSample = samples.find((s) => s.id === target);

  return (
    <div className="grid gap-6">
      <Link href="/catalogos" className="text-sm text-muted-foreground hover:underline">← Catálogos e convênios</Link>
      <PageHeader
        title="Conferência dos códigos TUSS"
        description="A médica confere qual código da tabela TUSS da ANS corresponde a cada procedimento que ela faz. Os conferidos aparecem primeiro na escolha de procedimentos da cirurgia, e o item da amostra sem código sai da lista."
      />

      {catalog ? (
        <p className="text-sm text-muted-foreground">
          Tabela TUSS 22 (procedimentos e eventos em saúde), versão <span className="tabular">{catalog.version}</span>
          {catalog.published_on && <>, consultada em <span className="tabular">{formatDate(catalog.published_on)}</span></>} na consulta pública da ANS.
          Só aparecem códigos vigentes.
        </p>
      ) : (
        <Alert variant="destructive">A tabela TUSS ainda não foi importada neste ambiente. A conferência fica disponível depois da importação.</Alert>
      )}
      {!isDoctor && (
        <Alert>Só médico da organização confere ou desfaz. Você vê a conferência para consulta.</Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Procedimentos mais feitos (amostra de Ginecologia)</CardTitle>
          <CardDescription>
            As sugestões vêm da própria tabela da ANS, pela descrição. A TUSS não tem código próprio para histerectomia ou endometriose por via robótica: os itens
            robóticos sugerem os códigos laparoscópicos, e quem decide é a médica.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y rounded-md border">
            {samples.map((s) => {
              const r = reviewOf.get(s.id);
              const options = (TUSS_SUGGESTIONS[s.description] ?? []).map((c) => byCode.get(c)).filter((p): p is Proc => Boolean(p));
              return (
                <li key={s.id} id={`a-${s.id}`} className="grid gap-3 px-4 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-semibold">{s.description}</p>
                    {r ? <Badge variant="success"><CircleCheck className="size-3.5" aria-hidden /> Conferido</Badge> : <Badge variant="outline">A conferir</Badge>}
                  </div>
                  {r?.procedure ? (
                    <div className="flex flex-wrap items-start justify-between gap-3 rounded-md bg-success-soft/60 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p><span className="tabular font-semibold">{r.procedure.code}</span> · {r.procedure.description}</p>
                        <p className="text-muted-foreground">
                          Conferido por {r.reviewed_by ? (names.get(r.reviewed_by) ?? "médico") : "médico"} em {formatDateTimeSP(r.reviewed_at)}
                          {r.note && ` · ${r.note}`}
                        </p>
                      </div>
                      {isDoctor && (
                        <ActionForm action={undoTussReview} submitLabel="Desfazer" size="sm" variant="ghost" inline>
                          <input type="hidden" name="id" value={r.id} />
                        </ActionForm>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      {options.length === 0 && <p className="text-sm text-muted-foreground">Sem sugestão automática. Use a busca.</p>}
                      {options.map((p) => (
                        <div key={p.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                          <p className="min-w-0"><span className="tabular font-semibold">{p.code}</span> · {p.description}</p>
                          {isDoctor && !reviewedCodes.has(p.id) && (
                            <ActionForm action={reviewTussCode} submitLabel="É este" size="sm" variant="outline" inline>
                              <input type="hidden" name="procedure_id" value={p.id} />
                              <input type="hidden" name="replaces_procedure_id" value={s.id} />
                            </ActionForm>
                          )}
                          {reviewedCodes.has(p.id) && <span className="text-xs text-muted-foreground">já conferido em outro item</span>}
                        </div>
                      ))}
                      {isDoctor && catalog && (
                        <Link href={`/catalogos/tuss?para=${s.id}#busca`} className="flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
                          <Search className="size-4" aria-hidden /> Outro código
                        </Link>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {catalog && (
        <Card id="busca">
          <CardHeader>
            <CardTitle>{targetSample ? `Buscar código para “${targetSample.description}”` : "Conferir outro código"}</CardTitle>
            <CardDescription>
              {targetSample
                ? "O código escolhido substitui o item da amostra na escolha de procedimentos."
                : "Para procedimentos fora da amostra: o código conferido passa a aparecer no grupo dos conferidos."}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <form method="get" action="/catalogos/tuss#busca" role="search" className="flex gap-2">
              {target && <input type="hidden" name="para" value={target} />}
              <Input name="q" aria-label="Código ou descrição" defaultValue={typeof sp.q === "string" ? sp.q : ""} maxLength={80} placeholder="Código ou palavras da descrição" />
              <Button type="submit" variant="outline">Buscar</Button>
            </form>
            {q.length > 0 &&
              (results.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum código vigente com esses termos.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {results.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-end justify-between gap-3 px-3 py-2.5 text-sm">
                      <p className="min-w-0 flex-1"><span className="tabular font-semibold">{p.code}</span> · {p.description}</p>
                      {reviewedCodes.has(p.id) ? (
                        <Badge variant="success">Conferido</Badge>
                      ) : (
                        isDoctor && (
                          <ActionForm action={reviewTussCode} submitLabel="Conferir" size="sm" variant="outline" inline className="flex-wrap items-end">
                            <input type="hidden" name="procedure_id" value={p.id} />
                            <input type="hidden" name="replaces_procedure_id" value={target} />
                            <Input name="note" aria-label="Nota (opcional)" placeholder="Nota (opcional)" maxLength={300} className="h-8 w-44" />
                          </ActionForm>
                        )
                      )}
                    </li>
                  ))}
                </ul>
              ))}
          </CardContent>
        </Card>
      )}

      {extra.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Outros códigos conferidos</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-md border">
              {extra.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p><span className="tabular font-semibold">{r.procedure?.code}</span> · {r.procedure?.description}</p>
                    <p className="text-muted-foreground">
                      {r.reviewed_by ? (names.get(r.reviewed_by) ?? "Médico") : "Médico"} · {formatDateTimeSP(r.reviewed_at)}
                      {r.note && ` · ${r.note}`}
                    </p>
                  </div>
                  {isDoctor && (
                    <ActionForm action={undoTussReview} submitLabel="Desfazer" size="sm" variant="ghost" inline>
                      <input type="hidden" name="id" value={r.id} />
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
