import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  cancelSchema,
  dayKeySP,
  durationLabel,
  formatDateTimeSP,
  formatEventValue,
  missingToSchedule,
  monthStart,
  scheduleSchema,
  toInputParts,
  toTimestamp,
  weekStart,
} from "@/lib/surgeries";

describe("datas em São Paulo", () => {
  it("formulário → instante com fuso −03:00 e de volta", () => {
    const iso = toTimestamp("2026-12-03", "07:30");
    expect(iso).toBe("2026-12-03T07:30:00-03:00");
    expect(new Date(iso).toISOString()).toBe("2026-12-03T10:30:00.000Z");
    expect(toInputParts(new Date(iso).toISOString())).toEqual({ date: "2026-12-03", time: "07:30" });
    expect(formatDateTimeSP(iso)).toBe("03/12/2026, 07:30");
  });

  it("cirurgia às 22h em SP cai no mesmo dia, não no dia seguinte (UTC)", () => {
    expect(dayKeySP("2026-12-04T01:00:00Z")).toBe("2026-12-03");
  });

  it("aritmética de calendário: semana começa na segunda, meses viram o ano", () => {
    expect(weekStart("2026-11-28")).toBe("2026-11-23"); // sábado → segunda
    expect(weekStart("2026-11-30")).toBe("2026-11-30"); // segunda
    expect(weekStart("2026-11-29")).toBe("2026-11-23"); // domingo
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-01");
    expect(monthStart("2026-02-17")).toBe("2026-02-01");
  });

  it("duração legível", () => {
    expect(durationLabel(45)).toBe("45 min");
    expect(durationLabel(120)).toBe("2 h");
    expect(durationLabel(150)).toBe("2 h 30 min");
  });
});

describe("validação", () => {
  it("data e hora andam juntas; vazio é rascunho sem data", () => {
    const base = { hospital_id: "", duration_minutes: "120", admin_notes: "" };
    expect(scheduleSchema.safeParse({ ...base, date: "2026-12-03", time: "" }).success).toBe(false);
    const empty = scheduleSchema.parse({ ...base, date: "", time: "" });
    expect(empty.scheduled_start).toBeNull();
    const full = scheduleSchema.parse({ ...base, date: "2026-12-03", time: "08:00" });
    expect(full.scheduled_start).toBe("2026-12-03T08:00:00-03:00");
    expect(scheduleSchema.safeParse({ ...base, date: "2026-12-03", time: "25:00" }).success).toBe(false);
    expect(scheduleSchema.safeParse({ ...base, duration_minutes: "5", date: "", time: "" }).success).toBe(false);
  });

  it("cancelamento exige motivo e nota de ao menos 10 caracteres", () => {
    expect(cancelSchema.safeParse({ cancel_reason: "", cancel_note: "Paciente pediu adiamento", expected_new_date: "" }).success).toBe(false);
    expect(cancelSchema.safeParse({ cancel_reason: "pedido_paciente", cancel_note: "curta", expected_new_date: "" }).success).toBe(false);
    const ok = cancelSchema.parse({ cancel_reason: "pedido_paciente", cancel_note: "Paciente pediu adiamento", expected_new_date: "" });
    expect(ok.expected_new_date).toBeNull();
  });

  it("lista o que falta para agendar", () => {
    expect(missingToSchedule({ hospital_id: null, scheduled_start: null }, 0)).toEqual([
      "incluir ao menos um procedimento",
      "escolher o hospital",
      "definir data e horário",
    ]);
    expect(missingToSchedule({ hospital_id: "h", scheduled_start: "2000-01-01T10:00:00Z" }, 1)).toEqual(["escolher uma data futura"]);
    expect(missingToSchedule({ hospital_id: "h", scheduled_start: "2999-01-01T10:00:00Z" }, 1)).toEqual([]);
  });
});

describe("histórico", () => {
  it("mostra valores com rótulo e datas no horário de São Paulo", () => {
    expect(formatEventValue("status", "agendada")).toBe("Agendada");
    expect(formatEventValue("cancel_reason", "autorizacao")).toBe("Autorização do convênio");
    expect(formatEventValue("scheduled_start", "2026-12-03T10:30:00+00:00")).toBe("03/12/2026, 07:30");
    expect(formatEventValue("expected_new_date", "2027-01-15")).toBe("15/01/2027");
    expect(formatEventValue("hospital", null)).toBe("—");
  });
});
