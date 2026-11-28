import Link from "next/link";
import { Field } from "@/components/field";
import { Select } from "@/components/ui/input";
import { formatDate } from "@/lib/patients";

export type InsuranceOption = { id: string; card_number: string; valid_until: string | null; plan: { name: string; payer: { name: string } | null } | null };
export type SpecialtyOption = { id: string; name: string };

export function SpecialtySelect({ specialties, value }: { specialties: SpecialtyOption[]; value?: string | null }) {
  const go = specialties.find((s) => s.name === "Ginecologia e Obstetrícia")?.id ?? "";
  return (
    <Field label="Especialidade" htmlFor="specialty_id">
      <Select id="specialty_id" name="specialty_id" defaultValue={value === undefined ? go : (value ?? "")}>
        <option value="">Não informada</option>
        {specialties.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
      </Select>
    </Field>
  );
}

export function InsuranceSelect({ insurances, patientId, value }: { insurances: InsuranceOption[]; patientId: string; value?: string | null }) {
  return (
    <Field
      label="Convênio da cirurgia"
      htmlFor="patient_insurance_id"
      hint={insurances.length ? undefined : "A paciente não tem convênio ativo. Registre na ficha dela, se houver."}
    >
      <Select
        id="patient_insurance_id"
        name="patient_insurance_id"
        defaultValue={value === undefined ? (insurances.length === 1 ? insurances[0].id : "") : (value ?? "")}
      >
        <option value="">Particular / sem convênio</option>
        {insurances.map((i) => (
          <option key={i.id} value={i.id}>
            {i.plan?.payer?.name} · {i.plan?.name} · {i.card_number}
            {i.valid_until ? ` (validade ${formatDate(i.valid_until)})` : ""}
          </option>
        ))}
      </Select>
      {!insurances.length && (
        <Link href={`/pacientes/${patientId}`} className="text-xs font-semibold text-primary hover:underline">Abrir ficha da paciente</Link>
      )}
    </Field>
  );
}
