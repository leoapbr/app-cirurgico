/**
 * Testes da fatia H (pós-alta): sem data de alta não há pesquisa, disparo no
 * dia seguinte à alta, resposta pelo link sem conta, alerta e tarefa com
 * responsável, opt-out, sem contato, expiração e isolamento entre organizações.
 * Postgres real com RLS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, asAal2, createOrg, createUser, expectDenied, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, secA: TestUser, secViewA: TestUser, adminB: TestUser, medB: TestUser;
let orgA: string, orgB: string, hospital: string, proc: string;

type Q = { id: string; kind: string; text: string; options: string[] };

async function patient(opts: { email?: string | null; phone?: string | null } = {}) {
  const [p] = await as<{ id: string }>(
    medA,
    "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date, email, phone) values ($1, $2, 'Paciente H', '1980-03-02', $3, $4) returning id",
    [orgA, medA.id, opts.email === undefined ? "paciente.h@exemplo.test" : opts.email, opts.phone ?? null],
  );
  return p.id;
}

/** Cirurgia realizada agora: agendada, levada para 3 horas atrás sem gatilhos e marcada como feita. */
async function performed(patientId?: string) {
  const pid = patientId ?? (await patient());
  const [s] = await as<{ id: string }>(
    medA,
    "insert into surgeries (organization_id, patient_id, responsible_doctor_id, hospital_id, scheduled_start) values ($1, $2, $3, $4, now() + interval '1 hour') returning id",
    [orgA, pid, medA.id, hospital],
  );
  await as(medA, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s.id, proc]);
  await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
  await superQuery(
    `begin; set local session_replication_role = replica;
     update surgeries set scheduled_start = now() - interval '3 hours' where id = '${s.id}'; commit;`,
  );
  await as(medA, "update surgeries set status = 'realizada' where id = $1", [s.id]);
  return s.id;
}

const survey = (s: string) =>
  superQuery<{ id: string; status: string; scheduled_for: Date; channel: string | null; questions: Q[] | null; status_note: string | null }>(
    "select * from patient_surveys where surgery_id = $1", [s]).then((r) => r[0]);
const sendDue = (at = "now()") => superQuery<{ n: number }>(`select app_private.send_due_surveys(${at}) as n`).then((r) => r[0].n);
const linkOf = async (s: string) =>
  (await superQuery<{ token: string }>("select l.token from app_private.survey_links l join patient_surveys v on v.id = l.survey_id where v.surgery_id = $1", [s]))[0]?.token;

/** Respostas válidas para as 6 perguntas padrão, com trocas pontuais. */
function answers(qs: Q[], overrides: Record<number, string> = {}) {
  const base = ["Bem", "Leve", "Sim", "Não", "", "Não"];
  return Object.fromEntries(qs.map((q, i) => [q.id, overrides[i] ?? base[i]]));
}

async function sentSurvey(patientId?: string) {
  const s = await performed(patientId);
  await as(secA, "select record_discharge($1, now() - interval '20 hours')", [s]);
  await superQuery("update patient_surveys set scheduled_for = now() - interval '1 minute' where surgery_id = $1", [s]);
  await sendDue();
  return { s, token: (await linkOf(s))!, qs: (await survey(s)).questions! };
}

