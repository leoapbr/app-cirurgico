import { Field } from "@/components/field";
import { Input, Select } from "@/components/ui/input";
import {
  COUNCIL_TYPES,
  TEAM_ROLES,
  TEAM_ROLE_LABEL,
  UFS,
  type Professional,
  type Specialty,
} from "@/lib/professionals";

const KIND_LABEL: Record<Specialty["kind"], string> = {
  especialidade: "Especialidades médicas",
  area_de_atuacao: "Áreas de atuação",
  outra: "Outras",
};

export function SpecialtyChecklist({ specialties, selected, disabled }: { specialties: Specialty[]; selected: Set<string>; disabled?: boolean }) {
  return (
    <fieldset className="grid gap-3" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">Especialidades</legend>
      {(Object.keys(KIND_LABEL) as Specialty["kind"][]).map((kind) => {
        const items = specialties.filter((s) => s.kind === kind);
        if (!items.length) return null;
        return (
          <div key={kind} className="grid gap-1">
            <p className="text-xs text-muted-foreground">{KIND_LABEL[kind]}</p>
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="specialty_ids" value={s.id} defaultChecked={selected.has(s.id)} /> {s.name}
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}

export function CouncilFields({ value, disabled }: { value?: Partial<Professional>; disabled?: boolean }) {
  return (
    <div className="grid gap-4 sm:grid-cols-[140px_1fr_100px]">
      <Field label="Conselho" htmlFor="council_type">
        <Select id="council_type" name="council_type" defaultValue={value?.council_type ?? ""} disabled={disabled}>
          <option value="">Nenhum</option>
          {COUNCIL_TYPES.map((c) => (
            <option key={c} value={c}>{c === "outro" ? "Outro" : c}</option>
          ))}
        </Select>
      </Field>
      <Field label="Número do registro" htmlFor="council_number">
        <Input id="council_number" name="council_number" defaultValue={value?.council_number ?? ""} maxLength={20} disabled={disabled} />
      </Field>
      <Field label="UF" htmlFor="council_state">
        <Select id="council_state" name="council_state" defaultValue={value?.council_state ?? ""} disabled={disabled}>
          <option value="">—</option>
          {UFS.map((uf) => (
            <option key={uf} value={uf}>{uf}</option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

/** Campos do cadastro pela organização. `locked` = profissional já vinculou a conta. */
export function ProfessionalFields({
  specialties,
  value,
  selectedSpecialties = new Set(),
  locked = false,
}: {
  specialties: Specialty[];
  value?: Partial<Professional>;
  selectedSpecialties?: Set<string>;
  locked?: boolean;
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nome completo" htmlFor="full_name">
          <Input id="full_name" name="full_name" defaultValue={value?.full_name ?? ""} required={!locked} disabled={locked} maxLength={120} />
        </Field>
        <Field label="Função padrão na equipe" htmlFor="default_role">
          <Select id="default_role" name="default_role" defaultValue={value?.default_role ?? "cirurgiao_principal"}>
            {TEAM_ROLES.map((r) => (
              <option key={r} value={r}>{TEAM_ROLE_LABEL[r]}</option>
            ))}
          </Select>
        </Field>
        <Field label="E-mail" htmlFor="email" hint={locked ? undefined : "Necessário para enviar o convite de vínculo."}>
          <Input id="email" name="email" type="email" defaultValue={value?.email ?? ""} disabled={locked} placeholder="nome@exemplo.test" />
        </Field>
        <Field label="Telefone" htmlFor="phone" hint="Use um número fictício neste ambiente.">
          <Input id="phone" name="phone" defaultValue={value?.phone ?? ""} inputMode="tel" maxLength={20} />
        </Field>
      </div>
      <CouncilFields value={value} disabled={locked} />
      <SpecialtyChecklist specialties={specialties} selected={selectedSpecialties} disabled={locked} />
      <Field label="Observações administrativas" htmlFor="notes" hint="Visíveis só para membros desta organização. Não registre dados de pacientes.">
        <textarea
          id="notes"
          name="notes"
          defaultValue={value?.notes ?? ""}
          maxLength={500}
          rows={3}
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </Field>
    </>
  );
}
