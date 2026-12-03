import Link from "next/link";
import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { ruleValueLabel, type HonorariumRule } from "@/lib/finance";
import { formatDate } from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { todaySP } from "@/lib/surgeries";
import { TEAM_ROLES, TEAM_ROLE_LABEL, type TeamRole } from "@/lib/team";
import { saveRule, setRuleActive } from "./actions";

export const metadata: Metadata = { title: "Regras de honorários" };

type Option = { id: string; label: string };

export default async function HonorariumRulesPage() {
  const ctx = await requireOrg("/configuracoes/honorarios");
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const roles = ctx.activeOrg.roles;
  const isAdmin = roles.includes("admin");
  const isDoctor = roles.includes("medico");
  // O banco ainda exige verificação em duas etapas do admin.
  const adminCanEdit = isAdmin && ctx.aal === "aal2";

  const [{ data: rows }, { data: doctorRows }, { data: profRows }, { data: own }, { data: reviewed }] = await Promise.all([
    supabase
      .from("honorarium_rules")
      .select("id, doctor_id, role, professional_id, procedure_id, kind, value, valid_from, valid_to, active, note")
      .eq("organization_id", orgId)
      .order("active", { ascending: false })
      .order("valid_from", { ascending: false })
      .order("created_at"),
    supabase
      .from("memberships")
      .select("user_id, profile:profiles!memberships_user_id_fkey(full_name, email)")
      .eq("organization_id", orgId)
      .eq("status", "ativo")
      .contains("roles", ["medico"]),
    supabase.from("professionals").select("id, full_name").eq("organization_id", orgId).eq("active", true).order("full_name").limit(500),
    supabase.from("procedures").select("id, code, description").eq("organization_id", orgId).eq("active", true).order("description").limit(300),
    supabase.from("procedure_reviews").select("procedure:procedures(id, code, description)").eq("organization_id", orgId).limit(300),
  ]);
  const rules = (rows as HonorariumRule[] | null) ?? [];
  const doctors: Option[] = ((doctorRows as unknown as { user_id: string; profile: { full_name: string | null; email: string } | null }[] | null) ?? [])
    .map((d) => ({ id: d.user_id, label: d.profile?.full_name ?? d.profile?.email ?? "Médico" }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  const professionals: Option[] = ((profRows as { id: string; full_name: string }[] | null) ?? []).map((p) => ({ id: p.id, label: p.full_name }));
  type P = { id: string; code: string | null; description: string };
  const seen = new Set<string>();
  const procedures: Option[] = [...((own as P[] | null) ?? []), ...(((reviewed as unknown as { procedure: P | null }[] | null) ?? []).map((r) => r.procedure).filter(Boolean) as P[])]
    .filter((p) => !seen.has(p.id) && seen.add(p.id))
    .map((p) => ({ id: p.id, label: p.code ? `${p.code} · ${p.description}` : p.description }));
  const nameOf = (list: Option[], id: string | null) => (id ? (list.find((o) => o.id === id)?.label ?? "item fora da lista") : null);
  const canEditRule = (r: HonorariumRule) => adminCanEdit || (isDoctor && r.doctor_id === ctx.userId);
  const canCreate = adminCanEdit || isDoctor;
  // Quem o formulário oferece como "equipe": admin escolhe; médico, só a própria.
  const teamChoices: Option[] = adminCanEdit ? doctors : doctors.filter((d) => d.id === ctx.userId);
  const lists = { professionals, procedures, teamChoices, allowOrgWide: adminCanEdit, selfId: ctx.userId };

  return (
    <div className="grid gap-6">
      <Link href="/financeiro" className="text-sm text-muted-foreground hover:underline">← Financeiro</Link>
      <PageHeader
        title="Regras de honorários"
        description="Quanto cada profissional recebe por cirurgia: percentual sobre a conta ou valor fixo, por função, por profissional ou por procedimento, com vigência. O app calcula e registra; não transfere dinheiro."
      />
      <Alert>
        Vale a regra mais específica: a de um profissional vence a de procedimento, que vence a de função. No empate, a regra da equipe de um médico vence a
        da organização e, depois, vale a de início de vigência mais recente. A data que decide a vigência é a da cirurgia. Confirme as regras com quem responde pelo financeiro da equipe.
      </Alert>
      {isAdmin && !adminCanEdit && <Alert>Para alterar regras como administrador, entre com a verificação em duas etapas.</Alert>}
      {!canCreate && !isAdmin && <Alert>Só o médico (para a própria equipe) ou o administrador altera regras. Você vê para consulta.</Alert>}

      <Card>
        <CardHeader>
          <CardTitle>Regras</CardTitle>
          <CardDescription>Regras desativadas não entram no cálculo. Regra não se apaga, para o histórico continuar explicável.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {rules.length === 0 ? (
            <p className="border-t px-6 py-4 text-sm text-muted-foreground">Nenhuma regra ainda. Sem regra, o honorário aparece como “Sem regra” na cirurgia.</p>
          ) : (
            <ul className="divide-y border-t">
              {rules.map((r) => {
                const expired = r.valid_to !== null && r.valid_to < todaySP();
                const who = [
                  r.professional_id && nameOf(professionals, r.professional_id),
                  r.role && TEAM_ROLE_LABEL[r.role as TeamRole],
                  r.procedure_id && `em ${nameOf(procedures, r.procedure_id)}`,
                ].filter(Boolean).join(" · ");
                return (
                  <li key={r.id} className="grid gap-2 px-6 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className={r.active ? "font-semibold" : "font-semibold text-muted-foreground line-through"}>
                          {who}: <span className="tabular">{ruleValueLabel(r.kind, r.value)}</span>
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {r.doctor_id ? `Equipe de ${nameOf(doctors, r.doctor_id) ?? "médico"}` : "Toda a organização"}
                          {" · "}desde {formatDate(r.valid_from)}
                          {r.valid_to && ` até ${formatDate(r.valid_to)}`}
                          {r.note && ` · ${r.note}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {!r.active && <Badge variant="outline">Desativada</Badge>}
                        {r.active && expired && <Badge variant="secondary">Vigência encerrada</Badge>}
                        {canEditRule(r) && (
                          <ActionForm action={setRuleActive} submitLabel={r.active ? "Desativar" : "Reativar"} size="sm" variant="ghost" inline>
                            <input type="hidden" name="id" value={r.id} />
                            <input type="hidden" name="active" value={r.active ? "0" : "1"} />
                          </ActionForm>
                        )}
                      </div>
                    </div>
                    {canEditRule(r) && (
                      <details>
                        <summary className="cursor-pointer text-sm font-semibold text-muted-foreground hover:text-foreground">Editar</summary>
                        <RuleForm rule={r} {...lists} />
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Nova regra</CardTitle>
            <CardDescription>Ex.: auxiliar recebe 30% da conta; anestesista recebe R$ 1.200,00 fixos em cesárea.</CardDescription>
          </CardHeader>
          <CardContent>
            <RuleForm {...lists} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function RuleForm({
  rule,
  professionals,
  procedures,
  teamChoices,
  allowOrgWide,
  selfId,
}: {
  rule?: HonorariumRule;
  professionals: Option[];
  procedures: Option[];
  teamChoices: Option[];
  allowOrgWide: boolean;
  selfId: string;
}) {
  const k = rule?.id ?? "nova";
  return (
    <ActionForm action={saveRule} submitLabel={rule ? "Salvar regra" : "Criar regra"} pendingLabel="Salvando…" className="mt-3 gap-3">
      {rule && <input type="hidden" name="id" value={rule.id} />}
      {!rule && (
        <Field label="Vale para" htmlFor={`r-doc-${k}`} hint="No empate de especificidade, a regra da equipe vence a da organização.">
          {allowOrgWide ? (
            <Select id={`r-doc-${k}`} name="doctor_id" defaultValue="">
              <option value="">Toda a organização</option>
              {teamChoices.map((d) => <option key={d.id} value={d.id}>Equipe de {d.label}</option>)}
            </Select>
          ) : (
            <>
              <input type="hidden" name="doctor_id" value={selfId} />
              <Input id={`r-doc-${k}`} value="Minha equipe (cirurgias em que sou o responsável)" disabled />
            </>
          )}
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Função na equipe" htmlFor={`r-role-${k}`} hint="Ou escolha um profissional.">
          <Select id={`r-role-${k}`} name="role" defaultValue={rule?.role ?? ""}>
            <option value="">Qualquer função</option>
            {TEAM_ROLES.map((r) => <option key={r} value={r}>{TEAM_ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
        <Field label="Profissional" htmlFor={`r-prof-${k}`}>
          <Select id={`r-prof-${k}`} name="professional_id" defaultValue={rule?.professional_id ?? ""}>
            <option value="">Qualquer profissional</option>
            {professionals.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </Select>
        </Field>
        <Field label="Procedimento" htmlFor={`r-proc-${k}`}>
          <Select id={`r-proc-${k}`} name="procedure_id" defaultValue={rule?.procedure_id ?? ""}>
            <option value="">Qualquer procedimento</option>
            {procedures.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Tipo" htmlFor={`r-kind-${k}`}>
          <Select id={`r-kind-${k}`} name="kind" defaultValue={rule?.kind ?? "percentual"}>
            <option value="percentual">Percentual da conta</option>
            <option value="fixo">Valor fixo</option>
          </Select>
        </Field>
        <Field label="Valor ou %" htmlFor={`r-value-${k}`} hint="Ex.: 30 ou 1.200,00">
          <Input id={`r-value-${k}`} name="value" inputMode="decimal" required defaultValue={rule ? Number(rule.value).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : ""} />
        </Field>
        <Field label="Vale a partir de" htmlFor={`r-from-${k}`}>
          <Input id={`r-from-${k}`} name="valid_from" type="date" required defaultValue={rule?.valid_from ?? todaySP()} />
        </Field>
        <Field label="Até (opcional)" htmlFor={`r-to-${k}`}>
          <Input id={`r-to-${k}`} name="valid_to" type="date" defaultValue={rule?.valid_to ?? ""} />
        </Field>
      </div>
      <Field label="Observação (opcional)" htmlFor={`r-note-${k}`}>
        <Input id={`r-note-${k}`} name="note" maxLength={300} defaultValue={rule?.note ?? ""} />
      </Field>
    </ActionForm>
  );
}
