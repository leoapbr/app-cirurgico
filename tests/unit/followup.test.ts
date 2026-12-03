import { describe, expect, it } from "vitest";
import { renderNotification, notificationHref } from "@/lib/communication";
import { answerText, dischargeSchema, isAlertAnswer, parseOptions, questionSchema, responseRate, taskSchema, type SurveyQuestion } from "@/lib/followup";

const pain: SurveyQuestion = { id: "q2", kind: "opcoes", text: "Está sentindo dor?", options: ["Não", "Leve", "Intensa"], required: true, alert_options: ["Intensa"], alert_kind: "sintoma" };
const doubt: SurveyQuestion = { id: "q5", kind: "texto", text: "Tem alguma dúvida?", options: [], required: false, alert_options: [], alert_kind: "duvida" };

describe("pós-alta: respostas", () => {
  it("marca a resposta que bate com o critério de alerta", () => {
    expect(isAlertAnswer(pain, { q2: "Intensa" })).toBe(true);
    expect(isAlertAnswer(pain, { q2: "Leve" })).toBe(false);
    expect(isAlertAnswer(doubt, { q5: "Posso dirigir?" })).toBe(true);
    expect(isAlertAnswer(doubt, { q5: "  " })).toBe(false);
    expect(answerText(doubt, {})).toBe("—");
  });

  it("taxa de resposta sobre as enviadas", () => {
    expect(responseRate({ pesquisas_enviadas: 0, respondidas: 0 })).toBeNull();
    expect(responseRate({ pesquisas_enviadas: 3, respondidas: 2 })).toBe(67);
  });
});

describe("pós-alta: formulários", () => {
  it("questionário: opções por linha, critério precisa ser uma opção e ter tipo", () => {
    expect(parseOptions("Sim\n Não ;Talvez\n\n")).toEqual(["Sim", "Não", "Talvez"]);
    const ok = questionSchema.parse({ kind: "opcoes", text: "Como está a cicatriz?", options: "Boa\nCom vermelhidão", alert_options: "Com vermelhidão", alert_kind: "sintoma", required: "on", position: "70" });
    expect(ok).toMatchObject({ options: ["Boa", "Com vermelhidão"], alert_options: ["Com vermelhidão"], required: true, position: 70 });
    expect(questionSchema.safeParse({ kind: "opcoes", text: "Como está a cicatriz?", options: "Boa", alert_options: "", alert_kind: "", position: 1 }).success).toBe(false);
    expect(questionSchema.safeParse({ kind: "sim_nao", text: "Teve febre hoje?", options: "", alert_options: "Talvez", alert_kind: "sintoma", position: 1 }).success).toBe(false);
    expect(questionSchema.safeParse({ kind: "sim_nao", text: "Teve febre hoje?", options: "", alert_options: "Sim", alert_kind: "", position: 1 }).success).toBe(false);
    const text = questionSchema.parse({ kind: "texto", text: "Algo mais a contar?", options: "x\ny", alert_options: "", alert_kind: "duvida", position: 1 });
    expect(text.options).toEqual([]);
    expect(text.required).toBe(false);
  });

  it("alta e tarefa", () => {
    const id = "6f1f3c1e-1b2a-4c3d-8e9f-0a1b2c3d4e5f";
    expect(dischargeSchema.safeParse({ surgery_id: id, date: "2026-12-03", time: "14:30", note: "" }).data?.note).toBeNull();
    expect(dischargeSchema.safeParse({ surgery_id: id, date: "03/12/2026", time: "14:30" }).success).toBe(false);
    expect(taskSchema.safeParse({ surgery_id: id, title: "Li", priority: "alta" }).success).toBe(false);
    expect(taskSchema.parse({ surgery_id: id, title: "Ligar para a paciente", priority: "media", responsible_user_id: "", due_on: "" }))
      .toMatchObject({ responsible_user_id: null, due_on: null });
  });
});

describe("pós-alta: avisos", () => {
  it("texto sem dado da paciente e link para a aba Pós-alta", () => {
    expect(renderNotification("alerta_pos_alta", { code: "C-2026-0007", kind: "contato" }).title).toBe("Alerta do pós-alta: cirurgia C-2026-0007");
    expect(renderNotification("pesquisa_pos_alta", { org: "Clínica X", expires: "10/12/2026" }).body).toMatch(/10\/12\/2026/);
    expect(notificationHref({ template: "alerta_pos_alta", surgery_id: "s1" }, true)).toBe("/cirurgias/s1?aba=pos-alta");
  });
});
