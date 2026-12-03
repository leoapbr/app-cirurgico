import { describe, expect, it } from "vitest";
import { maskRecipient, notificationHref, renderNotification } from "@/lib/communication";

const base = { code: "CIR-2030-0001", when: "10/03/2030 às 10:00", hospital: "Hospital Fictício", role: "anestesista" };

describe("comunicação", () => {
  it("monta os textos sem dado da paciente", () => {
    expect(renderNotification("lembrete_1d", base)).toEqual({
      title: "Amanhã: cirurgia CIR-2030-0001",
      body: "10/03/2030 às 10:00, Hospital Fictício. Você está na equipe como anestesista. Confira a preparação no app.",
    });
    expect(renderNotification("equipe_respondeu", { ...base, professional: "Dra. Ana", response: "recusado" }).title).toBe("Dra. Ana recusou a cirurgia CIR-2030-0001");
    expect(renderNotification("cirurgia_reagendada", { ...base, old_when: "08/03/2030 às 10:00" }).body).toMatch(/de 08\/03\/2030 às 10:00 para 10\/03\/2030/);
    expect(renderNotification("checklist_prazo", { code: "C1", item: "Exames", due: "01/03/2030", overdue: true }).title).toBe("Vencido: Exames");
    expect(renderNotification("modelo_desconhecido", {})).toEqual({ title: "modelo_desconhecido", body: "" });
  });

  it("mascara destinatário e leva ao lugar certo", () => {
    expect(maskRecipient("email", "fulana@exemplo.test")).toBe("fu•••@exemplo.test");
    expect(maskRecipient("whatsapp", "+55 (11) 99999-1234")).toBe("•••• 1234");
    expect(maskRecipient("interno", "app")).toBe("no app");
    expect(notificationHref({ template: "checklist_prazo", surgery_id: "s1" }, true)).toBe("/cirurgias/s1?aba=checklist");
    expect(notificationHref({ template: "lembrete_1d", surgery_id: "s1" }, false)).toBe("/minhas-participacoes");
    expect(notificationHref({ template: "lembrete_1d", surgery_id: null }, true)).toBeNull();
  });
});
