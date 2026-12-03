/**
 * Testes da fatia G (comunicação em sandbox): fila, lembretes, modelos,
 * opt-out, falha de provedor e reenvio, duplicidade, avisos no app e
 * isolamento entre organizações. Postgres real com RLS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, createOrg, createUser, expectDenied, newToken, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, secA: TestUser, secViewA: TestUser, anest: TestUser, instr: TestUser, adminB: TestUser, medB: TestUser;
let orgA: string, orgB: string, hospital: string, proc: string, patientA: string;
let profAnest: string, profInstr: string, profFail: string;

type N = {
  id: string;
  channel: string;
  template: string;
  status: string;
  recipient: string;
  recipient_user_id: string | null;
  attempts: number;
  error: string | null;
  category: string;
  payload: Record<string, unknown>;
  next_attempt_at: Date | null;
};

const SP = (local: string) => `${local}-03:00`;

async function professional(name: string, email: string, linkTo?: TestUser) {
  const [p] = await as<{ id: string }>(
    medA, "insert into professionals (organization_id, full_name, email, default_role) values ($1, $2, $3, 'anestesista') returning id", [orgA, name, email]);
  if (linkTo) {
    const { token, hash } = newToken();
    await as(medA, "insert into professional_invitations (organization_id, professional_id, token_hash) values ($1, $2, $3)", [orgA, p.id, hash]);
    await as(linkTo, "select accept_professional_invitation($1)", [token]);
  }
  return p.id;
}

/** Cirurgia agendada com a equipe indicada já confirmada. */
async function surgery(start: string, team: [string, string][] = []) {
  const [s] = await as<{ id: string }>(
    medA,
    "insert into surgeries (organization_id, patient_id, responsible_doctor_id, hospital_id, scheduled_start) values ($1, $2, $3, $4, $5) returning id",
    [orgA, patientA, medA.id, hospital, start],
  );
  await as(medA, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s.id, proc]);
  await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
  for (const [prof, role] of team) {
    const [{ id }] = await as<{ id: string }>(medA, "select add_team_member($1, $2, $3::team_role) as id", [s.id, prof, role]);
    await as(medA, "select record_team_response($1, true, 'Confirmou por telefone')", [id]);
  }
  return s.id;
}

const queue = (s: string) =>
  superQuery<N>("select * from notifications where surgery_id = $1 and queued order by created_at, channel", [s]);
const reminders = (at: string) => superQuery<{ n: number }>("select app_private.enqueue_reminders($1) as n", [SP(at)]).then((r) => r[0].n);
const dispatch = () => superQuery<{ n: number }>("select app_private.dispatch_notifications() as n").then((r) => r[0].n);

