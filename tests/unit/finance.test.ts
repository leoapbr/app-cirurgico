import { describe, expect, it } from "vitest";
import { billingSchema, glosaUpdateSchema, money, parseMoney, paymentSchema, ruleSchema, ruleValueLabel } from "@/lib/finance";

const id = "00000000-0000-4000-8000-000000000001";
const sid = "00000000-0000-4000-8000-000000000002";

describe("parseMoney", () => {
  it("aceita formatos brasileiros e com ponto", () => {
    expect(parseMoney("1.234,56")).toBe(1234.56);
    expect(parseMoney("1234,5")).toBe(1234.5);
    expect(parseMoney("1234.56")).toBe(1234.56);
    expect(parseMoney("R$ 2.000,00")).toBe(2000);
    expect(parseMoney("30")).toBe(30);
  });
  it("vazio vira nulo e lixo vira NaN", () => {
    expect(parseMoney("")).toBeNull();
    expect(parseMoney(null)).toBeNull();
    expect(parseMoney("12,345")).toBeNaN();
    expect(parseMoney("abc")).toBeNaN();
    expect(parseMoney("-10")).toBeNaN();
  });
});

describe("money e ruleValueLabel", () => {
  it("formata em reais", () => {
    expect(money("1234.5").replace(/\s/g, " ")).toBe("R$ 1.234,50");
    expect(money(null)).toBe("—");
    expect(money("x")).toBe("—");
  });
  it("descreve a regra", () => {
    expect(ruleValueLabel("percentual", "30.00")).toBe("30%");
    expect(ruleValueLabel("fixo", "150").replace(/\s/g, " ")).toBe("R$ 150,00");
    expect(ruleValueLabel(null, null)).toBe("Sem regra");
  });
});

describe("esquemas", () => {
  it("faturamento exige valor e data juntos", () => {
    const base = { billing_id: id, surgery_id: sid, expected_amount: "5.000,00", protocol: "", notes: "" };
    expect(billingSchema.safeParse({ ...base, billed_amount: "4.800,00", billed_on: "" }).success).toBe(false);
    expect(billingSchema.safeParse({ ...base, billed_amount: "", billed_on: "" }).success).toBe(true);
    const ok = billingSchema.safeParse({ ...base, billed_amount: "4.800,00", billed_on: "2026-12-01", in_analysis: "on" });
    expect(ok.success && ok.data.billed_amount === 4800 && ok.data.in_analysis).toBe(true);
  });
  it("recebimento precisa de valor positivo", () => {
    const base = { billing_id: id, surgery_id: sid, received_on: "2026-12-02", note: "" };
    expect(paymentSchema.safeParse({ ...base, amount: "0" }).success).toBe(false);
    expect(paymentSchema.safeParse({ ...base, amount: "" }).success).toBe(false);
    expect(paymentSchema.safeParse({ ...base, amount: "100,00" }).success).toBe(true);
  });
  it("atualização de glosa aceita só estados de saída", () => {
    const base = { glosa_id: id, surgery_id: sid, appeal_protocol: "", appealed_on: "", resolved_on: "", recovered_amount: "", notes: "" };
    expect(glosaUpdateSchema.safeParse({ ...base, status: "aberta" }).success).toBe(false);
    const r = glosaUpdateSchema.safeParse({ ...base, status: "em_recurso", appeal_protocol: "R-1" });
    expect(r.success && r.data.recovered_amount === null && r.data.appealed_on === null).toBe(true);
  });
  it("regra pede função ou profissional, percentual até 100 e vigência coerente", () => {
    const base = { kind: "percentual", value: "30", valid_from: "2026-12-01", valid_to: "", note: "" };
    expect(ruleSchema.safeParse(base).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, role: "auxiliar" }).success).toBe(true);
    expect(ruleSchema.safeParse({ ...base, role: "auxiliar", value: "120" }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, kind: "fixo", role: "auxiliar", value: "1.200,00" }).success).toBe(true);
    expect(ruleSchema.safeParse({ ...base, role: "auxiliar", valid_to: "2026-11-01" }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, professional_id: id, role: "" }).success).toBe(true);
  });
});
