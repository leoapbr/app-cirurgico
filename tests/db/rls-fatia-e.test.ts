/**
 * Testes da fatia E (equipe e agenda): montar equipe, convites por link sem
 * conta, visão reduzida do convidado, subestado da equipe, conflitos entre
 * organizações, avisos idempotentes e Google Agenda (só a parte do banco).
 * Mesma abordagem das fatias anteriores: Postgres real com RLS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, asAal2, createOrg, createUser, expectDenied, newToken, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, med2A: TestUser, secA: TestUser, secViewA: TestUser, secNoDelA: TestUser;
let anestB: TestUser, instrA: TestUser, medB: TestUser, outsider: TestUser;
let orgA: string, orgB: string;
let hospital: string, proc: string;
let patientA: string, patientB: string;
let profAnest: string, profInstr: string, profNoAccount: string, profNoEmail: string, profAnestInB: string;

const future = (days: number, hour = 10) => {
  const d = new Date(Date.now() + days * 86400000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00-03:00`;
};

const insertPatient = (user: TestUser, org: string, doctor: string, name: string) =>
  as<{ id: string }>(
    user,
    "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, $3, '1985-06-01') returning id",
    [org, doctor, name],
  ).then((r) => r[0].id);

/** Cirurgia com hospital, data e procedimento; agendada se pedido. */
async function surgery(user: TestUser, org: string, patient: string, doctor: TestUser, start: string, schedule = true) {
  const [s] = await as<{ id: string }>(
    user,
    "insert into surgeries (organization_id, patient_id, responsible_doctor_id, hospital_id, scheduled_start) values ($1, $2, $3, $4, $5) returning id",
    [org, patient, doctor.id, hospital, start],
  );
  await as(user, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s.id, proc]);
  if (schedule) await as(user, "update surgeries set status = 'agendada' where id = $1", [s.id]);
  return s.id;
}

/** Cadastro no diretório, opcionalmente já vinculado à conta (convite de vínculo aceito). */
async function professional(by: TestUser, org: string, name: string, email: string | null, linkTo?: TestUser) {
  const [p] = await as<{ id: string }>(
    by,
    "insert into professionals (organization_id, full_name, email, default_role) values ($1, $2, $3, 'anestesista') returning id",
    [org, name, email],
  );
  if (linkTo) {
    const { token, hash } = newToken();
    await as(by, "insert into professional_invitations (organization_id, professional_id, token_hash) values ($1, $2, $3)", [org, p.id, hash]);
    await as(linkTo, "select accept_professional_invitation($1)", [token]);
  }
  return p.id;
}

const add = (user: TestUser, s: string, prof: string, role: string) =>
  as<{ id: string }>(user, "select add_team_member($1, $2, $3::team_role) as id", [s, prof, role]).then((r) => r[0].id);

async function invite(user: TestUser, member: string, expires: string | null = null) {
  const { token, hash } = newToken();
  const [row] = await as<{ email: string; expires_at: Date }>(user, "select * from issue_team_invite($1, $2, $3)", [member, hash, expires]);
  return { token, ...row };
}

const teamStatus = (user: TestUser, s: string) =>
  as<{ ts: string }>(user, "select team_status(s) as ts from surgeries s where id = $1", [s]).then((r) => r[0]?.ts);

