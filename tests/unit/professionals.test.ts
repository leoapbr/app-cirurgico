import { describe, expect, it } from "vitest";
import { councilLabel, councilSchema, emailSchema, sanitizeSearch } from "@/lib/professionals";

describe("registro no conselho", () => {
  it("aceita registro completo e normaliza o número", () => {
    const r = councilSchema.safeParse({ council_type: "CRM", council_number: " 12345-a ", council_state: "SP" });
    expect(r.success && r.data).toEqual({ council_type: "CRM", council_number: "12345-A", council_state: "SP" });
  });

  it("aceita cadastro sem registro (campos vazios viram null)", () => {
    const r = councilSchema.safeParse({ council_type: "", council_number: "", council_state: "" });
    expect(r.success && r.data).toEqual({ council_type: null, council_number: null, council_state: null });
  });

  it("exige tipo e número juntos e UF para CRM", () => {
    expect(councilSchema.safeParse({ council_type: "CRM", council_number: "", council_state: "SP" }).success).toBe(false);
    expect(councilSchema.safeParse({ council_type: "", council_number: "123", council_state: "" }).success).toBe(false);
    expect(councilSchema.safeParse({ council_type: "CRM", council_number: "123", council_state: "" }).success).toBe(false);
    expect(councilSchema.safeParse({ council_type: "outro", council_number: "123", council_state: "" }).success).toBe(true);
    expect(councilSchema.safeParse({ council_type: "CRM", council_number: "123", council_state: "XX" }).success).toBe(false);
  });

  it("monta o rótulo do registro", () => {
    expect(councilLabel({ council_type: "CRM", council_number: "123", council_state: "SP" })).toBe("CRM 123/SP");
    expect(councilLabel({ council_type: null, council_number: null, council_state: null })).toBeNull();
  });
});

describe("entrada de formulário", () => {
  it("e-mail é opcional e normalizado", () => {
    expect(emailSchema.parse("")).toBeNull();
    expect(emailSchema.parse(" Fulana@Exemplo.Test ")).toBe("fulana@exemplo.test");
    expect(emailSchema.safeParse("sem-arroba").success).toBe(false);
  });

  it("busca remove caracteres que alterariam o filtro do PostgREST", () => {
    expect(sanitizeSearch("silva),id.eq.1,(x")).toBe("silva id.eq.1 x");
    expect(sanitizeSearch("José*%")).toBe("José");
    expect(sanitizeSearch(["a"])).toBe("");
    expect(sanitizeSearch("a".repeat(100))).toHaveLength(60);
  });
});