beforeAll(async () => {
  [adminA, medA, secA, secViewA, adminB, medB] = await Promise.all([
    createUser("h-admin-a"),
    createUser("h-med-a"),
    createUser("h-sec-a"),
    createUser("h-sec-ver"),
    createUser("h-admin-b"),
    createUser("h-med-b"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa H (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta H (fictício)");
  for (const [u, r] of [[medA, "medico"], [secA, "secretaria"], [secViewA, "secretaria"]] as const) {
    await addMember(adminA, orgA, u, [r]);
  }
  await addMember(adminB, orgB, medB, ["medico"]);
  // O envio começa desligado; estes testes usam o envio ligado.
  await as(medA, "select set_survey_sending($1, true)", [orgA]);
  await as(medB, "select set_survey_sending($1, true)", [orgB]);
  const del = "insert into delegations (organization_id, secretary_user_id, doctor_user_id, scope) values ($1, $2, $3, $4)";
  await as(medA, del, [orgA, secA.id, medA.id, "operar"]);
  await as(medA, del, [orgA, secViewA.id, medA.id, "ver"]);
  [{ id: hospital }] = await superQuery<{ id: string }>("select id from hospitals where organization_id is null order by name limit 1");
  [{ id: proc }] = await superQuery<{ id: string }>(
    "select p.id from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'amostra' order by p.description limit 1");
});

afterAll(async () => {
  await pool.end();
});

describe("questionário da organização", () => {
  it("organização nova vem com as 6 perguntas do PRD; médico configura, secretária não", async () => {
    const qs = await as<{ id: string; kind: string; alert_kind: string | null }>(
      secA, "select id, kind, alert_kind from survey_questions where organization_id = $1 order by position", [orgA]);
    expect(qs.map((q) => q.kind)).toEqual(["opcoes", "opcoes", "opcoes", "sim_nao", "texto", "sim_nao"]);
    await as(medA, "update survey_questions set text = 'Como você está hoje?' where id = $1", [qs[0].id]);
    await expectDenied(as(secA, "insert into survey_questions (organization_id, kind, text) values ($1, 'texto', 'Pergunta da secretária')", [orgA]));
    expect(await as(secA, "update survey_questions set active = false where id = $1 returning id", [qs[1].id])).toEqual([]);
    await expectDenied(as(adminA, "insert into survey_questions (organization_id, kind, text) values ($1, 'texto', 'Admin sem MFA')", [orgA]));
    const [extra] = await asAal2<{ id: string }>(
      adminA, "insert into survey_questions (organization_id, kind, text, position, required) values ($1, 'texto', 'Algo mais a contar?', 70, false) returning id", [orgA]);
    await as(medA, "update survey_questions set active = false where id = $1", [extra.id]);
    expect(await as(medB, "select id from survey_questions where organization_id = $1", [orgA])).toEqual([]);
    // Critério de alerta precisa ser uma das opções.
    await expectDenied(as(medA, "insert into survey_questions (organization_id, kind, text, options, alert_options, alert_kind) values ($1, 'opcoes', 'Febre hoje?', '{Sim,Não}', '{Talvez}', 'sintoma')", [orgA]));
  });
});

describe("alta e disparo", () => {
  it("sem data de alta a pesquisa não sai; a cirurgia aparece como realizada sem alta", async () => {
    const s = await performed();
    expect(await survey(s)).toBeUndefined();
    await sendDue("now() + interval '3 days'");
    expect(await survey(s)).toBeUndefined();
    const [sum] = await as<{ realizadas_sem_alta: number }>(medA, "select * from followup_summary($1)", [orgA]);
    expect(sum.realizadas_sem_alta).toBeGreaterThanOrEqual(1);
  });

  it("alta só em cirurgia realizada, nunca no futuro, e só por quem opera", async () => {
    const pid = await patient();
    const [draft] = await as<{ id: string }>(
      medA, "insert into surgeries (organization_id, patient_id, responsible_doctor_id) values ($1, $2, $3) returning id", [orgA, pid, medA.id]);
    expect((await expectDenied(as(medA, "select record_discharge($1, now())", [draft.id]))).message).toMatch(/realizada/);
    const s = await performed(pid);
    expect((await expectDenied(as(medA, "select record_discharge($1, now() + interval '1 day')", [s]))).message).toMatch(/futuro/);
    await expectDenied(as(secViewA, "select record_discharge($1, now())", [s]));
    await expectDenied(as(medB, "select record_discharge($1, now())", [s]));
    await expectDenied(as(medA, "insert into surgery_discharges (surgery_id, organization_id, discharged_at) values ($1, $2, now())", [s, orgA]));
  });

  it("pesquisa agendada para o dia seguinte à alta, às 9h; corrigir a alta reagenda", async () => {
    const s = await performed();
    expect((await as<{ r: string }>(secA, "select record_discharge($1, now() - interval '1 hour') as r", [s]))[0].r).toBe("agendada");
    await as(secA, "select record_discharge($1, now() - interval '2 hours', 'Alta após visita')", [s]);
    const [{ expected }] = await superQuery<{ expected: Date }>(
      "select greatest(app_private.survey_time(discharged_at), now()) as expected from surgery_discharges where surgery_id = $1", [s]);
    const sv = await survey(s);
    expect(Math.abs(sv.scheduled_for.getTime() - expected.getTime())).toBeLessThan(5_000);
    // Dia seguinte, 9h de São Paulo.
    expect(sv.scheduled_for.toISOString()).toMatch(/T12:00:00/);
    expect(await as(secViewA, "select discharged_at, note from surgery_discharges where surgery_id = $1", [s])).toHaveLength(1);
    const events = await as<{ kind: string }>(medA, "select kind from surgery_events where surgery_id = $1 and kind like 'alta%' order by id", [s]);
    expect(events.map((e) => e.kind)).toEqual(["alta_registrada", "alta_corrigida"]);
  });

  it("disparo pela fila: e-mail da paciente, sem dado dela no conteúdo, link fora da API", async () => {
    const { s, token, qs } = await sentSurvey();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(qs).toHaveLength(6);
    const sv = await survey(s);
    expect([sv.status, sv.channel]).toEqual(["enviada", "email"]);
    const [n] = await superQuery<{ recipient: string; payload: Record<string, unknown>; category: string }>(
      "select recipient, payload, category from notifications where surgery_id = $1 and template = 'pesquisa_pos_alta'", [s]);
    expect(n.recipient).toBe("paciente.h@exemplo.test");
    expect(Object.keys(n.payload).sort()).toEqual(["expires", "org"]);
    expect(JSON.stringify(n.payload)).not.toMatch(/Paciente H|[0-9a-f]{64}/);
    // Hash do link não sai pela API; o link em claro, só para quem opera.
    await expectDenied(as(medA, "select token_hash from patient_surveys where surgery_id = $1", [s]));
    await expectDenied(as(medA, "select * from app_private.survey_links"));
    expect((await as<{ t: string }>(secA, "select survey_link_token($1) as t", [s]))[0].t).toBe(token);
    expect((await as<{ t: string | null }>(secViewA, "select survey_link_token($1) as t", [s]))[0].t).toBeNull();
    // Rodar de novo não duplica.
    expect(await sendDue()).toBe(0);
  });

  it("sem contato e opt-out ficam registrados; reenviar depois de corrigir", async () => {
    const pid = await patient({ email: null, phone: null });
    const s = await performed(pid);
    await as(secA, "select record_discharge($1, now() - interval '1 day')", [s]);
    await superQuery("update patient_surveys set scheduled_for = now() where surgery_id = $1", [s]);
    await sendDue();
    expect((await survey(s)).status).toBe("sem_contato");
    expect((await as<{ c: string | null }>(secViewA, "select survey_channel($1) as c", [s]))[0].c).toBeNull();
    await as(medA, "update patients set phone = '(11) 98888-7777' where id = $1", [pid]);
    expect((await as<{ c: string | null }>(secViewA, "select survey_channel($1) as c", [s]))[0].c).toBe("whatsapp");
    expect((await as<{ c: string | null }>(medB, "select survey_channel($1) as c", [s]))[0].c).toBeNull();
    expect((await as<{ r: string }>(secA, "select send_survey_now($1) as r", [s]))[0].r).toBe("enviada");
    expect((await survey(s)).channel).toBe("whatsapp");
    // WhatsApp sem modelo aprovado: a fila mostra a falha.
    await superQuery("select app_private.dispatch_notifications()");
    const [n] = await superQuery<{ status: string; error: string }>(
      "select status, error from notifications where surgery_id = $1 and template = 'pesquisa_pos_alta'", [s]);
    expect(n).toMatchObject({ status: "falhou", error: expect.stringMatching(/não aprovado/) });

    const pid2 = await patient();
    await expectDenied(as(secViewA, "select set_survey_opt_out($1, true)", [pid2]));
    await as(secA, "select set_survey_opt_out($1, true)", [pid2]);
    const s2 = await performed(pid2);
    await as(secA, "select record_discharge($1, now() - interval '1 day')", [s2]);
    await superQuery("update patient_surveys set scheduled_for = now() where surgery_id = $1", [s2]);
    await sendDue();
    expect(await survey(s2)).toMatchObject({ status: "bloqueada", status_note: expect.stringMatching(/não receber/) });
  });
});

describe("resposta da paciente", () => {
  it("abre pelo link sem conta, sem ver critérios de alerta; link errado não abre", async () => {
    const { token } = await sentSurvey();
    const [p] = await as<{ organization_name: string; status: string; questions: Record<string, unknown>[] }>(
      null, "select * from get_patient_survey($1)", [token]);
    expect(p.organization_name).toBe("Clínica Alfa H (fictícia)");
    expect(p.status).toBe("enviada");
    expect(Object.keys(p.questions[0]).sort()).toEqual(["id", "kind", "options", "required", "text"]);
    expect(await as(null, "select * from get_patient_survey($1)", ["x".repeat(64)])).toEqual([]);
    await expectDenied(as(null, "select * from patient_surveys"));
  });

  it("valida as respostas; resposta sem alerta não abre tarefa; só responde uma vez", async () => {
    const { s, token, qs } = await sentSurvey();
    const bad = answers(qs, { 1: "Insuportável" });
    expect((await expectDenied(as(null, "select answer_patient_survey($1, $2)", [token, bad]))).message).toMatch(/Resposta inválida/);
    const missing = answers(qs);
    delete missing[qs[0].id];
    expect((await expectDenied(as(null, "select answer_patient_survey($1, $2)", [token, missing]))).message).toMatch(/Responda/);
    const [r] = await as<{ r: { status: string } }>(null, "select answer_patient_survey($1, $2) as r", [token, answers(qs)]);
    expect(r.r.status).toBe("respondida");
    expect((await survey(s)).status).toBe("respondida");
    expect(await superQuery("select id from followup_alerts where surgery_id = $1", [s])).toEqual([]);
    expect((await expectDenied(as(null, "select answer_patient_survey($1, $2)", [token, answers(qs)]))).message).toMatch(/já foi respondida|não encontrada/);
    expect(await linkOf(s)).toBeUndefined();
  });

  it("dor intensa: alerta alto, tarefa para o médico hoje e aviso no app", async () => {
    const { s, token, qs } = await sentSurvey();
    await as(null, "select answer_patient_survey($1, $2)", [token, answers(qs, { 1: "Intensa", 4: "Posso tomar banho?" })]);
    const [a] = await as<{ id: string; kind: string; priority: string; reasons: string[]; status: string }>(
      secViewA, "select * from followup_alerts where surgery_id = $1", [s]);
    expect([a.kind, a.priority, a.status]).toEqual(["sintoma", "alta", "aberto"]);
    expect(a.reasons).toEqual(["Está sentindo dor? Intensa", "Enviou uma dúvida"]);
    const [t] = await as<{ responsible_user_id: string; priority: string; due_on: Date; alert_id: string }>(
      medA, "select * from followup_tasks where surgery_id = $1", [s]);
    expect(t).toMatchObject({ responsible_user_id: medA.id, priority: "alta", alert_id: a.id });
    const notified = await superQuery<{ recipient_user_id: string }>(
      "select recipient_user_id from notifications where surgery_id = $1 and template = 'alerta_pos_alta' order by recipient_user_id", [s]);
    expect(notified.map((n) => n.recipient_user_id).sort()).toEqual([medA.id, secA.id, secViewA.id].sort());
    // Quem viu e quem resolveu.
    await as(secViewA, "select mark_alert_seen($1)", [a.id]);
    await expectDenied(as(secViewA, "select resolve_alert($1, 'Liguei para a paciente')", [a.id]));
    await expectDenied(as(medB, "select mark_alert_seen($1)", [a.id]));
    expect((await expectDenied(as(medA, "select resolve_alert($1, '')", [a.id]))).message).toMatch(/o que foi feito/);
    await as(medA, "select resolve_alert($1, 'Liguei, orientei analgesia e retorno amanhã')", [a.id]);
    const [done] = await superQuery<{ status: string; seen_by: string; resolved_by: string }>("select * from followup_alerts where id = $1", [a.id]);
    expect(done).toMatchObject({ status: "resolvido", seen_by: secViewA.id, resolved_by: medA.id });
  });

  it("pedido de contato vai para a secretária", async () => {
    const { s, token, qs } = await sentSurvey();
    await as(null, "select answer_patient_survey($1, $2)", [token, answers(qs, { 5: "Sim" })]);
    const [a] = await superQuery<{ kind: string; contact_requested: boolean }>("select * from followup_alerts where surgery_id = $1", [s]);
    expect(a).toMatchObject({ kind: "contato", contact_requested: true });
    const [t] = await superQuery<{ responsible_user_id: string; title: string }>("select * from followup_tasks where surgery_id = $1", [s]);
    expect(t).toMatchObject({ responsible_user_id: secA.id, title: "Entrar em contato com a paciente" });
  });

  it("link expira em 7 dias", async () => {
    const { s, token, qs } = await sentSurvey();
    await superQuery("select app_private.expire_surveys(now() + interval '8 days')");
    expect((await survey(s)).status).toBe("expirada");
    expect((await expectDenied(as(null, "select answer_patient_survey($1, $2)", [token, answers(qs)]))).message).toMatch(/não está mais disponível/);
  });
});

describe("exclusão da paciente", () => {
  it("cirurgia anonimizada perde pesquisa e alerta; a tarefa fica, sem vínculo", async () => {
    const pid = await patient();
    const { s, token, qs } = await sentSurvey(pid);
    await as(null, "select answer_patient_survey($1, $2)", [token, answers(qs, { 0: "Não estou me sentindo bem", 4: "Dúvida com nome" })]);
    const [{ id: req }] = await as<{ id: string }>(medA, "select request_patient_erasure($1, 'Pedido da titular por e-mail, protocolo 88') as id", [pid]);
    await asAal2(adminA, "select decide_patient_erasure($1, true, null)", [req]);
    expect(await superQuery("select id from patient_surveys where surgery_id = $1", [s])).toEqual([]);
    expect(await superQuery("select id from followup_alerts where surgery_id = $1", [s])).toEqual([]);
    const tasks = await superQuery<{ alert_id: string | null }>("select alert_id from followup_tasks where surgery_id = $1", [s]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].alert_id).toBeNull();
  });
});

describe("tarefas e painel", () => {
  it("quem opera cria e conclui tarefas; quem só vê, não; outra organização, nada", async () => {
    const s = await performed();
    const [t] = await as<{ id: string; status: string }>(
      secA, "insert into followup_tasks (surgery_id, title, responsible_user_id, due_on) values ($1, '  Ligar   para a paciente ', $2, current_date) returning id, status", [s, secA.id]);
    expect(t.status).toBe("aberta");
    expect((await superQuery<{ title: string }>("select title from followup_tasks where id = $1", [t.id]))[0].title).toBe("Ligar para a paciente");
    await expectDenied(as(secViewA, "insert into followup_tasks (surgery_id, title) values ($1, 'Da secretária que só vê')", [s]));
    await expectDenied(as(secA, "insert into followup_tasks (surgery_id, title, responsible_user_id) values ($1, 'Responsável de fora', $2)", [s, medB.id]));
    await expectDenied(as(secA, "insert into followup_tasks (surgery_id, title, status) values ($1, 'Já nasce feita', 'concluida')", [s]));
    await as(secA, "update followup_tasks set status = 'concluida', note = 'Feito' where id = $1", [t.id]);
    const [done] = await superQuery<{ done_by: string; done_at: Date | null }>("select * from followup_tasks where id = $1", [t.id]);
    expect(done.done_by).toBe(secA.id);
    expect(await as(medB, "select id from followup_tasks where id = $1", [t.id])).toEqual([]);
    expect(await as(medB, "update followup_tasks set status = 'cancelada' where id = $1 returning id", [t.id])).toEqual([]);
    await expectDenied(as(medA, "delete from followup_tasks where id = $1", [t.id]));
  });

  it("painel: números para quem acompanha e para o admin com MFA; nada para outra organização", async () => {
    const [m] = await as<{ pesquisas_enviadas: number; respondidas: number; alertas_resolvidos: number; pedidos_contato: number }>(
      medA, "select * from followup_summary($1)", [orgA]);
    expect(m.pesquisas_enviadas).toBeGreaterThanOrEqual(5);
    expect(m.respondidas).toBeGreaterThanOrEqual(3);
    expect(m.alertas_resolvidos).toBe(1);
    expect(m.pedidos_contato).toBe(1);
    const [adm] = await asAal2<{ pesquisas_enviadas: number }>(adminA, "select * from followup_summary($1)", [orgA]);
    expect(adm.pesquisas_enviadas).toBe(m.pesquisas_enviadas);
    expect(await as(adminA, "select id from patient_surveys")).toEqual([]);
    expect(await as(medB, "select * from followup_summary($1)", [orgA])).toEqual([]);
  });
});

describe("chave de envio do questionário", () => {
  it("começa desligada; desligada não agenda, cancela as agendadas e recusa reenvio; só médico ou admin com MFA muda", async () => {
    const fresh = await createOrg(adminB, "Organização nova H (fictícia)");
    expect((await as<{ on: boolean }>(adminB, "select survey_sending_enabled($1) as on", [fresh]))[0].on).toBe(false);
    expect((await as<{ on: boolean }>(medB, "select survey_sending_enabled($1) as on", [orgA]))[0].on).toBe(false);

    await expectDenied(as(secA, "select set_survey_sending($1, false)", [orgA]));
    await expectDenied(as(adminA, "select set_survey_sending($1, false)", [orgA]));
    await expectDenied(as(medB, "select set_survey_sending($1, false)", [orgA]));

    // Uma agendada antes de desligar é cancelada na rodada seguinte.
    const pending = await performed();
    await as(secA, "select record_discharge($1, now() - interval '1 hour')", [pending]);
    expect((await survey(pending)).status).toBe("agendada");
    await asAal2(adminA, "select set_survey_sending($1, false)", [orgA]);
    expect((await as<{ on: boolean }>(secA, "select survey_sending_enabled($1) as on", [orgA]))[0].on).toBe(false);
    await superQuery("update patient_surveys set scheduled_for = now() - interval '1 minute' where surgery_id = $1", [pending]);
    await sendDue();
    expect((await survey(pending)).status).toBe("cancelada");

    // Desligada: a alta é registrada, mas sem pesquisa; reenviar é recusado.
    const s = await performed();
    expect((await as<{ r: string }>(secA, "select record_discharge($1, now() - interval '1 hour') as r", [s]))[0].r).toBe("sem_pesquisa");
    expect(await survey(s)).toBeUndefined();
    expect((await expectDenied(as(secA, "select send_survey_now($1)", [pending]))).message).toMatch(/desativado/);

    // Religada: o reenvio volta a funcionar.
    await as(medA, "select set_survey_sending($1, true)", [orgA]);
    expect(["enviada", "sem_contato"]).toContain((await as<{ r: string }>(secA, "select send_survey_now($1) as r", [pending]))[0].r);
  });
});