beforeAll(async () => {
  [adminA, medA, med2A, secA, secViewA, secNoDelA, anestB, instrA, medB, outsider] = await Promise.all([
    createUser("e-admin-a"),
    createUser("e-med-a"),
    createUser("e-med2-a"),
    createUser("e-sec-a"),
    createUser("e-sec-ver"),
    createUser("e-sec-sem-delegacao"),
    createUser("e-anest-b"),
    createUser("e-instr-a"),
    createUser("e-med-b"),
    createUser("e-outsider"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa E (fictícia)");
  orgB = await createOrg(medB, "Grupo Beta E (fictício)", ["medico"]);
  for (const [u, r] of [
    [medA, "medico"],
    [med2A, "medico"],
    [secA, "secretaria"],
    [secViewA, "secretaria"],
    [secNoDelA, "secretaria"],
    [instrA, "profissional"],
  ] as const) {
    await addMember(adminA, orgA, u, [r]);
  }
  const del = "insert into delegations (organization_id, secretary_user_id, doctor_user_id, scope) values ($1, $2, $3, $4)";
  await as(medA, del, [orgA, secA.id, medA.id, "operar"]);
  await as(medA, del, [orgA, secViewA.id, medA.id, "ver"]);

  [{ id: hospital }] = await superQuery<{ id: string }>("select id from hospitals where organization_id is null order by name limit 1");
  [{ id: proc }] = await superQuery<{ id: string }>(
    "select p.id from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'amostra' order by p.description limit 1",
  );
  patientA = await insertPatient(medA, orgA, medA.id, "Maria Aparecida Fictícia");
  patientB = await insertPatient(medB, orgB, medB.id, "Paciente Beta Fictícia");

  // A anestesista é de outra organização (B) e só aparece no diretório de A.
  profAnest = await professional(medA, orgA, "Dra. Ana Anestesista", anestB.email, anestB);
  profInstr = await professional(medA, orgA, "Igor Instrumentador", instrA.email, instrA);
  profNoAccount = await professional(medA, orgA, "Aux Sem Conta", "aux.sem.conta@exemplo.test");
  profNoEmail = await professional(medA, orgA, "Neo Sem Email", null);
  profAnestInB = await professional(medB, orgB, "Dra. Ana Anestesista", anestB.email, anestB);
});

afterAll(async () => {
  await pool.end();
});

describe("acesso às tabelas novas", () => {
  it("anônimo não lê nada", async () => {
    for (const t of ["surgery_team", "schedule_conflicts", "notifications", "calendar_connections", "calendar_events"]) {
      const err = await expectDenied(as(null, `select 1 from ${t}`));
      expect(err.code).toBe("42501");
    }
  });

  it("ninguém escreve direto na equipe (só pelas funções)", async () => {
    const s = await surgery(medA, orgA, patientA, medA, future(20), false);
    const err = await expectDenied(
      as(medA, "insert into surgery_team (organization_id, surgery_id, professional_id, role) values ($1, $2, $3, 'auxiliar')", [orgA, s, profInstr]),
    );
    expect(err.code).toBe("42501");
    const id = await add(medA, s, profInstr, "instrumentador");
    await expectDenied(as(medA, "update surgery_team set status = 'aceito' where id = $1", [id]));
    await expectDenied(as(medA, "select token_hash from surgery_team where id = $1", [id]));
  });
});

describe("montar a equipe", () => {
  it("médico e secretária 'operar' montam; secretária 'ver', outro médico, admin e de fora não", async () => {
    const s = await surgery(medA, orgA, patientA, medA, future(21), false);
    expect(await teamStatus(medA, s)).toBe("sem_equipe");
    await add(secA, s, profInstr, "instrumentador");
    for (const u of [secViewA, med2A, secNoDelA, instrA, medB, outsider]) {
      await expectDenied(add(u, s, profNoAccount, "auxiliar"));
    }
    await expectDenied(asAal2(adminA, "select add_team_member($1, $2, 'auxiliar')", [s, profNoAccount]));
    // Secretária "ver" lê a equipe; outro médico não.
    expect((await as(secViewA, "select id from surgery_team where surgery_id = $1", [s])).length).toBe(1);
    expect((await as(med2A, "select id from surgery_team where surgery_id = $1", [s])).length).toBe(0);
    expect((await as(anestB, "select id from surgery_team where surgery_id = $1", [s])).length).toBe(0);
  });

  it("não aceita profissional de outra organização nem repetido", async () => {
    const s = await surgery(medA, orgA, patientA, medA, future(22), false);
    await expectDenied(add(medA, s, profAnestInB, "anestesista"));
    await add(medA, s, profAnest, "anestesista");
    const err = await expectDenied(add(medA, s, profAnest, "auxiliar"));
    expect(err.message).toMatch(/já está na equipe/);
  });

  it("o médico responsável entra como cirurgião principal já aceito", async () => {
    const s = await surgery(medA, orgA, patientA, medA, future(23), false);
    // Secretária não cria o cadastro do médico por ele.
    const err = await expectDenied(as(secA, "select add_responsible_to_team($1)", [s]));
    expect(err.message).toMatch(/diretório/);
    const [{ id }] = await as<{ id: string }>(medA, "select add_responsible_to_team($1) as id", [s]);
    const [row] = await as<{ status: string; role: string; response_channel: string }>(
      medA,
      "select status, role, response_channel from surgery_team where id = $1",
      [id],
    );
    expect(row).toEqual({ status: "aceito", role: "cirurgiao_principal", response_channel: "automatico" });
    // Agora existe no diretório: a secretária consegue usar o atalho em outra cirurgia.
    const s2 = await surgery(medA, orgA, patientA, medA, future(24), false);
    await as(secA, "select add_responsible_to_team($1)", [s2]);
  });

  it("convite só sai com a cirurgia agendada, com e-mail e validade até o início", async () => {
    const start = future(3, 8);
    const s = await surgery(medA, orgA, patientA, medA, start, false);
    const m = await add(medA, s, profNoAccount, "auxiliar");
    const err = await expectDenied(invite(medA, m));
    expect(err.message).toMatch(/agendada/);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s]);
    const inv = await invite(medA, m);
    expect(new Date(inv.expires_at).getTime()).toBe(new Date(start).getTime()); // 7 dias seria depois da cirurgia
    const noEmail = await add(medA, s, profNoEmail, "neonatologista");
    expect((await expectDenied(invite(medA, noEmail))).message).toMatch(/não tem e-mail/);
    await expectDenied(invite(secViewA, m));
  });
});

describe("resposta pelo link, sem conta", () => {
  let s: string;
  let memberAux: string;
  let token: string;

  beforeAll(async () => {
    s = await surgery(medA, orgA, patientA, medA, future(15));
    memberAux = await add(medA, s, profNoAccount, "auxiliar");
    ({ token } = await invite(medA, memberAux));
  });

  it("a prévia mostra só dados mínimos, nada da paciente", async () => {
    const [p] = await as<Record<string, unknown>>(null, "select * from get_team_invite($1)", [token]);
    expect(p.status).toBe("pendente");
    expect(p.role).toBe("auxiliar");
    expect(p.organization_name).toBe("Clínica Alfa E (fictícia)");
    expect(String(p.email_hint)).toMatch(/^au\*\*\*@exemplo\.test$/);
    expect(JSON.stringify(p)).not.toMatch(/Maria|Aparecida|1985/);
    expect(await as(null, "select * from get_team_invite('x')")).toEqual([]);
    expect(await as(null, "select * from get_team_invite($1)", [token.slice(0, -2) + "zz"])).toEqual([]);
  });

  it("aceita sem conta; desistir depois exige motivo; token errado não serve", async () => {
    await expectDenied(as(null, "select respond_team_invite($1, true)", ["token-que-nao-existe-123456"]));
    expect((await as<{ r: string }>(null, "select respond_team_invite($1, true) as r", [token]))[0].r).toBe("aceito");
    await expectDenied(as(null, "select respond_team_invite($1, true)", [token])); // já aceito
    expect((await expectDenied(as(null, "select respond_team_invite($1, false)", [token]))).message).toMatch(/motivo/);
    expect((await as<{ r: string }>(null, "select respond_team_invite($1, false, 'Viagem marcada') as r", [token]))[0].r).toBe("recusado");
    expect(await teamStatus(medA, s)).toBe("com_recusa");
    const [ev] = await as<{ kind: string; actor_id: string | null }>(
      medA,
      "select kind, actor_id from surgery_events where surgery_id = $1 order by id desc limit 1",
      [s],
    );
    expect(ev).toEqual({ kind: "equipe_recusou", actor_id: null });
  });

  it("substituir após recusa; o convite antigo deixa de valer", async () => {
    const [{ id }] = await as<{ id: string }>(secA, "select replace_team_member($1, $2, 'Recusou por viagem') as id", [memberAux, profInstr]);
    const rows = await as<{ id: string; status: string; replaces_id: string | null }>(
      medA,
      "select id, status, replaces_id from surgery_team where surgery_id = $1 order by created_at",
      [s],
    );
    expect(rows.find((r) => r.id === memberAux)?.status).toBe("substituido");
    expect(rows.find((r) => r.id === id)?.replaces_id).toBe(memberAux);
    const [p] = await as<{ status: string }>(null, "select status from get_team_invite($1)", [token]);
    expect(p.status).toBe("cancelado");
    expect(await teamStatus(medA, s)).toBe("pendente");
  });

  it("convite vencido e cirurgia cancelada não aceitam resposta", async () => {
    const s2 = await surgery(medA, orgA, patientA, medA, future(16));
    const m = await add(medA, s2, profNoAccount, "auxiliar");
    const inv = await invite(medA, m);
    await superQuery("update surgery_team set expires_at = now() - interval '1 minute' where id = $1", [m]);
    await expectDenied(as(null, "select respond_team_invite($1, true)", [inv.token]));
    // Reenviar com nova data limite gera token novo; o velho para de funcionar.
    const again = await invite(medA, m, future(5));
    await expectDenied(as(null, "select respond_team_invite($1, true)", [inv.token]));
    await as(medA, "update surgeries set status = 'cancelada', cancel_reason = 'outro', cancel_note = 'Cancelada no teste automatizado' where id = $1", [s2]);
    const [p] = await as<{ status: string }>(null, "select status from get_team_invite($1)", [again.token]);
    expect(p.status).toBe("encerrada");
    await expectDenied(as(null, "select respond_team_invite($1, true)", [again.token]));
  });
});

describe("visão reduzida de quem participa", () => {
  let s: string;
  let mAnest: string, mInstr: string;

  beforeAll(async () => {
    s = await surgery(medA, orgA, patientA, medA, future(30));
    await as(medA, "select add_responsible_to_team($1)", [s]).catch(() => undefined);
    mAnest = await add(medA, s, profAnest, "anestesista");
    mInstr = await add(medA, s, profInstr, "instrumentador");
    await invite(medA, mAnest);
    await invite(medA, mInstr);
  });

  it("o convidado não lê a cirurgia, a equipe nem a paciente pelas tabelas", async () => {
    for (const u of [anestB, instrA]) {
      expect((await as(u, "select id from surgeries where id = $1", [s])).length).toBe(0);
      expect((await as(u, "select id from surgery_team where surgery_id = $1", [s])).length).toBe(0);
      expect((await as(u, "select id from patients where id = $1", [patientA])).length).toBe(0);
      expect((await as(u, "select id from surgery_events where surgery_id = $1", [s])).length).toBe(0);
    }
  });

  it("anestesista vê nome e nascimento; instrumentador só iniciais e idade", async () => {
    const [a] = await as<Record<string, string>>(anestB, "select * from my_surgery_assignments() where surgery_id = $1", [s]);
    expect(a.patient_label).toBe("Maria Aparecida Fictícia");
    expect(a.patient_detail).toBe("Nascimento 01/06/1985");
    expect(a.organization_name).toBe("Clínica Alfa E (fictícia)");
    expect(a.invite_status).toBe("pendente");
    const [i] = await as<Record<string, string>>(instrA, "select * from my_surgery_assignments() where surgery_id = $1", [s]);
    expect(i.patient_label).toBe("M.A.F.");
    expect(i.patient_detail).toMatch(/^\d+ anos$/);
    expect(JSON.stringify(i)).not.toMatch(/Maria|1985/);
  });

  it("não vê outras cirurgias da organização, nem convite ainda não enviado", async () => {
    const other = await surgery(medA, orgA, patientA, medA, future(31), false);
    await add(medA, other, profAnest, "anestesista"); // rascunho: convite não saiu
    const rows = await as<{ surgery_id: string }>(anestB, "select surgery_id from my_surgery_assignments()");
    expect(rows.map((r) => r.surgery_id)).toContain(s);
    expect(rows.map((r) => r.surgery_id)).not.toContain(other);
    expect(await as(outsider, "select * from my_surgery_assignments()")).toEqual([]);
  });

  it("responde pela própria conta; outra pessoa não responde por ela", async () => {
    await expectDenied(as(instrA, "select respond_my_team_invite($1, true)", [mAnest]));
    await expectDenied(as(medA, "select respond_my_team_invite($1, true)", [mAnest]));
    await as(anestB, "select respond_my_team_invite($1, true)", [mAnest]);
    expect(await teamStatus(medA, s)).toBe("pendente"); // instrumentador ainda pendente
    await as(secA, "select record_team_response($1, true, 'Confirmou por telefone')", [mInstr]);
    expect(await teamStatus(medA, s)).toBe("completa");
  });

  it("falta função obrigatória: equipe incompleta (configurável pela organização)", async () => {
    const s2 = await surgery(medA, orgA, patientA, medA, future(32));
    await as(medA, "select add_responsible_to_team($1)", [s2]);
    expect(await teamStatus(medA, s2)).toBe("incompleta"); // falta anestesista
    await asAal2(adminA, "update organizations set settings = jsonb_set(settings, '{required_team_roles}', '[\"cirurgiao_principal\"]') where id = $1", [orgA]);
    expect(await teamStatus(medA, s2)).toBe("completa");
    await asAal2(adminA, "update organizations set settings = jsonb_set(settings, '{required_team_roles}', '[\"cirurgiao_principal\", \"anestesista\"]') where id = $1", [orgA]);
    // Quem não vê a cirurgia não descobre o subestado.
    expect(await as(med2A, "select team_status(s) as ts from surgeries s where id = $1", [s2])).toEqual([]);
  });

  it("reagendar devolve os aceites para reconfirmação (menos o do responsável)", async () => {
    await as(medA, "update surgeries set scheduled_start = $2 where id = $1", [s, future(33)]);
    const rows = await as<{ role: string; status: string; reconfirm: boolean }>(
      medA,
      "select role, status, reconfirm from surgery_team where surgery_id = $1 and status <> 'cancelado' order by role",
      [s],
    );
    expect(rows.find((r) => r.role === "anestesista")).toEqual({ role: "anestesista", status: "pendente", reconfirm: true });
    expect(rows.find((r) => r.role === "cirurgiao_principal")?.status).toBe("aceito");
    expect(await teamStatus(medA, s)).toBe("pendente");
  });
});

describe("conflitos de agenda entre organizações", () => {
  it("mostra só 'ocupado' da anestesista em outra organização; ignorar exige motivo", async () => {
    const start = future(40, 9);
    const sB = await surgery(medB, orgB, patientB, medB, start);
    const mB = await add(medB, sB, profAnestInB, "anestesista");
    const { token } = await invite(medB, mB);
    await as(null, "select respond_team_invite($1, true)", [token]);

    const sA = await surgery(medA, orgA, patientA, medA, future(40, 10)); // 10h, B vai das 9h às 11h
    const mA = await add(medA, sA, profAnest, "anestesista");
    await invite(medA, mA);
    const conflicts = await as<Record<string, unknown>>(medA, "select * from team_conflicts($1)", [sA]);
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].subject_user_id).toBe(anestB.id);
    expect(Object.keys(conflicts[0]).sort()).toEqual(["ends_at", "ignore_reason", "ignored", "person_name", "role", "starts_at", "subject_user_id"]);
    expect(JSON.stringify(conflicts)).not.toMatch(/Beta|CIR-/);
    const status = () => as<{ c: string }>(medA, "select conflict_status(s) as c from surgeries s where id = $1", [sA]).then((r) => r[0].c);
    expect(await status()).toBe("conflito");

    await expectDenied(as(med2A, "select * from team_conflicts($1)", [sA]));
    await expectDenied(as(secA, "select ignore_team_conflict($1, $2, 'ok')", [sA, anestB.id])); // motivo curto
    await expectDenied(as(secViewA, "select ignore_team_conflict($1, $2, 'Ela confirmou que dá tempo')", [sA, anestB.id]));
    await as(secA, "select ignore_team_conflict($1, $2, 'Ela confirmou que dá tempo')", [sA, anestB.id]);
    expect(await status()).toBe("ignorado");
    // Mudou o horário (ainda sobrepondo): o conflito volta a valer.
    await as(medA, "update surgeries set scheduled_start = $2 where id = $1", [sA, future(40, 10).replace("T10:", "T10:")]);
    await as(medA, "update surgeries set scheduled_start = $2 where id = $1", [sA, future(40, 8)]);
    expect(await status()).toBe("conflito");
  });

  it("busy_slots: a própria pessoa e a secretária delegada veem 'ocupado'; outros não", async () => {
    const sB = await surgery(medB, orgB, patientB, medB, future(50, 14));
    const profMedAinB = await professional(medB, orgB, "Dr. Med A", medA.email, medA);
    const m = await add(medB, sB, profMedAinB, "auxiliar");
    await invite(medB, m);
    const from = new Date(Date.now() + 49 * 86400000).toISOString();
    const to = new Date(Date.now() + 52 * 86400000).toISOString();
    const q = "select * from busy_slots($1, $2, $3, $4)";
    const mine = await as<{ starts_at: Date }>(medA, q, [orgA, medA.id, from, to]);
    expect(mine.length).toBe(1);
    expect(await as(secA, q, [orgA, medA.id, from, to])).toHaveLength(1);
    await expectDenied(as(secNoDelA, q, [orgA, medA.id, from, to]));
    await expectDenied(as(med2A, q, [orgA, medA.id, from, to]));
    await expectDenied(as(medB, q, [orgB, medA.id, from, to]));
  });
});

