import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { requireOrg } from "@/lib/auth/dal";
import { DURATION_OPTIONS, durationLabel, isOpen, toInputParts, todaySP } from "@/lib/surgeries";
import { textareaClass } from "../../../pacientes/patient-fields";
import { saveSchedule } from "../../actions";
import { loadSurgery, loadWarnings } from "../../data";
import { StepShell, Warnings } from "../../surgery-ui";

export const metadata: Metadata = { title: "Hospital e horário" };

type HospitalOption = { id: string; name: string; unit: string | null; city: string | null; state: string | null; organization_id: string | null };

export default async function LocalPage({ params }: PageProps<"/cirurgias/[id]/local">) {
  const { id } = await params;
  const ctx = await requireOrg(`/cirurgias/${id}/local`);
  const b = await loadSurgery(ctx, id);
  if (!b.canWrite || !isOpen(b.surgery.status)) redirect(`/cirurgias/${id}`);

  const [{ data }, warnings] = await Promise.all([
    b.supabase
      .from("hospitals")
      .select("id, name, unit, city, state, organization_id")
      .eq("active", true)
      .or(`organization_id.is.null,organization_id.eq.${ctx.activeOrg.organization_id}`)
      .order("name"),
    loadWarnings(b),
  ]);
  const hospitals = (data as HospitalOption[] | null) ?? [];
  const own = hospitals.filter((h) => h.organization_id);
  const shared = hospitals.filter((h) => !h.organization_id);
  const { date, time } = toInputParts(b.surgery.scheduled_start);
  const draft = b.surgery.status === "rascunho";
  const durations = DURATION_OPTIONS.includes(b.surgery.duration_minutes)
    ? DURATION_OPTIONS
    : [...DURATION_OPTIONS, b.surgery.duration_minutes].sort((x, y) => x - y);
  const label = (h: HospitalOption) => `${h.name}${h.unit ? ` · ${h.unit}` : ""}${h.city ? ` (${h.city}${h.state ? `/${h.state}` : ""})` : ""}`;

  return (
    <StepShell b={b} current="local">
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>{draft ? "Hospital e horário" : "Reagendar ou mudar o hospital"}</CardTitle>
          <CardDescription>
            {draft
              ? "Horário de Brasília. Pode salvar sem data e voltar depois; para agendar, hospital, data e horário são obrigatórios."
              : "A mudança fica no histórico com o valor anterior e o novo. Na próxima etapa do produto, a equipe aceita recebe o aviso."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <Warnings warnings={warnings} />
          <ActionForm action={saveSchedule} submitLabel={draft ? "Salvar e seguir para a equipe" : "Salvar alterações"} pendingLabel="Salvando…">
            <input type="hidden" name="surgery_id" value={b.surgery.id} />
            <input type="hidden" name="version" value={b.surgery.version} />
            {draft && <input type="hidden" name="next" value={`/cirurgias/${b.surgery.id}/equipe`} />}
            <Field label="Hospital" htmlFor="hospital_id">
              <Select id="hospital_id" name="hospital_id" defaultValue={b.surgery.hospital_id ?? ""} required={!draft}>
                <option value="">{draft ? "A definir" : "Escolha…"}</option>
                {own.length > 0 && (
                  <optgroup label="Cadastrados pela organização">
                    {own.map((h) => <option key={h.id} value={h.id}>{label(h)}</option>)}
                  </optgroup>
                )}
                <optgroup label="Catálogo de demonstração">
                  {shared.map((h) => <option key={h.id} value={h.id}>{label(h)}</option>)}
                </optgroup>
              </Select>
              <Link href="/catalogos" className="text-xs font-semibold text-primary hover:underline">Cadastrar outro hospital</Link>
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Data" htmlFor="date">
                <Input id="date" name="date" type="date" defaultValue={date} min={todaySP()} required={!draft} />
              </Field>
              <Field label="Horário de início" htmlFor="time">
                <Input id="time" name="time" type="time" step={300} defaultValue={time} required={!draft} />
              </Field>
              <Field label="Duração prevista" htmlFor="duration_minutes" hint="Usada para avisar choque de horário.">
                <Select id="duration_minutes" name="duration_minutes" defaultValue={String(b.surgery.duration_minutes)}>
                  {durations.map((m) => (
                    <option key={m} value={m}>{durationLabel(m)}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Observações administrativas" htmlFor="admin_notes" hint="Ex.: reserva de sala, material especial a pedir. Sem dados clínicos.">
              <textarea id="admin_notes" name="admin_notes" defaultValue={b.surgery.admin_notes ?? ""} maxLength={1000} rows={3} className={textareaClass} />
            </Field>
          </ActionForm>
        </CardContent>
      </Card>
    </StepShell>
  );
}
