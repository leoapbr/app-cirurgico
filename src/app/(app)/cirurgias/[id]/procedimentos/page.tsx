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
import { LATERALITIES, LATERALITY_LABEL, isOpen } from "@/lib/surgeries";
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

  const { data } = await b.supabase
    .from("procedures")
    .select("id, code, description, catalog:procedure_catalogs(source, name)")
    .eq("active", true)
    .or(`organization_id.is.null,organization_id.eq.${ctx.activeOrg.organization_id}`)
    .order("description")
    .limit(500);
  const catalog = ((data as unknown as CatalogProcedure[] | null) ?? []).sort(
    (a, b2) => SOURCE_ORDER[a.catalog?.source ?? "amostra"] - SOURCE_ORDER[b2.catalog?.source ?? "amostra"] || a.description.localeCompare(b2.description, "pt-BR"),
  );
  const groups = new Map<string, CatalogProcedure[]>();
  for (const p of catalog) {
    const label = p.catalog?.source === "propria" ? "Procedimentos próprios da organização" : (p.catalog?.name ?? "Catálogo");
    groups.set(label, [...(groups.get(label) ?? []), p]);
  }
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
              A amostra de Ginecologia ainda está sem código TUSS: os códigos oficiais entram com a tabela da ANS, depois de conferidos.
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
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <Star className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>
                Não achou? Cadastre um procedimento próprio em{" "}
                <Link href="/catalogos" className="font-semibold text-primary hover:underline">Hospitais e procedimentos</Link>.
              </span>
            </p>
          </CardContent>
        </Card>
      </div>
    </StepShell>
  );
}