describe("avisos idempotentes", () => {
  it("a mesma chave só envia uma vez; falha pode ser tentada de novo", async () => {
    const s = await surgery(medA, orgA, patientA, medA, future(60));
    const claim = (u: TestUser, key: string) =>
      as<{ id: string | null }>(u, "select claim_notification($1, $2, 'x@exemplo.test', 'convite_equipe', $3) as id", [orgA, s, key]).then((r) => r[0].id);
    const id = await claim(secA, "convite:teste:0001");
    expect(id).toBeTruthy();
    expect(await claim(medA, "convite:teste:0001")).toBeNull();
    await expectDenied(claim(med2A, "convite:teste:0002"));
    await expectDenied(claim(medB, "convite:teste:0003"));
    // Só quem reservou conclui.
    expect((await as<{ ok: boolean }>(medA, "select finish_notification($1, 'falhou', 'erro') as ok", [id]))[0].ok).toBe(false);
    expect((await as<{ ok: boolean }>(secA, "select finish_notification($1, 'falhou', 'erro') as ok", [id]))[0].ok).toBe(true);
    expect(await claim(secA, "convite:teste:0001")).toBe(id); // nova tentativa
    await as(secA, "select finish_notification($1, 'sandbox')", [id]);
    expect(await claim(secA, "convite:teste:0001")).toBeNull();
    expect((await as(medA, "select id from notifications where id = $1", [id])).length).toBe(1);
    expect((await as(med2A, "select id from notifications where id = $1", [id])).length).toBe(0);
  });
});

