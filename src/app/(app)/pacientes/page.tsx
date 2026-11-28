import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LockKeyhole, UserPlus } from "lucide-react";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { patientDoctorOptions } from "@/lib/auth/permissions";
import { sanitizeSearch } from "@/lib/professionals";
import { ageLabel, displayName, formatDate, looksLikeCpf, onlyDigits } from "@/lib/patients";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { Initials } from "../profissionais/directory-table";

export const metadata: Metadata = { title: "Pacientes" };

type Row = {
  id: string;
  full_name: string;
  social_name: string | null;
  birth_date: string;
  active: boolean;
  responsible_doctor_id: string;
  patient_insurances: { active: boolean; plan: { name: string; payer: { name: string } | null } | null }[];
};

const LIMIT = 200;

export default async function PacientesPage({ searchParams }: PageProps<"/pacientes">) {
  const ctx = await requireOrg("/pacientes");
  const sp = await searchParams;
  const supabase = await createClient();
  const orgId = ctx.activeOrg.organization_id;
  const doctors = await patientDoctorOptions(ctx, supabase);

  if (!doctors.length) {
    const isAdmin = ctx.roles.includes("admin");
    return (
      <div className="grid gap-6">
        <PageHeader title="Pacientes" />
        <Card>
          <CardHeader className="flex-row items-start gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-primary">
              <LockKeyhole className="size-5" aria-hidden />
            </span>
            <div className="grid gap-1">
              <CardTitle>Você não tem acesso a pacientes nesta organização</CardTitle>
              <CardDescription>
                {isAdmin
                  ? "Como administrador, você vê só contagens, nunca dados de pacientes (LGPD). Pedidos de exclusão definitiva chegam em Configurações."
                  : ctx.roles.includes("secretaria")
                    ? "A secretária vê os pacientes dos médicos que a delegaram. Peça a delegação ao médico, em Minha conta."
                    : "Pacientes ficam com o médico responsável e com a secretária que ele delegou."}
              </CardDescription>
            </div>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const rawQ = typeof sp.q === "string" ? sp.q : "";
  const q = sanitizeSearch(rawQ);
  const doctorFilter = doctors.some((d) => d.doctor_id === sp.medico) ? (sp.medico as string) : "";
  const showInactive = sp.inativos === "1";
  const canWrite = doctors.some((d) => d.can_write);
  const doctorName = new Map(doctors.map((d) => [d.doctor_id, d.full_name]));

  // Busca por CPF completo: consulta exata e auditada (S10). Se for paciente de
  // outro médico, a resposta é só "já cadastrado".
  let cpfNotice: { variant: "default" | "destructive"; text: string } | null = null;
  if (looksLikeCpf(rawQ)) {
    if (!canWrite) {
      cpfNotice = { variant: "default", text: "A busca por CPF é feita por quem cadastra pacientes. Busque pelo nome." };
    } else {
      const { data, error } = await supabase.rpc("check_patient_cpf", { p_org: orgId, p_cpf: onlyDigits(rawQ) });
      const result = (data as { status: string; patient_id: string | null }[] | null)?.[0];
      if (error) cpfNotice = { variant: "destructive", text: error.code === "54000" ? error.message : "Não foi possível buscar pelo CPF." };
      else if (result?.status === "acessivel") redirect(`/pacientes/${result.patient_id}`);
      else if (result?.status === "ja_cadastrado")
        cpfNotice = { variant: "default", text: "Este CPF já está cadastrado nesta organização, com outro médico. Peça acesso ao médico responsável." };
      else if (result?.status === "invalido") cpfNotice = { variant: "destructive", text: "CPF inválido. Confira os dígitos." };
      else cpfNotice = { variant: "default", text: "Nenhum paciente com este CPF nesta organização." };
    }
  }

  let query = supabase
    .from("patients")
    .select(
      `id, full_name, social_name, birth_date, active, responsible_doctor_id,
       patient_insurances(active, plan:payer_plans(name, payer:payers(name)))`,
    )
    .eq("organization_id", orgId)
    .order("full_name")
    .limit(LIMIT);
  if (!showInactive) query = query.eq("active", true);
  if (doctorFilter) query = query.eq("responsible_doctor_id", doctorFilter);
  if (q && !cpfNotice) query = query.or(`full_name.ilike.*${q}*,social_name.ilike.*${q}*`);

  const { data, error } = cpfNotice ? { data: [], error: null } : await query;
  const rows = (data as unknown as Row[] | null) ?? [];
  const filtered = Boolean(rawQ || doctorFilter || showInactive);
  const multipleDoctors = doctors.length > 1;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Pacientes"
        description={
          multipleDoctors
            ? "Pacientes dos médicos que delegaram a você. Cada médico vê só os próprios pacientes."
            : "Seus pacientes nesta organização. Outros médicos do grupo não veem esta lista."
        }
        action={
          canWrite && (
            <Button asChild>
              <Link href="/pacientes/novo"><UserPlus aria-hidden /> Cadastrar paciente</Link>
            </Button>
          )
        }
      />

      <form
        role="search"
        className={cn("grid gap-4 sm:items-end", multipleDoctors ? "sm:grid-cols-[1fr_240px_auto_auto]" : "sm:grid-cols-[1fr_auto_auto]")}
      >
        <Field label="Buscar" htmlFor="q">
          <Input id="q" name="q" defaultValue={rawQ} placeholder="Nome, nome social ou CPF completo" maxLength={60} autoComplete="off" />
        </Field>
        {multipleDoctors && (
          <Field label="Médico responsável" htmlFor="medico">
            <Select id="medico" name="medico" defaultValue={doctorFilter}>
              <option value="">Todos</option>
              {doctors.map((d) => (
                <option key={d.doctor_id} value={d.doctor_id}>{d.full_name}</option>
              ))}
            </Select>
          </Field>
        )}
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" name="inativos" value="1" defaultChecked={showInactive} /> Incluir inativos
        </label>
        <div className="flex gap-2">
          <Button type="submit" variant="outline">Buscar</Button>
          {filtered && (
            <Button asChild variant="ghost">
              <Link href="/pacientes">Limpar</Link>
            </Button>
          )}
        </div>
      </form>

      {cpfNotice && <Alert variant={cpfNotice.variant}>{cpfNotice.text}</Alert>}
      {error && <Alert variant="destructive">Não foi possível carregar a lista.</Alert>}

      {!cpfNotice && rows.length === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{filtered ? "Nenhum paciente encontrado" : "Nenhum paciente cadastrado"}</CardTitle>
            <CardDescription>
              {filtered
                ? "Ajuste a busca ou os filtros."
                : canWrite
                  ? "Cadastre o paciente com os dados mínimos para organizar a cirurgia: nome, nascimento, contato e convênio. Use somente dados fictícios neste ambiente."
                  : "Sua delegação é só de leitura. Quem cadastra é o médico ou a secretária com delegação para operar."}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {rows.length > 0 && (
        <div className="grid gap-2">
          <div className="overflow-hidden rounded-lg border bg-card">
            <div
              role="row"
              className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_auto] gap-4 border-b bg-muted/60 px-5 py-2.5 text-xs font-semibold text-muted-foreground md:grid"
            >
              <span role="columnheader">Paciente</span>
              <span role="columnheader">Nascimento</span>
              <span role="columnheader">Médico responsável</span>
              <span role="columnheader">Convênio</span>
              <span role="columnheader" className="w-20 text-right">Situação</span>
            </div>
            <ul className="divide-y">
              {rows.map((p) => {
                const plan = p.patient_insurances.find((i) => i.active)?.plan;
                return (
                  <li
                    key={p.id}
                    className={cn(
                      "relative grid gap-x-4 gap-y-1 px-5 py-3.5 hover:bg-muted/50 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_auto] md:items-center",
                      !p.active && "opacity-70",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Initials name={displayName(p)} />
                      <div className="min-w-0">
                        <Link href={`/pacientes/${p.id}`} className="font-semibold after:absolute after:inset-0 hover:text-primary">
                          {displayName(p)}
                        </Link>
                        {p.social_name && <p className="truncate text-sm text-muted-foreground">Registro: {p.full_name}</p>}
                      </div>
                    </div>
                    <p className="tabular pl-13 text-sm md:pl-0">
                      {formatDate(p.birth_date)} <span className="text-muted-foreground">· {ageLabel(p.birth_date)}</span>
                    </p>
                    <p className="pl-13 text-sm text-muted-foreground md:pl-0">{doctorName.get(p.responsible_doctor_id) ?? "—"}</p>
                    <p className="pl-13 text-sm text-muted-foreground md:pl-0">
                      {plan ? `${plan.payer?.name ?? ""} · ${plan.name}` : "Particular / não informado"}
                    </p>
                    <div className="flex pl-13 md:w-20 md:justify-end md:pl-0">
                      {p.active ? <Badge variant="success">Ativo</Badge> : <Badge variant="outline">Inativo</Badge>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <p className="text-xs text-muted-foreground">
            {rows.length === LIMIT ? `Mostrando os ${LIMIT} primeiros. Use a busca para refinar.` : `${rows.length} ${rows.length === 1 ? "paciente" : "pacientes"}`}
          </p>
        </div>
      )}
    </div>
  );
}
