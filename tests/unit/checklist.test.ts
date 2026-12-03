import { describe, expect, it } from "vitest";
import { checklistProgress, customItemSchema, daysToDue, dueLabel, itemStatusSchema, templateItemSchema } from "@/lib/checklist";

const id = "00000000-0000-4000-8000-000000000001";

describe("checklist", () => {
  it("progresso conta feitos e 'não se aplica'", () => {
    expect(checklistProgress([{ effective_status: "feito" }, { effective_status: "dispensado" }, { effective_status: "aberto" }, { effective_status: "aberto" }]))
      .toEqual({ done: 2, total: 4, pct: 50 });
    expect(checklistProgress([])).toEqual({ done: 0, total: 0, pct: 0 });
  });

  it("prazo em dias e rótulo", () => {
    expect(daysToDue("2026-12-01", "2026-12-03")).toBe(-2);
    expect(dueLabel("2026-12-01", "2026-12-03")).toBe("venceu há 2 dias");
    expect(dueLabel("2026-12-02", "2026-12-03")).toBe("venceu ontem");
    expect(dueLabel("2026-12-03", "2026-12-03")).toBe("vence hoje");
    expect(dueLabel("2026-12-04", "2026-12-03")).toBe("vence amanhã");
    expect(dueLabel("2026-12-10", "2026-12-03")).toBe("vence em 7 dias");
    expect(dueLabel(null, "2026-12-03")).toMatch(/sem prazo/);
  });

  it("'não se aplica' exige motivo", () => {
    expect(itemStatusSchema.safeParse({ item_id: id, surgery_id: id, status: "dispensado", note: " " }).success).toBe(false);
    expect(itemStatusSchema.safeParse({ item_id: id, surgery_id: id, status: "dispensado", note: "Exames recentes" }).success).toBe(true);
    expect(itemStatusSchema.safeParse({ item_id: id, surgery_id: id, status: "feito", note: "" }).success).toBe(true);
  });

  it("item avulso e item do modelo", () => {
    expect(customItemSchema.safeParse({ surgery_id: id, title: "ab", responsible_role: "secretaria", due_on: "" }).success).toBe(false);
    expect(customItemSchema.parse({ surgery_id: id, title: " Reservar UTI ", responsible_role: "medico", due_on: "" })).toMatchObject({ title: "Reservar UTI", due_on: null });
    expect(templateItemSchema.safeParse({ title: "Jejum", responsible_role: "secretaria", due_days_before: "91" }).success).toBe(false);
    expect(templateItemSchema.parse({ id: "", title: "Jejum", responsible_role: "secretaria", due_days_before: "1", procedure_id: "", specialty_id: "" }))
      .toMatchObject({ id: null, due_days_before: 1, procedure_id: null });
  });
});
