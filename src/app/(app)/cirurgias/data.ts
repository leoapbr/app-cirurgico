import "server-only";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppContext, Membership } from "@/lib/auth/dal";
import { patientDoctorOptions, type DoctorOption } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Surgery, SurgeryProcedure } from "@/lib/surgeries";

export type SurgeryBundle = {
  surgery: Surgery;
  patient: { id: string; full_name: string; social_name: string | null; birth_date: string; active: boolean; responsible_doctor_id: string } | null;
  hospital: { id: string; name: string; unit: string | null; city: string | null; state: string | null } | null;
  insurance: { id: string; card_number: string; plan: { name: string; payer: { name: string } | null } | null } | null;
  specialty: { id: string; name: string } | null;
  procedures: SurgeryProcedure[];
  doctorName: string;
  doctors: DoctorOption[];
  canWrite: boolean;
  supabase: SupabaseClient;
};

/**
 * Carrega a cirurgia com o que as telas precisam. O RLS decide se a pessoa vê;
 * "pode escrever" vem da mesma regra do banco (médico ou delegação "operar").
 */
export async function loadSurgery(ctx: AppContext & { activeOrg: Membership }, id: string): Promise<SurgeryBundle> {
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const { data } = await supabase
    .from("surgeries")
    .select(
      `*, patient:patients(id, full_name, social_name, birth_date, active, responsible_doctor_id),
       hospital:hospitals(id, name, unit, city, state),
       insurance:patient_insurances(id, card_number, plan:payer_plans(name, payer:payers(name))),
       specialty:specialties(id, name),
       doctor:profiles!surgeries_responsible_doctor_id_fkey(full_name, email)`,
    )
    .eq("id", id)
    .maybeSingle();
  const row = data as unknown as
    | (Surgery & {
        patient: SurgeryBundle["patient"];
        hospital: SurgeryBundle["hospital"];
        insurance: SurgeryBundle["insurance"];
        specialty: SurgeryBundle["specialty"];
        doctor: { full_name: string | null; email: string } | null;
      })
    | null;
  if (!row || row.organization_id !== ctx.activeOrg.organization_id) notFound();

  const [{ data: procs }, doctors] = await Promise.all([
    supabase
      .from("surgery_procedures")
      .select("id, procedure_id, code, description, catalog_label, quantity, is_primary, laterality, created_at")
      .eq("surgery_id", id)
      .order("is_primary", { ascending: false })
      .order("created_at"),
    patientDoctorOptions(ctx, supabase),
  ]);
  const { patient, hospital, insurance, specialty, doctor, ...surgery } = row;
  return {
    surgery: surgery as Surgery,
    patient,
    hospital,
    insurance,
    specialty,
    procedures: (procs as SurgeryProcedure[] | null) ?? [],
    doctorName: doctor?.full_name ?? doctor?.email ?? "Médico",
    doctors,
    canWrite: doctors.some((d) => d.doctor_id === surgery.responsible_doctor_id && d.can_write),
    supabase,
  };
}

export type Warning = { kind: "mesmo_dia_paciente" | "paciente_outro_medico" | "horario_medico"; surgery_code: string | null; starts_at: string | null };

/** Alertas de duplicidade e choque de horário (não bloqueiam, P5). */
export async function loadWarnings(b: SurgeryBundle): Promise<Warning[]> {
  if (!b.surgery.scheduled_start || !["rascunho", "agendada"].includes(b.surgery.status)) return [];
  const { data } = await b.supabase.rpc("surgery_warnings", {
    p_org: b.surgery.organization_id,
    p_patient: b.surgery.patient_id,
    p_doctor: b.surgery.responsible_doctor_id,
    p_start: b.surgery.scheduled_start,
    p_duration: b.surgery.duration_minutes,
    p_exclude: b.surgery.id,
  });
  return (data as Warning[] | null) ?? [];
}