beforeAll(async () => {
  [adminA, medA, secA, secViewA, anest, instr, adminB, medB] = await Promise.all([
    createUser("g-admin-a"),
    createUser("g-med-a"),
    createUser("g-sec-a"),
    createUser("g-sec-ver"),
    createUser("g-anest"),
    createUser("g-instr"),
    createUser("g-admin-b"),
    createUser("g-med-b"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa G (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta G (fictício)");
  for (const [u, r] of [[medA, "medico"], [secA, "secretaria"], [secViewA, "secretaria"]] as const) {
    await addMember(adminA, orgA, u, [r]);
  }
  await addMember(adminB, orgB, medB, ["medico"]);
  const del = "insert into delegations (organization_id, secretary_user_id, doctor_user_id, scope) values ($1, $2, $3, $4)";
  await as(medA, del, [orgA, secA.id, medA.id, "operar"]);
  await as(medA, del, [orgA, secViewA.id, medA.id, "ver"]);

  [{ id: hospital }] = await superQuery<{ id: string }>("select id from hospitals where organization_id is null order by name limit 1");
  [{ id: proc }] = await superQuery<{ id: string }>(
    "select p.id from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'amostra' order by p.description limit 1");
  [{ id: patientA }] = await as<{ id: string }>(
    medA, "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, 'Paciente G', '1985-06-01') returning id",
    [orgA, medA.id]);
  profAnest = await professional("Dra. Ana Anestesista G", anest.email, anest);
  profInstr = await professional("Igor Instrumentador G", instr.email, instr);
  profFail = await professional("Aux Falha", "aux@falha.invalid");
});

afterAll(async () => {
  await pool.end();
});

describe("lembretes à equipe", () => {
  it("1 dia antes: e-mail e aviso no app para quem confirmou, uma vez só", async () => {
    const s = await surgery(SP("2030-03-10T10:00:00"), [[profAnest, "anestesista"], [profInstr, "instrumentador"]]);
    expect(await reminders("2030-03-09T07:00:00")).toBe(0); // antes das 8h do dia anterior
    await reminders("2030-03-09T09:00:00");
    const rows = (await queue(s)).filter((n) => n.template === "lembrete_1d");
    expect(rows.map((n) => n.channel).sort()).toEqual(["email", "email", "interno", "interno"]);
    expect(rows.every((n) => n.category === "acompanhamento")).toBe(true);
    // Sem dado da paciente no payload.
    expect(Object.keys(rows[0].payload).sort()).toEqual(["code", "hospital", "role", "when"]);
    expect(JSON.stringify(rows.map((r) => r.payload))).not.toMatch(/Paciente G/);
    // Duplicidade: rodar de novo não repete.
    await reminders("2030-03-09T10:00:00");
    expect((await queue(s)).filter((n) => n.template === "lembrete_1d")).toHaveLength(4);
  });

  it("dias antes segue a configuração da organização; 0 desliga", async () => {
    const s = await surgery(SP("2030-04-20T10:00:00"), [[profAnest, "anestesista"]]);
    await reminders("2030-04-13T09:00:00");
    expect((await queue(s)).some((n) => n.template === "lembrete_7d")).toBe(true);

    await superQuery("update organizations set settings = settings || '{\"reminder_days\": 3}' where id = $1", [orgA]);
    const s2 = await surgery(SP("2030-05-20T10:00:00"), [[profAnest, "anestesista"]]);
    await reminders("2030-05-13T09:00:00");
    expect((await queue(s2)).some((n) => n.template === "lembrete_7d")).toBe(false);
    await reminders("2030-05-17T09:00:00");
    expect((await queue(s2)).some((n) => n.template === "lembrete_7d")).toBe(true);
    await superQuery("update organizations set settings = settings || '{\"reminder_days\": 0}' where id = $1", [orgA]);
    const s3 = await surgery(SP("2030-06-20T10:00:00"), [[profAnest, "anestesista"]]);
    for (const d of ["13", "17", "19"]) await reminders(`2030-06-${d}T09:00:00`);
    expect((await queue(s3)).map((n) => n.template)).not.toContain("lembrete_7d");
    await superQuery("update organizations set settings = settings - 'reminder_days' where id = $1", [orgA]);
  });
});

describe("despacho em sandbox", () => {
  it("envia no sandbox; opt-out bloqueia lembrete mas não o transacional", async () => {
    await as(anest, "insert into notification_preferences (user_id, email_reminders) values ($1, false)", [anest.id]);
    const s = await surgery(SP("2030-07-10T10:00:00"), [[profAnest, "anestesista"], [profInstr, "instrumentador"]]);
    await reminders("2030-07-09T09:00:00");
    await dispatch();
    const rows = await queue(s);
    const email = (u: TestUser, t: string) => rows.find((n) => n.channel === "email" && n.recipient_user_id === u.id && n.template === t)!;
    expect(email(instr, "lembrete_1d").status).toBe("sandbox");
    expect(email(anest, "lembrete_1d").status).toBe("bloqueado");
    // Confirmação da escala (transacional) sai mesmo com opt-out de lembretes.
    expect(email(anest, "confirmacao_escala").status).toBe("sandbox");
    // Preferência é só da própria pessoa.
    await expectDenied(as(instr, "update notification_preferences set email_reminders = true where user_id = $1 returning user_id", [anest.id]).then((r) => {
      if (!r.length) throw new Error("negado");
    }));
    expect(await as(instr, "select * from notification_preferences")).toEqual([]);
  });

  it("falha do provedor volta para a fila, até 3 tentativas; reenvio manual por quem opera", async () => {
    const s = await surgery(SP("2030-08-10T10:00:00"), [[profFail, "auxiliar"]]);
    await reminders("2030-08-09T09:00:00");
    await dispatch();
    let n = (await queue(s)).find((r) => r.template === "lembrete_1d")!;
    expect(n).toMatchObject({ status: "pendente", attempts: 1 });
    expect(n.next_attempt_at!.getTime()).toBeGreaterThan(Date.now());
    for (let i = 0; i < 2; i++) {
      await superQuery("update notifications set next_attempt_at = now() - interval '1 minute' where id = $1", [n.id]);
      await dispatch();
    }
    n = (await queue(s)).find((r) => r.id === n.id)!;
    expect(n).toMatchObject({ status: "falhou", attempts: 3 });
    expect(n.error).toMatch(/Provedor recusou/);
    await dispatch();
    expect((await queue(s)).find((r) => r.id === n.id)!.attempts).toBe(3); // não tenta de novo sozinho

    await expectDenied(as(secViewA, "select retry_notification($1)", [n.id]));
    await expectDenied(as(medB, "select retry_notification($1)", [n.id]));
    const [{ r }] = await as<{ r: string }>(secA, "select retry_notification($1) as r", [n.id]);
    expect(r).toBe("pendente");
    expect((await queue(s)).find((x) => x.id === n.id)!.attempts).toBe(1);
  });

  it("modelo inválido, sem os dados exigidos ou não aprovado não sai", async () => {
    const s = await surgery(SP("2030-09-10T10:00:00"));
    const ins = (template: string, channel: string, payload: object, key: string) =>
      superQuery<{ id: string }>(
        `insert into notifications (organization_id, surgery_id, channel, recipient, template, idempotency_key, queued, attempts, payload)
         values ($1, $2, $3, 'pessoa@exemplo.test', $4, $5, true, 0, $6) returning id`,
        [orgA, s, channel, template, key, JSON.stringify(payload)],
      ).then((r) => r[0].id);
    const bad = await ins("nao_existe", "email", {}, `teste:invalido:${s}`);
    const missing = await ins("lembrete_1d", "email", { code: "X" }, `teste:faltando:${s}`);
    const unapproved = await ins("lembrete_1d", "whatsapp", { code: "X", when: "a", hospital: "b", role: "c" }, `teste:wa:${s}`);
    await dispatch();
    const rows = await queue(s);
    expect(rows.find((r) => r.id === bad)).toMatchObject({ status: "falhou", error: expect.stringMatching(/Modelo inválido/) });
    expect(rows.find((r) => r.id === missing)!.error).toMatch(/faltam .*when/);
    expect(rows.find((r) => r.id === unapproved)!.error).toMatch(/não aprovado/);
  });
});

describe("avisos no app", () => {
  it("resposta da equipe avisa médico e secretária, menos quem registrou", async () => {
    const s = await surgery(SP("2030-10-10T10:00:00"));
    const [{ id }] = await as<{ id: string }>(secA, "select add_team_member($1, $2, 'anestesista') as id", [s, profAnest]);
    await as(secA, "select record_team_response($1, false, 'Viagem')", [id]);
    const inbox = await superQuery<{ recipient_user_id: string; payload: { response: string } }>(
      "select recipient_user_id, payload from notifications where surgery_id = $1 and template = 'equipe_respondeu'", [s]);
    expect(inbox.map((r) => r.recipient_user_id).sort()).toEqual([medA.id, secViewA.id].sort());
    expect(inbox[0].payload.response).toBe("recusado");

    // Cada um vê os próprios avisos; outra organização não vê nada.
    const mine = await as<{ id: string; read_at: string | null }>(
      medA, "select id, read_at from notifications where recipient_user_id = $1 and channel = 'interno' and surgery_id = $2", [medA.id, s]);
    expect(mine).toHaveLength(1);
    expect(await as(medB, "select id from notifications where surgery_id = $1", [s])).toEqual([]);
    expect(await as(anest, "select id from notifications where recipient_user_id = $1 and surgery_id = $2", [medA.id, s])).toEqual([]);
    const [{ n }] = await as<{ n: number }>(medA, "select mark_notifications_read() as n");
    expect(n).toBeGreaterThanOrEqual(1);
    expect((await as<{ read_at: string | null }>(medA, "select read_at from notifications where id = $1", [mine[0].id]))[0].read_at).not.toBeNull();
    // Só marca os próprios.
    expect((await as<{ n: number }>(secA, "select mark_notifications_read($1) as n", [[mine[0].id]]))[0].n).toBe(0);
  });

  it("cancelamento avisa equipe e gestores e cancela lembretes na fila", async () => {
    const s = await surgery(SP("2030-11-10T10:00:00"), [[profInstr, "instrumentador"]]);
    // Lembrete agendado para depois (ainda na fila).
    await superQuery(
      `insert into notifications (organization_id, surgery_id, channel, recipient, template, idempotency_key, queued, attempts, category, scheduled_for, payload)
       values ($1, $2, 'email', 'x@exemplo.test', 'lembrete_dia', $3, true, 0, 'acompanhamento', now() + interval '1 day', '{}')`,
      [orgA, s, `teste:fila:${s}`]);
    await as(secA, "update surgeries set status = 'cancelada', cancel_reason = 'pedido_paciente', cancel_note = 'Paciente pediu adiamento' where id = $1", [s]);
    const rows = await queue(s);
    const cancelled = rows.filter((r) => r.template === "cirurgia_cancelada").map((r) => r.recipient_user_id).sort();
    expect(cancelled).toEqual([medA.id, secViewA.id, instr.id].sort());
    expect(rows.find((r) => r.template === "lembrete_dia")!.status).toBe("cancelado");
  });

  it("reagendamento avisa com a data antiga e a nova", async () => {
    const s = await surgery(SP("2030-12-10T10:00:00"), [[profInstr, "instrumentador"]]);
    await as(medA, "update surgeries set scheduled_start = $2 where id = $1", [s, SP("2030-12-12T10:00:00")]);
    const row = (await queue(s)).find((r) => r.template === "cirurgia_reagendada" && r.recipient_user_id === instr.id)!;
    expect(row.payload).toMatchObject({ when: "12/12/2030 às 10:00", old_when: "10/12/2030 às 10:00" });
    expect((await queue(s)).some((r) => r.template === "cirurgia_reagendada" && r.recipient_user_id === medA.id)).toBe(false);
  });

  it("checklist: item manual vencendo vira aviso ao responsável, uma vez por prazo", async () => {
    const s = await surgery(SP("2031-01-20T10:00:00"));
    const [item] = await superQuery<{ id: string; title: string }>(
      "select id, title from surgery_checklist_items where surgery_id = $1 and check_kind = 'manual' order by position limit 1", [s]);
    await as(medA, "update surgery_checklist_items set responsible_user_id = $2, due_on = '2031-01-15' where id = $1", [item.id, secA.id]);
    const run = (at: string) => superQuery("select app_private.enqueue_checklist_reminders($1)", [SP(at)]);
    await run("2031-01-10T09:00:00");
    expect((await queue(s)).filter((r) => r.template === "checklist_prazo")).toHaveLength(0);
    await run("2031-01-14T09:00:00");
    await run("2031-01-14T15:00:00");
    // Outros itens do modelo também vencem nesse dia; olhamos só o que foi movido.
    const rows = (await queue(s)).filter((r) => r.template === "checklist_prazo" && r.payload.item === item.title);
    expect(rows.map((r) => r.recipient_user_id)).toEqual([secA.id]);
  });
});
