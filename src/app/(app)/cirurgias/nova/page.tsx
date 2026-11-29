import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Search, UserPlus } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { patientDoctorOptions } from "@/lib/auth/permissions";
import { ageLabel, displayName, formatDate } from "@/lib/patients";
import { sanitizeSearch } from "@/lib/professionals";
import { createClient } from "@/lib/supabase/server";
import { Initials } from "../../profissionais/directory-table";
import { createSurgery } from "../actions";
import { STEPS } from "../surgery-ui";
import { InsuranceSelect, SpecialtySelect, type InsuranceOption, type SpecialtyOption } from "../fields";

export const metadata: Metadata = { title: "Nova cirurgia" };

type PatientRow = { id: string; full_name: string; social_name: string | null; birth_date: string; responsible_doctor_id: string };

export default async function NovaCirurgiaPage({ searchParams }: PageProps<"/cirurgias/nova">) {
  const ctx = await requireOrg("/cirurgias/nova");
  const sp = await searchParams;
  const supabase = await createClient();
  const doctors = (await patientDoctorOptions(ctx, supabase)).filter((d) => d.can_write);
  if (!doctors.length) redirect("/agenda");
  const orgId = ctx.activeOrg.organization_id;

  const patientId = typeof sp.paciente === "string" && /^[0-9a-f-]{36}$/.test(sp.paciente) ? sp.paciente : null;
  const rawQ = typeof sp.q === "string" ? sp.q : "";
  const q = sanitizeSearch(rawQ);

  let chosen: PatientRow | null = null;
  let results: PatientRow[] = [];
  if (patientId) {
    const { data } = await supabase
      .from("patients")
      .select("id, full_name, social_name, birth_date, responsible_doctor_id")
      .eq("id", patientId)
      .eq("organization_id", orgId)
      .eq("active", true)
      .maybeSingle();
    chosen = data as PatientRow | null;
  } else {
    let query = supabase
      .from("patients")
      .select("id, full_name, social_name, birth_date, responsible_doctor_id")
      .eq("organization_id", orgId)
      .eq("active", true)
      .order("full_name")
      .limit(20);
    if (q) query = query.or(`full_name.ilike.*${q}*,social_name.ilike.*${q}*`);
    const { data } = await query;
    results = (data as PatientRow[] | null) ?? [];
  }

  const [{ data: insData }, { data: specData }] = await Promise.all([
    chosen
      ? supabase
          .from("patient_insurances")
          .select("id, card_number, valid_until, plan:payer_plans(name, payer:payers(name))")
          .eq("patient_id", chosen.id)
          .eq("active", true)
      : Promise.resolve({ data: [] }),
    supabase.from("specialties").select("id, name").eq("active", true).eq("kind", "especialidade").order("name"),
  ]);
  const insurances = (insData as unknown as InsuranceOption[] | null) ?? [];
  const specialties = (specData as SpecialtyOption[] | null) ?? [];
  const defaultDoctor = doctors.find((d) => d.doctor_id === chosen?.responsible_doctor_id)?.doctor_id ?? doctors[0].doctor_id;
  const doctorName = new Map(doctors.map((d) => [d.doctor_id, d.full_name]));

  return (
    <div className="grid max-w-3xl gap-6">
      <Link href="/agenda" className="text-sm text-muted-foreground hover:underline">← Agenda</Link>
      <PageHeader
        title="Nova cirurgia"
        description="Quatro etapas curtas. Cada uma já fica salva como rascunho; a cirurgia só entra na agenda quando você confirmar na revisão."
      />
      <ol className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
        {STEPS.map((s, i) => (
          <li key={s.key} className={i === 0 ? "font-semibold text-primary" : undefined}>
            {i + 1}. {s.label}
          </li>
        ))}
      </ol>

      {!chosen && (
        <Card>
          <CardHeader>
            <CardTitle>Qual paciente?</CardTitle>
            <CardDescription>Busque entre as pacientes ativas que você acompanha. Use somente dados fictícios neste ambiente.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <form role="search" className="flex gap-2">
              <label htmlFor="q" className="sr-only">Buscar paciente</label>
              <Input id="q" name="q" defaultValue={rawQ} placeholder="Nome ou nome social" maxLength={60} autoComplete="off" />
              <Button type="submit" variant="outline"><Search aria-hidden /> Buscar</Button>
            </form>
            {patientId && <Alert variant="destructive">Paciente não encontrada ou inativa.</Alert>}
            {results.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {q ? "Nenhuma paciente encontrada com esse nome." : "Nenhuma paciente cadastrada ainda."}
              </p>
            ) : (
              <ul className="divide-y rounded-md border">
                {results.map((p) => (
                  <li key={p.id} className="relative flex items-center gap-3 px-4 py-3 hover:bg-muted/50">
                    <Initials name={displayName(p)} className="size-9" />
                    <div className="min-w-0 flex-1">
                      <Link href={`/cirurgias/nova?paciente=${p.id}`} className="font-semibold after:absolute after:inset-0 hover:text-primary">
                        {displayName(p)}
                      </Link>
                      <p className="text-sm text-muted-foreground">
                        <span className="tabular">{formatDate(p.birth_date)}</span> · {ageLabel(p.birth_date)}
                        {doctors.length > 1 && ` · ${doctorName.get(p.responsible_doctor_id) ?? "outro médico"}`}
                      </p>
                    </div>
                    <span className="text-sm font-semibold text-primary">Escolher</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-muted-foreground">
              Paciente nova?{" "}
              <Link href="/pacientes/novo" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                <UserPlus className="size-4" aria-hidden /> Cadastre primeiro
              </Link>{" "}
              e volte aqui pela ficha dela.
            </p>
          </CardContent>
        </Card>
      )}

      {chosen && (
        <Card>
          <CardHeader className="flex-row items-center gap-3">
            <Initials name={displayName(chosen)} />
            <div className="min-w-0 flex-1">
              <CardTitle>{displayName(chosen)}</CardTitle>
              <CardDescription>
                <span className="tabular">{formatDate(chosen.birth_date)}</span> · {ageLabel(chosen.birth_date)}
              </CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm"><Link href="/cirurgias/nova">Trocar</Link></Button>
          </CardHeader>
          <CardContent>
            <ActionForm action={createSurgery} submitLabel="Salvar e seguir para procedimentos" pendingLabel="Criando rascunho…">
              <input type="hidden" name="patient_id" value={chosen.id} />
              <div className="grid gap-4 sm:grid-cols-2">
                {doctors.length === 1 ? (
                  <input type="hidden" name="responsible_doctor_id" value={doctors[0].doctor_id} />
                ) : (
                  <Field label="Médico responsável" htmlFor="responsible_doctor_id" hint="Só ele e as secretárias que ele delegou verão a cirurgia.">
                    <Select id="responsible_doctor_id" name="responsible_doctor_id" defaultValue={defaultDoctor} required>
                      {doctors.map((d) => (
                        <option key={d.doctor_id} value={d.doctor_id}>{d.full_name}</option>
                      ))}
                    </Select>
                  </Field>
                )}
                <SpecialtySelect specialties={specialties} />
                <InsuranceSelect insurances={insurances} patientId={chosen.id} />
              </div>
            </ActionForm>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
