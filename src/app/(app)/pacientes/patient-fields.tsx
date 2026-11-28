import type { ReactNode } from "react";
import { Field } from "@/components/field";
import { Input, Select } from "@/components/ui/input";
import {
  ACCOMMODATIONS,
  ACCOMMODATION_LABEL,
  LEGAL_BASES,
  LEGAL_BASIS_LABEL,
  formatCpf,
  type Patient,
} from "@/lib/patients";

export type PlanOption = { id: string; name: string; payer: { name: string } | null };

const textareaClass =
  "w-full rounded-md border border-input bg-card px-3 py-2 text-[0.9375rem] hover:border-muted-foreground/50 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25";

/** Bloco do formulário com título discreto, para a ficha não virar uma parede de campos. */
export function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-4 border-t pt-5 first:border-t-0 first:pt-0">
      <legend className="float-left mb-1 w-full">
        <span className="text-xs font-bold uppercase tracking-[0.08em] text-primary">{title}</span>
        {hint && <span className="mt-0.5 block text-sm text-muted-foreground">{hint}</span>}
      </legend>
      {children}
    </fieldset>
  );
}

export function PatientFields({ value }: { value?: Partial<Patient> }) {
  return (
    <>
      <FormSection title="Identificação">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome completo" htmlFor="full_name">
            <Input id="full_name" name="full_name" defaultValue={value?.full_name ?? ""} required maxLength={120} autoComplete="off" />
          </Field>
          <Field label="Nome social (opcional)" htmlFor="social_name" hint="Quando houver, é o nome usado no atendimento.">
            <Input id="social_name" name="social_name" defaultValue={value?.social_name ?? ""} maxLength={120} autoComplete="off" />
          </Field>
          <Field label="Data de nascimento" htmlFor="birth_date">
            <Input id="birth_date" name="birth_date" type="date" defaultValue={value?.birth_date ?? ""} required min="1900-01-01" />
          </Field>
          <Field label="CPF (opcional)" htmlFor="cpf" hint="Evita cadastro duplicado. Use um CPF de teste neste ambiente.">
            <Input
              id="cpf"
              name="cpf"
              defaultValue={value?.cpf ? formatCpf(value.cpf) : ""}
              inputMode="numeric"
              maxLength={14}
              placeholder="000.000.000-00"
              autoComplete="off"
              className="tabular"
            />
          </Field>
        </div>
      </FormSection>

      <FormSection title="Contato">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Telefone" htmlFor="phone" hint="Use um número fictício neste ambiente.">
            <Input id="phone" name="phone" defaultValue={value?.phone ?? ""} inputMode="tel" maxLength={20} autoComplete="off" />
          </Field>
          <Field label="E-mail" htmlFor="email">
            <Input id="email" name="email" type="email" defaultValue={value?.email ?? ""} placeholder="nome@exemplo.test" autoComplete="off" />
          </Field>
        </div>
      </FormSection>

      <FormSection title="Responsável" hint="Só quando aplicável: menor de idade, curatela ou quem acompanha o paciente.">
        <div className="grid gap-4 sm:grid-cols-[1fr_160px_1fr]">
          <Field label="Nome" htmlFor="guardian_name">
            <Input id="guardian_name" name="guardian_name" defaultValue={value?.guardian_name ?? ""} maxLength={120} autoComplete="off" />
          </Field>
          <Field label="Parentesco" htmlFor="guardian_relationship">
            <Input id="guardian_relationship" name="guardian_relationship" defaultValue={value?.guardian_relationship ?? ""} maxLength={40} placeholder="Ex.: mãe" />
          </Field>
          <Field label="Telefone" htmlFor="guardian_phone">
            <Input id="guardian_phone" name="guardian_phone" defaultValue={value?.guardian_phone ?? ""} inputMode="tel" maxLength={20} autoComplete="off" />
          </Field>
        </div>
      </FormSection>

      <FormSection title="Privacidade">
        <Field label="Base legal para tratar os dados (LGPD)" htmlFor="legal_basis" hint="Na dúvida, mantenha tutela da saúde. Consentimento grava a data do registro.">
          <Select id="legal_basis" name="legal_basis" defaultValue={value?.legal_basis ?? "tutela_saude"}>
            {LEGAL_BASES.map((b) => (
              <option key={b} value={b}>{LEGAL_BASIS_LABEL[b]}</option>
            ))}
          </Select>
        </Field>
        <Field label="Observações administrativas" htmlFor="notes" hint="Sem dados clínicos (diagnóstico, exames, medicamentos). Até 500 caracteres.">
          <textarea id="notes" name="notes" defaultValue={value?.notes ?? ""} maxLength={500} rows={3} className={textareaClass} />
        </Field>
      </FormSection>
    </>
  );
}

export function InsuranceFields({ plans, required = false, idPrefix = "ins" }: { plans: PlanOption[]; required?: boolean; idPrefix?: string }) {
  const byPayer = new Map<string, PlanOption[]>();
  for (const p of plans) {
    const key = p.payer?.name ?? "Outras";
    byPayer.set(key, [...(byPayer.get(key) ?? []), p]);
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Operadora e plano" htmlFor={`${idPrefix}-plan`}>
        <Select id={`${idPrefix}-plan`} name="payer_plan_id" defaultValue="" required={required}>
          <option value="">{required ? "Escolha…" : "Sem convênio (particular)"}</option>
          {[...byPayer.entries()].map(([payer, items]) => (
            <optgroup key={payer} label={payer}>
              {items.map((p) => (
                <option key={p.id} value={p.id}>{payer} · {p.name}</option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      <Field label="Número da carteirinha" htmlFor={`${idPrefix}-card`}>
        <Input id={`${idPrefix}-card`} name="card_number" maxLength={30} autoComplete="off" className="tabular" />
      </Field>
      <Field label="Validade (opcional)" htmlFor={`${idPrefix}-valid`}>
        <Input id={`${idPrefix}-valid`} name="valid_until" type="date" />
      </Field>
      <Field label="Acomodação" htmlFor={`${idPrefix}-acc`}>
        <Select id={`${idPrefix}-acc`} name="accommodation" defaultValue="nao_informado">
          {ACCOMMODATIONS.map((a) => (
            <option key={a} value={a}>{ACCOMMODATION_LABEL[a]}</option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

export { textareaClass };
