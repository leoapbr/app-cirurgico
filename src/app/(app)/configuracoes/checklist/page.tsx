import Link from "next/link";
import type { Metadata } from "next";
import { Bot } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { CHECK_KIND_HINT, RESPONSIBLE_ROLE_LABEL, type TemplateItem } from "@/lib/checklist";
import { createClient } from "@/lib/supabase/server";
import { saveTemplateItem, setTemplateItemActive } from "./actions";

export const metadata: Metadata = { title: "Modelo do checklist" };

type Option = { id: string; label: string };

export default async function ChecklistTemplatePage() {
  const ctx = await requireOrg("/configuracoes/checklist");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const canEdit = ctx.activeOrg.roles.includes("medico") || ctx.activeOrg.roles.includes("admin");

  const [{ data: rows }, { data: specs }, { data: own }, { data: reviewed }, { data: sample }] = await Promise.all([
    supabase
      .from("checklist_template_items")
      .select("id, check_kind, title, responsible_role, due_days_before, position, active, specialty_id, procedure_id")
      .eq("organization_id", orgId)
      .order("active", { ascending: false })
      .order("position")
      .order("created_at"),
    supabase.from("specialties").select("id, name").eq("active", true).order("name"),
    supabase.from("procedures").select("id, code, description").eq("organization_id", orgId).eq("active", true).order("description").limit(200),
    supabase.from("procedure_reviews").select("procedure:procedures(id, code, description)").eq("organization_id", orgId).limit(200),
    supabase
      .from("procedures")
      .select("id, code, description, catalog:procedure_catalogs!inner(source)")
      .eq("catalog.source", "amostra")
      .eq("active", true)
      .order("description"),
  ]);
  const items = (rows as TemplateItem[] | null) ?? [];
  const specialties: Option[] = ((specs as { id: string; name: string }[] | null) ?? []).map((s) => ({ id: s.id, label: s.name }));
  type P = { id: string; code: string | null; description: string };
  const label = (p: P) => (p.code ? `${p.code} · ${p.description}` : p.description);
  const seen = new Set<string>();
  const procedures: Option[] = [
    ...((own as P[] | null) ?? []),
    ...(((reviewed as unknown as { procedure: P | null }[] | null) ?? []).map((r) => r.procedure).filter(Boolean) as P[]),
    ...((sample as unknown as P[] | null) ?? []),
  ]
    .filter((p) => !seen.has(p.id) && seen.add(p.id))
    .map((p) => ({ id: p.id, label: label(p) }));
  const nameOf = (list: Option[], id: string | null) => (id ? (list.find((o) => o.id === id)?.label ?? "item fora da lista") : null);

  return (
    <div className="grid gap-6">
      <Link href="/" className="text-sm text-muted-foreground hover:underline">← Início</Link>
      <PageHeader
        title="Modelo do checklist pré-operatório"
        description="Os itens que toda cirurgia da organização recebe ao ser agendada, com o papel responsável e o prazo em dias antes da cirurgia. Mudanças valem para os checklists criados daqui em diante; numa cirurgia já agendada, use “Trazer itens novos do modelo”."
      />
      {!canEdit && <Alert>Só médico ou administrador altera o modelo. Você vê para consulta.</Alert>}

      <Card>
        <CardHeader>
          <CardTitle>Itens</CardTitle>
          <CardDescription>
            Os itens com <Bot className="inline size-3.5 align-[-2px]" aria-label="robô" /> se conferem sozinhos na cirurgia. Itens desativados não entram em cirurgias novas.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y border-t">
            {items.map((t) => {
              const scope = [nameOf(specialties, t.specialty_id), nameOf(procedures, t.procedure_id)].filter(Boolean).join(" · ");
              return (
                <li key={t.id} className="grid gap-2 px-6 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={t.active ? "font-semibold" : "font-semibold text-muted-foreground line-through"}>
                        {t.title}
                        {t.check_kind !== "manual" && <Bot className="ml-1.5 inline size-4 align-[-3px] text-primary" aria-label="automático" />}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {RESPONSIBLE_ROLE_LABEL[t.responsible_role]} ·{" "}
                        {t.due_days_before === 0 ? "no dia da cirurgia" : `${t.due_days_before} ${t.due_days_before === 1 ? "dia" : "dias"} antes`}
                        {scope && ` · só para ${scope}`}
                      </p>
                      {t.check_kind !== "manual" && <p className="text-sm text-muted-foreground">{CHECK_KIND_HINT[t.check_kind].text}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      {!t.active && <Badge variant="outline">Desativado</Badge>}
                      {canEdit && (
                        <ActionForm action={setTemplateItemActive} submitLabel={t.active ? "Desativar" : "Reativar"} size="sm" variant="ghost" inline>
                          <input type="hidden" name="id" value={t.id} />
                          <input type="hidden" name="active" value={t.active ? "0" : "1"} />
                        </ActionForm>
                      )}
                    </div>
                  </div>
                  {canEdit && (
                    <details>
                      <summary className="cursor-pointer text-sm font-semibold text-muted-foreground hover:text-foreground">Editar</summary>
                      <TemplateForm item={t} specialties={specialties} procedures={procedures} />
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>Novo item</CardTitle>
            <CardDescription>Itens novos são sempre marcados à mão. Ex.: “Jejum confirmado com a paciente”, “Material especial reservado”.</CardDescription>
          </CardHeader>
          <CardContent>
            <TemplateForm specialties={specialties} procedures={procedures} nextPosition={(items.at(-1)?.position ?? 0) + 10} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function TemplateForm({
  item,
  specialties,
  procedures,
  nextPosition = 0,
}: {
  item?: TemplateItem;
  specialties: Option[];
  procedures: Option[];
  nextPosition?: number;
}) {
  const k = item?.id ?? "novo";
  return (
    <ActionForm action={saveTemplateItem} submitLabel={item ? "Salvar item" : "Incluir no modelo"} pendingLabel="Salvando…" className="mt-3 gap-3">
      {item && <input type="hidden" name="id" value={item.id} />}
      <Field label="Item" htmlFor={`t-title-${k}`}>
        <Input id={`t-title-${k}`} name="title" maxLength={160} required defaultValue={item?.title ?? ""} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Responsável" htmlFor={`t-role-${k}`}>
          <Select id={`t-role-${k}`} name="responsible_role" defaultValue={item?.responsible_role ?? "secretaria"}>
            <option value="secretaria">Secretária</option>
            <option value="medico">Médico</option>
          </Select>
        </Field>
        <Field label="Prazo (dias antes)" htmlFor={`t-days-${k}`} hint="0 = no dia da cirurgia.">
          <Input id={`t-days-${k}`} name="due_days_before" type="number" min={0} max={90} required defaultValue={item?.due_days_before ?? 3} />
        </Field>
        <Field label="Ordem" htmlFor={`t-pos-${k}`} hint="Menor aparece antes.">
          <Input id={`t-pos-${k}`} name="position" type="number" min={0} max={999} defaultValue={item?.position ?? nextPosition} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Só para a especialidade (opcional)" htmlFor={`t-spec-${k}`}>
          <Select id={`t-spec-${k}`} name="specialty_id" defaultValue={item?.specialty_id ?? ""}>
            <option value="">Todas</option>
            {specialties.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        </Field>
        <Field label="Só com o procedimento (opcional)" htmlFor={`t-proc-${k}`} hint="Próprios, conferidos na TUSS e da amostra.">
          <Select id={`t-proc-${k}`} name="procedure_id" defaultValue={item?.procedure_id ?? ""}>
            <option value="">Todos</option>
            {item?.procedure_id && !procedures.some((o) => o.id === item.procedure_id) && <option value={item.procedure_id}>Procedimento atual</option>}
            {procedures.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        </Field>
      </div>
    </ActionForm>
  );
}
