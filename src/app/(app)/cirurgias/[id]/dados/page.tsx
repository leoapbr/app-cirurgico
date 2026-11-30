import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { isOpen } from "@/lib/surgeries";
import { updateSurgeryDetails } from "../../actions";
import { loadSurgery } from "../../data";
import { InsuranceSelect, SpecialtySelect, type InsuranceOption, type SpecialtyOption } from "../../fields";
import { StepShell } from "../../surgery-ui";

export const metadata: Metadata = { title: "Paciente e convênio" };

export default async function DadosPage({ params }: PageProps<"/cirurgias/[id]/dados">) {
  const { id } = await params;
  const ctx = await requireOrg(`/cirurgias/${id}/dados`);
  const b = await loadSurgery(ctx, id);
  const patientId = b.surgery.patient_id;
  // Cirurgia aberta sempre tem paciente (só a realizada é anonimizada).
  if (!b.canWrite || !isOpen(b.surgery.status) || !patientId) redirect(`/cirurgias/${id}`);

  const [{ data: insData }, { data: specData }] = await Promise.all([
    b.supabase
      .from("patient_insurances")
      .select("id, card_number, valid_until, plan:payer_plans(name, payer:payers(name))")
      .eq("patient_id", patientId)
      .eq("active", true),
    b.supabase.from("specialties").select("id, name").eq("active", true).eq("kind", "especialidade").order("name"),
  ]);
  const insurances = (insData as unknown as InsuranceOption[] | null) ?? [];
  const draft = b.surgery.status === "rascunho";

  return (
    <StepShell b={b} current="dados">
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>Paciente e convênio</CardTitle>
          <CardDescription>
            A paciente e o médico responsável não mudam depois de criada a cirurgia. Para trocar, descarte o rascunho e crie outro.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={updateSurgeryDetails} submitLabel={draft ? "Salvar e seguir" : "Salvar"} pendingLabel="Salvando…">
            <input type="hidden" name="surgery_id" value={b.surgery.id} />
            <input type="hidden" name="version" value={b.surgery.version} />
            {draft && <input type="hidden" name="next" value={`/cirurgias/${b.surgery.id}/procedimentos`} />}
            <div className="grid gap-4 sm:grid-cols-2">
              <SpecialtySelect specialties={(specData as SpecialtyOption[] | null) ?? []} value={b.surgery.specialty_id} />
              <InsuranceSelect insurances={insurances} patientId={patientId} value={b.surgery.patient_insurance_id} />
            </div>
          </ActionForm>
        </CardContent>
      </Card>
    </StepShell>
  );
}
