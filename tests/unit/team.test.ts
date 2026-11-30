import { describe, expect, it } from "vitest";
import { buildEvent, contentHash, eventIdFor, planSync, type FeedItem } from "@/lib/google/calendar-core";
import { decryptToken, encryptToken } from "@/lib/google/token-crypto";
import { inviteEmail, memberState, missingRequiredRoles, openMembers } from "@/lib/team";

const KEY = Buffer.alloc(32, 7).toString("base64");

const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  surgery_id: "0b6f2c1e-7d4a-4b8e-9f00-112233445566",
  surgery_code: "CIR-2026-0007",
  organization_name: "Clínica Teste (fictícia)",
  scheduled_start: "2026-12-10T10:00:00Z",
  duration_minutes: 90,
  hospital: "Hospital Santa Aurora (fictício)",
  relation: "anestesista",
  doctor_name: "Dra. Helena",
  ...over,
});

describe("equipe", () => {
  it("situação de cada pessoa da equipe", () => {
    const now = Date.parse("2026-12-01T12:00:00Z");
    expect(memberState({ status: "pendente", invited_at: null, expires_at: null, email: "a@b.c" }, now)).toBe("aguardando_envio");
    expect(memberState({ status: "pendente", invited_at: null, expires_at: null, email: null }, now)).toBe("sem_email");
    expect(memberState({ status: "pendente", invited_at: "2026-11-30T00:00:00Z", expires_at: "2026-12-05T00:00:00Z" }, now)).toBe("pendente");
    expect(memberState({ status: "pendente", invited_at: "2026-11-20T00:00:00Z", expires_at: "2026-11-27T00:00:00Z" }, now)).toBe("expirado");
    expect(memberState({ status: "aceito", invited_at: null, expires_at: null }, now)).toBe("aceito");
  });

  it("funções obrigatórias que faltam e linhas abertas", () => {
    const members = [
      { role: "cirurgiao_principal" as const, status: "aceito" as const },
      { role: "anestesista" as const, status: "pendente" as const },
      { role: "auxiliar" as const, status: "substituido" as const },
    ];
    expect(missingRequiredRoles(["cirurgiao_principal", "anestesista"], members)).toEqual(["anestesista"]);
    expect(openMembers(members)).toHaveLength(2);
  });

  it("e-mail de convite não leva dado da paciente e explica que não precisa de conta", () => {
    const m = inviteEmail({
      professionalName: "Dra. Ana",
      role: "anestesista",
      organization: "Clínica X",
      doctor: "Dra. Helena",
      when: "10/12/2026 07:00",
      hospital: "Hospital Y",
      link: "https://app.exemplo/equipe/abc",
      expires: "09/12/2026 07:00",
      reconfirm: false,
    });
    expect(m.subject).toBe("Convite para cirurgia em 10/12/2026 07:00");
    expect(m.text).toMatch(/sem precisar de conta/);
    expect(m.text).toMatch(/anestesista/);
    expect(inviteEmail({ ...{ professionalName: "A", role: "auxiliar", organization: "O", doctor: "D", when: "w", hospital: "h", link: "l", expires: "e" }, reconfirm: true }).subject).toMatch(/reagendada/);
  });
});

describe("Google Agenda (parte pura)", () => {
  it("id do evento é fixo por cirurgia e só usa caracteres aceitos pelo Google", () => {
    const id = eventIdFor("0B6F2C1E-7D4A-4B8E-9F00-112233445566");
    expect(id).toBe("cir0b6f2c1e7d4a4b8e9f00112233445566");
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(() => eventIdFor("nao-e-uuid")).toThrow();
  });

  it("evento sem paciente nem procedimento, com fim calculado pela duração", () => {
    const ev = buildEvent(item(), "https://app.exemplo/");
    expect(ev.summary).toBe("Cirurgia CIR-2026-0007 (anestesista)");
    expect(ev.end.dateTime).toBe("2026-12-10T11:30:00.000Z");
    expect(ev.source.url).toBe("https://app.exemplo/minhas-participacoes");
    expect(buildEvent(item({ relation: "responsavel" }), "https://app.exemplo").source.url).toMatch(/\/cirurgias\/0b6f2c1e/);
  });

  it("sincronização idempotente: sem mudança, nada a fazer; sumiu do feed, remove", () => {
    const a = item();
    const b = item({ surgery_id: "1b6f2c1e-7d4a-4b8e-9f00-112233445566", surgery_code: "CIR-2026-0008" });
    const hashA = contentHash(buildEvent(a, "https://x"));
    const first = planSync([a, b], [], "https://x");
    expect(first.upserts).toHaveLength(2);
    const existing = [
      { id: "r1", surgery_id: a.surgery_id, content_hash: hashA, status: "sincronizado" as const },
      { id: "r2", surgery_id: "2b6f2c1e-7d4a-4b8e-9f00-112233445566", content_hash: "x", status: "sincronizado" as const },
      { id: "r3", surgery_id: "3b6f2c1e-7d4a-4b8e-9f00-112233445566", content_hash: null, status: "removido" as const },
    ];
    const plan = planSync([a, b], existing, "https://x");
    expect(plan.unchanged).toBe(1);
    expect(plan.upserts.map((u) => u.item.surgery_id)).toEqual([b.surgery_id]);
    expect(plan.removals.map((r) => r.id)).toEqual(["r2"]);
    // Mudou o horário: atualiza.
    expect(planSync([item({ scheduled_start: "2026-12-11T10:00:00Z" })], existing.slice(0, 1), "https://x").upserts).toHaveLength(1);
  });

  it("token cifrado: ida e volta; chave errada ou texto adulterado falham", () => {
    const sealed = encryptToken("1//refresh-token-ficticio", KEY);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("refresh");
    expect(decryptToken(sealed, KEY)).toBe("1//refresh-token-ficticio");
    expect(() => decryptToken(sealed, Buffer.alloc(32, 8).toString("base64"))).toThrow();
    const parts = sealed.split(".");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("A") ? "BB" : "AA");
    expect(() => decryptToken(parts.join("."), KEY)).toThrow();
    expect(() => encryptToken("x", "curta")).toThrow();
  });
});