describe("Google Agenda (banco)", () => {
  it("cada pessoa só vê e grava a própria conexão e os próprios eventos", async () => {
    const enc = "v1.ZmFrZS1pdg.ZmFrZS10YWc.ZmFrZS1jaXBoZXJ0ZXh0";
    const [c] = await as<{ id: string }>(
      medA,
      "insert into calendar_connections (user_id, account_email, refresh_token_enc) values ($1, 'med@exemplo.test', $2) returning id",
      [medA.id, enc],
    );
    await expectDenied(as(medA, "insert into calendar_connections (user_id, refresh_token_enc) values ($1, $2)", [secA.id, enc]));
    expect(await as(secA, "select id from calendar_connections where id = $1", [c.id])).toEqual([]);
    const s = await surgery(medA, orgA, patientA, medA, future(61));
    await as(medA, "insert into calendar_events (connection_id, user_id, surgery_id, external_id) values ($1, $2, $3, 'cir0123456789abcdef')", [c.id, medA.id, s]);
    await expectDenied(
      as(secA, "insert into calendar_events (connection_id, user_id, surgery_id, external_id) values ($1, $2, $3, 'cirabcdef0123456')", [c.id, secA.id, s]),
    );
    expect(await as(secA, "select id from calendar_events")).toEqual([]);
  });

  it("o que vai para o Google de cada um", async () => {
    const s = await surgery(medA, orgA, patientA, medA, future(62));
    const m = await add(medA, s, profAnest, "anestesista");
    const { token } = await invite(medA, m);
    const feed = (u: TestUser) => as<{ surgery_id: string; relation: string }>(u, "select surgery_id, relation from my_calendar_feed()");
    expect((await feed(anestB)).some((r) => r.surgery_id === s)).toBe(false); // ainda não aceitou
    await as(null, "select respond_team_invite($1, true)", [token]);
    expect((await feed(anestB)).find((r) => r.surgery_id === s)?.relation).toBe("anestesista");
    expect((await feed(medA)).find((r) => r.surgery_id === s)?.relation).toBe("responsavel");
    expect((await feed(secA)).find((r) => r.surgery_id === s)?.relation).toBe("delegacao");
    expect((await feed(med2A)).some((r) => r.surgery_id === s)).toBe(false);
    expect((await feed(secNoDelA)).some((r) => r.surgery_id === s)).toBe(false);
    const cols = await as<Record<string, unknown>>(medA, "select * from my_calendar_feed() limit 1");
    expect(JSON.stringify(cols)).not.toMatch(/Maria|Aparecida/);
  });
});

describe("correção: realização antes do horário", () => {
  it("não registra realização antes do horário marcado nem com data anterior ao dia", async () => {
    const s = await surgery(medA, orgA, patientA, medA, future(2, 15));
    const err = await expectDenied(as(medA, "update surgeries set status = 'realizada' where id = $1", [s]));
    expect(err.message).toMatch(/depois do horário marcado/);
    // No dia, depois do horário: aceita; data efetiva no dia anterior, não.
    await superQuery(
      `begin; set local session_replication_role = replica;
       update surgeries set scheduled_start = now() - interval '1 hour' where id = '${s}'; commit;`,
    );
    await expectDenied(as(medA, "update surgeries set status = 'realizada', performed_at = now() - interval '2 days' where id = $1", [s]));
    const [row] = await as<{ status: string }>(medA, "update surgeries set status = 'realizada' where id = $1 returning status", [s]);
    expect(row.status).toBe("realizada");
    // Cirurgia encerrada: equipe não muda mais.
    await expectDenied(add(medA, s, profInstr, "instrumentador"));
  });
});
