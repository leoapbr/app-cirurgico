import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { patientDoctorOptions } from "@/lib/auth/permissions";
import { loadPlanOptions } from "@/lib/payers";
import { createClient } from "@/lib/supabase/server";
import { createPatient } from "../actions";
import { FormSection, InsuranceFields, PatientFields } from "../patient-fields";

export const metadata: Metadata = { title: "Cadastrar paciente" };

export default async function NovoPacientePage() {
  const ctx = await requireOrg("/pacientes/novo");
  const supabase = await createClient();
  const doctors = (await patientDoctorOptions(ctx, supabase)).filter((d) => d.can_write);
  if (!doctors.length) redirect("/pacientes");
  const sortedPlans = await loadPlanOptions(supabase, ctx.activeOrg.organization_id);

  return (
    <div className="grid max-w-3xl gap-4">
      <Link href="/pacientes" className="text-sm text-muted-foreground hover:underline">← Pacientes</Link>
      <Card>
        <CardHeader>
          <CardTitle>Cadastrar paciente</CardTitle>
          <CardDescription>
            Só os dados necessários para organizar a cirurgia. Nada de diagnóstico, exames ou outros dados clínicos. Neste
            ambiente de demonstração, use somente dados fictícios.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={createPatient} submitLabel="Salvar paciente" pendingLabel="Salvando…" className="gap-6">
            {doctors.length === 1 ? (
              <input type="hidden" name="responsible_doctor_id" value={doctors[0].doctor_id} />
            ) : (
              <FormSection title="Médico responsável" hint="Só esse médico e as secretárias que ele delegou verão o paciente.">
                <Field label="Médico" htmlFor="responsible_doctor_id">
                  <Select id="responsible_doctor_id" name="responsible_doctor_id" required defaultValue="">
                    <option value="" disabled>Escolha…</option>
                    {doctors.map((d) => (
                      <option key={d.doctor_id} value={d.doctor_id}>{d.full_name}</option>
                    ))}
                  </Select>
                </Field>
              </FormSection>
            )}
            <PatientFields />
            <FormSection title="Convênio (opcional)" hint="Pode ser registrado depois. Mais de um convênio, na ficha do paciente.">
              <InsuranceFields plans={sortedPlans} />
            </FormSection>
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
