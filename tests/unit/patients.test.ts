import { describe, expect, it } from "vitest";
import {
  ageOn,
  formatCpf,
  insuranceSchema,
  isValidCpf,
  looksLikeCpf,
  minimalPatientLabel,
  patientSchema,
} from "@/lib/patients";

const base = {
  full_name: "Paciente Fictícia",
  social_name: "",
  birth_date: "1990-05-20",
  cpf: "",
  phone: "",
  email: "",
  guardian_name: "",
  guardian_relationship: "",
  guardian_phone: "",
  legal_basis: "tutela_saude",
  notes: "",
};

describe("CPF", () => {
  it("valida dígitos verificadores, com ou sem máscara", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("52998224724")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCpf("1234")).toBe(false);
  });

  it("formata e reconhece CPF na busca", () => {
    expect(formatCpf("52998224725")).toBe("529.982.247-25");
    expect(formatCpf(null)).toBe("—");
    expect(looksLikeCpf("529.982.247-25")).toBe(true);
    expect(looksLikeCpf("Maria 529")).toBe(false);
    expect(looksLikeCpf("5299822472")).toBe(false);
  });
});

describe("idade e visão mínima", () => {
  const ref = new Date("2026-11-28T15:00:00Z");
  it("conta anos completos considerando o aniversário", () => {
    expect(ageOn("1990-11-28", ref)).toBe(36);
    expect(ageOn("1990-11-29", ref)).toBe(35);
    expect(ageOn("2026-01-01", ref)).toBe(0);
  });

  it("iniciais e idade, sem preposições (matriz S7)", () => {
    expect(minimalPatientLabel("Maria da Silva Souza", "1989-03-10", ref)).toBe("M. S. S., 37 anos");
    expect(minimalPatientLabel("Ana dos Santos", "2025-11-01", ref)).toBe("A. S., 1 ano");
  });
});

describe("formulário do paciente", () => {
  it("aceita os dados mínimos e limpa a máscara do CPF", () => {
    const r = patientSchema.safeParse({ ...base, cpf: "529.982.247-25" });
    expect(r.success && r.data.cpf).toBe("52998224725");
    expect(r.success && r.data.social_name).toBeNull();
  });

  it("recusa CPF inválido, nascimento no futuro e responsável sem nome", () => {
    expect(patientSchema.safeParse({ ...base, cpf: "529.982.247-24" }).success).toBe(false);
    expect(patientSchema.safeParse({ ...base, birth_date: "2999-01-01" }).success).toBe(false);
    expect(patientSchema.safeParse({ ...base, birth_date: "1899-12-31" }).success).toBe(false);
    expect(patientSchema.safeParse({ ...base, guardian_phone: "11 99999-0000" }).success).toBe(false);
    expect(patientSchema.safeParse({ ...base, legal_basis: "outra" }).success).toBe(false);
  });

  it("observações limitadas a 500 caracteres", () => {
    expect(patientSchema.safeParse({ ...base, notes: "x".repeat(501) }).success).toBe(false);
  });

  it("convênio exige plano e carteirinha válida", () => {
    const plan = "6f1d2b8e-3c4a-4b5d-8e9f-0a1b2c3d4e5f";
    expect(insuranceSchema.safeParse({ payer_plan_id: plan, card_number: "0001 2345", valid_until: "", accommodation: "apartamento" }).success).toBe(true);
    expect(insuranceSchema.safeParse({ payer_plan_id: plan, card_number: "12", valid_until: "", accommodation: "apartamento" }).success).toBe(false);
    expect(insuranceSchema.safeParse({ payer_plan_id: "", card_number: "0001 2345", valid_until: "", accommodation: "apartamento" }).success).toBe(false);
  });
});
