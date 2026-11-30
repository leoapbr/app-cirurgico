/**
 * Testes de isolamento, permissões e ciclo de vida da fatia D (cirurgias).
 * Mesma abordagem das fatias anteriores: Postgres real com RLS, assumindo o papel
 * `authenticated`/`anon` e o JWT de cada pessoa fictícia.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, asAal2, createOrg, createUser, expectDenied, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, med2A: TestUser, secA: TestUser, secBoth: TestUser, secNoDelA: TestUser, secViewA: TestUser, profA: TestUser;
let adminB: TestUser, medB: TestUser, outsider: TestUser;
let orgA: string, orgB: string;
let hospitalGlobal: string, hospitalB: string;
let procSample: string, proc2Sample: string;
let patientA: string, patientA2: string, patientB: string;

const insertPatient = (user: TestUser, org: string, doctor: string, name: string) =>
  as<{ id: string }>(
    user,
    "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, $3, '1985-06-01') returning id",
    [org, doctor, name],
  ).then((r) => r[0].id);

const createSurgery = (user: TestUser, org: string, patient: string, doctor: string, extra: Record<string, unknown> = {}) => {
  const cols = ["organization_id", "patient_id", "responsible_doctor_id", ...Object.keys(extra)];
  const vals = [org, patient, doctor, ...Object.values(extra)];
  return as<{ id: string; code: string; status: string }>(
    user,
    `insert into surgeries (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning id, code, status`,
    vals,
  ).then((r) => r[0]);
};

const addProcedure = (user: TestUser, surgery: string, procedure: string, extra = "") =>
  as<{ id: string; is_primary: boolean; code: string | null; description: string; catalog_label: string }>(
    user,
    `insert into surgery_procedures (surgery_id, procedure_id${extra ? ", laterality" : ""}) values ($1, $2${extra ? ", $3" : ""})
     returning id, is_primary, code, description, catalog_label`,
    extra ? [surgery, procedure, extra] : [surgery, procedure],
  ).then((r) => r[0]);

const future = (days: number, hour = 10) => {
  const d = new Date(Date.now() + days * 86400000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00-03:00`;
};

/** Cirurgia pronta para agendar (hospital, data e um procedimento). */
async function readySurgery(user: TestUser, patient = patientA, doctor = medA, days = 10) {
  const s = await createSurgery(user, orgA, patient, doctor.id, { hospital_id: hospitalGlobal, scheduled_start: future(days) });
  await addProcedure(user, s.id, procSample);
  return s;
}

/** Põe a cirurgia no passado sem passar pelos gatilhos (simula o dia da cirurgia). */
const moveToPast = (id: string, interval: string) =>
  superQuery(
    `begin; set local session_replication_role = replica;
     update surgeries set scheduled_start = now() - interval '${interval}' where id = '${id.replace(/[^0-9a-f-]/g, "")}'; commit;`,
  );

const visible = (user: TestUser, id: string) => as(user, "select id from surgeries where id = $1", [id]).then((r) => r.length);

beforeAll(async () => {
  [adminA, medA, med2A, secA, secBoth, secNoDelA, secViewA, profA, adminB, medB, outsider] = await Promise.all([
    createUser("d-admin-a"),
    createUser("d-med-a"),
    createUser("d-med2-a"),
    createUser("d-sec-a"),
    createUser("d-sec-dois-medicos"),
    createUser("d-sec-sem-delegacao"),
    createUser("d-sec-so-ver"),
    createUser("d-prof-a"),
    createUser("d-admin-b"),
    createUser("d-med-b"),
    createUser("d-outsider"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa D (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta D (fictício)");
  for (const [u, r] of [
    [medA, "medico"],
    [med2A, "medico"],
    [secA, "secretaria"],
    [secBoth, "secretaria"],
    [secNoDelA, "secretaria"],
    [secViewA, "secretaria"],
    [profA, "profissional"],
  ] as const) {
    await addMember(adminA, orgA, u, [r]);
  }
  await addMember(adminB, orgB, medB, ["medico"]);
  const del = "insert into delegations (organization_id, secretary_user_id, doctor_user_id, scope) values ($1, $2, $3, $4)";
  await as(medA, del, [orgA, secA.id, medA.id, "operar"]);
  await as(medA, del, [orgA, secViewA.id, medA.id, "ver"]);
  await as(medA, del, [orgA, secBoth.id, medA.id, "operar"]);
  await as(med2A, del, [orgA, secBoth.id, med2A.id, "operar"]);

  [{ id: hospitalGlobal }] = await superQuery<{ id: string }>("select id from hospitals where organization_id is null order by name limit 1");
  const procs = await superQuery<{ id: string }>(
    "select p.id from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'amostra' order by p.description limit 2",
  );
  [procSample, proc2Sample] = procs.map((p) => p.id);
  [{ id: hospitalB }] = await as<{ id: string }>(medB, "insert into hospitals (organization_id, name) values ($1, 'Hospital só de B') returning id", [orgB]);

  patientA = await insertPatient(medA, orgA, medA.id, "Paciente Cirurgia A");
  patientA2 = await insertPatient(medA, orgA, medA.id, "Paciente Cirurgia A2");
  patientB = await insertPatient(medB, orgB, medB.id, "Paciente Cirurgia B");
});

afterAll(async () => {
  await pool.end();
});

describe("catálogos: hospitais e procedimentos", () => {
  it("todos os autenticados veem o catálogo global; anônimo não", async () => {
    expect((await as(outsider, "select id from hospitals where id = $1", [hospitalGlobal])).length).toBe(1);
    expect((await as(outsider, "select id from procedures where id = $1", [procSample])).length).toBe(1);
    for (const t of ["hospitals", "procedures", "procedure_catalogs", "surgeries", "surgery_procedures", "surgery_events"]) {
      const err = await expectDenied(as(null, `select 1 from ${t}`));
      expect(err.code).toBe("42501");
    }
  });

  it("hospital próprio: só membros da organização veem", async () => {
    expect((await as(medB, "select id from hospitals where id = $1", [hospitalB])).length).toBe(1);
    expect((await as(medA, "select id from hospitals where id = $1", [hospitalB])).length).toBe(0);
    expect((await as(outsider, "select id from hospitals where id = $1", [hospitalB])).length).toBe(0);
  });

  it("médico, secretária delegada e admin com MFA cadastram; profissional e secretária sem delegação não", async () => {
    const ins = "insert into hospitals (organization_id, name, unit) values ($1, $2, 'Centro') returning id";
    expect((await as(medA, ins, [orgA, "Hospital Med A"])).length).toBe(1);
    expect((await as(secA, ins, [orgA, "Hospital Sec A"])).length).toBe(1);
    expect((await asAal2(adminA, ins, [orgA, "Hospital Admin A"])).length).toBe(1);
    await expectDenied(as(adminA, ins, [orgA, "Admin sem MFA"]));
    await expectDenied(as(profA, ins, [orgA, "Hospital Prof"]));
    await expectDenied(as(secNoDelA, ins, [orgA, "Hospital Sem Delegação"]));
    await expectDenied(as(medB, ins, [orgA, "Hospital de fora"]));
  });

  it("ninguém escreve no catálogo global nem move item para outra organização", async () => {
    await expectDenied(as(medA, "insert into hospitals (organization_id, name) values (null, 'Global falso')"));
    const upd = await as(medA, "update hospitals set name = 'Mudado' where id = $1 returning id", [hospitalGlobal]);
    expect(upd.length).toBe(0);
    const err = await expectDenied(as(medA, "update hospitals set organization_id = $2 where organization_id = $1", [orgA, orgB]));
    expect(err.code).toBe("42501"); // coluna fora do GRANT
    await expectDenied(as(medA, "insert into procedures (organization_id, description) values (null, 'Global falso')"));
    const upd2 = await as(medA, "update procedures set description = 'Mudado' where id = $1 returning id", [procSample]);
    expect(upd2.length).toBe(0);
  });

  it("procedimento próprio vai para o catálogo próprio da organização", async () => {
    const [p] = await as<{ id: string; catalog_id: string }>(
      medA,
      "insert into procedures (organization_id, code, description) values ($1, 'gO-01', 'Procedimento interno de teste') returning id, catalog_id",
      [orgA],
    );
    const [c] = await superQuery<{ source: string; organization_id: string }>("select source, organization_id from procedure_catalogs where id = $1", [p.catalog_id]);
    expect(c).toEqual({ source: "propria", organization_id: orgA });
    const [{ code }] = await superQuery<{ code: string }>("select code from procedures where id = $1", [p.id]);
    expect(code).toBe("GO-01");
    expect((await as(medB, "select id from procedures where id = $1", [p.id])).length).toBe(0);
  });
});

describe("criar cirurgia", () => {
  it("médico cria para si; secretária com delegação 'operar' cria para o médico; código sequencial", async () => {
    const s1 = await createSurgery(medA, orgA, patientA, medA.id);
    const s2 = await createSurgery(secA, orgA, patientA, medA.id);
    expect(s1.status).toBe("rascunho");
    expect(s1.code).toMatch(/^CIR-\d{4}-\d{4}$/);
    const n1 = Number(s1.code.slice(-4));
    expect(Number(s2.code.slice(-4))).toBe(n1 + 1);
  });

  it("código recomeça em cada organização", async () => {
    const s = await createSurgery(medB, orgB, patientB, medB.id);
    expect(s.code.endsWith("-0001")).toBe(true);
  });

  it("não cria para médico que não delegou, nem com delegação só de leitura, nem como admin ou profissional", async () => {
    await expectDenied(createSurgery(medA, orgA, patientA, med2A.id));
    await expectDenied(createSurgery(secViewA, orgA, patientA, medA.id));
    await expectDenied(createSurgery(secNoDelA, orgA, patientA, medA.id));
    await expectDenied(createSurgery(profA, orgA, patientA, medA.id));
    await expectDenied(
      asAal2(adminA, "insert into surgeries (organization_id, patient_id, responsible_doctor_id) values ($1, $2, $3)", [orgA, patientA, medA.id]),
    );
  });

  it("não cria com paciente de outra organização, nem paciente que a pessoa não vê", async () => {
    await expectDenied(createSurgery(medA, orgA, patientB, medA.id));
    const p2 = await insertPatient(med2A, orgA, med2A.id, "Paciente do outro médico");
    await expectDenied(createSurgery(medA, orgA, p2, medA.id));
  });

  it("não cria com hospital de outra organização nem com convênio de outra paciente", async () => {
    await expectDenied(createSurgery(medA, orgA, patientA, medA.id, { hospital_id: hospitalB }));
    const [plan] = await superQuery<{ id: string }>("select pp.id from payer_plans pp join payers p on p.id = pp.payer_id where pp.active and p.active and pp.organization_id is null limit 1");
    const [ins] = await as<{ id: string }>(
      medA,
      "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '0001 2345') returning id",
      [patientA2, plan.id],
    );
    await expectDenied(createSurgery(medA, orgA, patientA, medA.id, { patient_insurance_id: ins.id }));
    expect((await createSurgery(medA, orgA, patientA2, medA.id, { patient_insurance_id: ins.id })).id).toBeTruthy();
  });

  it("não aceita status, código ou autoria vindos de fora", async () => {
    const err = await expectDenied(createSurgery(medA, orgA, patientA, medA.id, { status: "agendada" }));
    expect(err.code).toBe("42501");
    await expectDenied(createSurgery(medA, orgA, patientA, medA.id, { code: "CIR-FALSO" }));
  });

  it("paciente inativa não recebe cirurgia nova", async () => {
    const p = await insertPatient(medA, orgA, medA.id, "Paciente Inativa D");
    await as(medA, "update patients set active = false, inactive_reason = 'Mudou de cidade' where id = $1", [p]);
    const err = await expectDenied(createSurgery(medA, orgA, p, medA.id));
    expect(err.message).toMatch(/inativ/i);
  });
});

describe("quem vê cirurgias", () => {
  let s: string;
  beforeAll(async () => {
    s = (await readySurgery(medA)).id;
  });

  it("médico responsável e secretárias delegadas (inclusive só leitura) veem", async () => {
    expect(await visible(medA, s)).toBe(1);
    expect(await visible(secA, s)).toBe(1);
    expect(await visible(secViewA, s)).toBe(1);
    expect((await as(secViewA, "select id from surgery_procedures where surgery_id = $1", [s])).length).toBe(1);
    expect((await as(secViewA, "select id from surgery_events where surgery_id = $1", [s])).length).toBeGreaterThan(0);
  });

  it("outro médico, secretária sem delegação, profissional e admin com MFA não veem (S1, S3)", async () => {
    for (const u of [med2A, secNoDelA, profA]) {
      expect(await visible(u, s)).toBe(0);
      expect((await as(u, "select id from surgery_procedures where surgery_id = $1", [s])).length).toBe(0);
      expect((await as(u, "select id from surgery_events where surgery_id = $1", [s])).length).toBe(0);
    }
    expect((await asAal2(adminA, "select id from surgeries")).length).toBe(0);
    expect((await asAal2(adminA, "select id from surgery_events")).length).toBe(0);
  });

  it("outra organização e quem não tem organização não veem", async () => {
    expect(await visible(medB, s)).toBe(0);
    expect(await visible(outsider, s)).toBe(0);
    expect((await asAal2(adminB, "select id from surgeries where organization_id = $1", [orgA])).length).toBe(0);
  });

  it("delegação só de leitura não altera, não inclui procedimento, não cancela", async () => {
    expect((await as(secViewA, "update surgeries set admin_notes = 'x' where id = $1 returning id", [s])).length).toBe(0);
    await expectDenied(addProcedure(secViewA, s, proc2Sample));
    expect((await as(secViewA, "delete from surgery_procedures where surgery_id = $1 returning id", [s])).length).toBe(0);
  });

  it("outro médico e outra organização não alteram por API", async () => {
    expect((await as(med2A, "update surgeries set admin_notes = 'x' where id = $1 returning id", [s])).length).toBe(0);
    expect((await as(medB, "update surgeries set admin_notes = 'x' where id = $1 returning id", [s])).length).toBe(0);
    await expectDenied(addProcedure(medB, s, procSample));
  });

  it("delegação revogada corta o acesso na hora", async () => {
    const sec = await createUser("d-sec-revogada");
    await addMember(adminA, orgA, sec, ["secretaria"]);
    const [{ id: d }] = await as<{ id: string }>(
      medA,
      "insert into delegations (organization_id, secretary_user_id, doctor_user_id) values ($1, $2, $3) returning id",
      [orgA, sec.id, medA.id],
    );
    expect(await visible(sec, s)).toBe(1);
    await as(medA, "update delegations set revoked_at = now() where id = $1", [d]);
    expect(await visible(sec, s)).toBe(0);
  });
});

describe("paciente vista por quem tem cirurgia dela", () => {
  it("secretária de dois médicos cria cirurgia do médico 2 para paciente do médico 1; médico 2 passa a ver a paciente, só leitura", async () => {
    const p = await insertPatient(medA, orgA, medA.id, "Paciente Compartilhada");
    expect((await as(med2A, "select id from patients where id = $1", [p])).length).toBe(0);
    expect((await as(med2A, "select * from get_patient($1)", [p])).length).toBe(0);

    const s = await createSurgery(secBoth, orgA, p, med2A.id);
    expect((await as(med2A, "select id from patients where id = $1", [p])).length).toBe(1);
    const [full] = await as<{ full_name: string }>(med2A, "select * from get_patient($1)", [p]);
    expect(full.full_name).toBe("Paciente Compartilhada");
    expect((await as(med2A, "update patients set full_name = 'Outro' where id = $1 returning id", [p])).length).toBe(0);
    await expectDenied(as(med2A, "select request_patient_erasure($1, 'Pedido da titular por e-mail')", [p]));

    // Rascunho descartado: o acesso some junto.
    expect((await as(med2A, "delete from surgeries where id = $1 returning id", [s.id])).length).toBe(1);
    expect((await as(med2A, "select id from patients where id = $1", [p])).length).toBe(0);
  });

  it("outro médico sem cirurgia da paciente continua sem ver (S1)", async () => {
    await readySurgery(medA, patientA);
    expect((await as(med2A, "select id from patients where id = $1", [patientA])).length).toBe(0);
  });
});

describe("ciclo de vida", () => {
  it("agendar exige hospital, data e procedimento", async () => {
    const s = await createSurgery(medA, orgA, patientA, medA.id);
    let err = await expectDenied(as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]));
    expect(err.message).toMatch(/hospital/i);
    await as(medA, "update surgeries set hospital_id = $2, scheduled_start = $3 where id = $1", [s.id, hospitalGlobal, future(5)]);
    err = await expectDenied(as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]));
    expect(err.message).toMatch(/procedimento/i);
    await addProcedure(medA, s.id, procSample);
    const [row] = await as<{ status: string; scheduled_at: string | null }>(
      secA,
      "update surgeries set status = 'agendada' where id = $1 returning status, scheduled_at",
      [s.id],
    );
    expect(row.status).toBe("agendada");
    expect(row.scheduled_at).not.toBeNull();
  });

  it("não agenda nem reagenda no passado", async () => {
    const s = await createSurgery(medA, orgA, patientA, medA.id, { hospital_id: hospitalGlobal, scheduled_start: future(-2) });
    await addProcedure(medA, s.id, procSample);
    await expectDenied(as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]));
    const ok = await readySurgery(medA, patientA2, medA, 20);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [ok.id]);
    await expectDenied(as(medA, "update surgeries set scheduled_start = $2 where id = $1", [ok.id, future(-1)]));
  });

  it("reagendar fica no histórico com valor anterior e novo", async () => {
    const s = await readySurgery(medA, patientA, medA, 30);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
    await as(secA, "update surgeries set scheduled_start = $2 where id = $1", [s.id, future(31, 14)]);
    const ev = await as<{ kind: string; actor_id: string; changes: { field: string; old: string; new: string }[] }>(
      medA,
      "select kind, actor_id, changes from surgery_events where surgery_id = $1 order by id",
      [s.id],
    );
    expect(ev.map((e) => e.kind)).toEqual(["criada", "procedimento_incluido", "agendada", "reagendada"]);
    const re = ev[3];
    expect(re.actor_id).toBe(secA.id);
    const change = re.changes.find((c) => c.field === "scheduled_start")!;
    expect(new Date(change.old).getTime()).toBeLessThan(new Date(change.new).getTime());
    const created = ev[0].changes.find((c) => c.field === "hospital")!;
    expect(created.new).toMatch(/fictíci/);
  });

  it("cancelar exige motivo e nota; grava quem cancelou; depois não muda mais", async () => {
    const s = await readySurgery(medA);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
    await expectDenied(as(secA, "update surgeries set status = 'cancelada', cancel_reason = 'pedido_paciente' where id = $1", [s.id]));
    await expectDenied(as(secA, "update surgeries set status = 'cancelada', cancel_note = 'Paciente pediu adiamento' where id = $1", [s.id]));
    await expectDenied(
      as(secA, "update surgeries set status = 'cancelada', cancel_reason = 'pedido_paciente', cancel_note = 'Paciente pediu', expected_new_date = current_date - 1 where id = $1", [s.id]),
    );
    const [row] = await as<{ cancelled_by: string; cancelled_at: string }>(
      secA,
      `update surgeries set status = 'cancelada', cancel_reason = 'pedido_paciente',
              cancel_note = 'Paciente pediu adiamento por viagem', expected_new_date = current_date + 40
       where id = $1 returning cancelled_by, cancelled_at`,
      [s.id],
    );
    expect(row.cancelled_by).toBe(secA.id);
    const err = await expectDenied(as(medA, "update surgeries set admin_notes = 'depois' where id = $1", [s.id]));
    expect(err.message).toMatch(/cancelada/);
    await expectDenied(addProcedure(medA, s.id, proc2Sample));
    await expectDenied(as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]));
    const [ev] = await as<{ kind: string; note: string }>(medA, "select kind, note from surgery_events where surgery_id = $1 and kind = 'cancelada'", [s.id]);
    expect(ev.note).toMatch(/viagem/);
  });

  it("rascunho pode ser cancelado ou apagado; agendada não se apaga", async () => {
    const d = await createSurgery(medA, orgA, patientA, medA.id);
    expect((await as(secViewA, "delete from surgeries where id = $1 returning id", [d.id])).length).toBe(0);
    expect((await as(secA, "delete from surgeries where id = $1 returning id", [d.id])).length).toBe(1);
    const s = await readySurgery(medA);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
    expect((await as(medA, "delete from surgeries where id = $1 returning id", [s.id])).length).toBe(0);
  });

  it("realizada só a partir de agendada, sem data futura", async () => {
    const draft = await readySurgery(medA);
    await expectDenied(as(medA, "update surgeries set status = 'realizada' where id = $1", [draft.id]));
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [draft.id]);
    await expectDenied(as(medA, "update surgeries set status = 'realizada', performed_at = now() + interval '2 days' where id = $1", [draft.id]));
    // Simula o dia da cirurgia (o banco recusaria agendar no passado).
    await moveToPast(draft.id, "3 hours");
    const [row] = await as<{ status: string; performed_at: string }>(
      medA,
      "update surgeries set status = 'realizada', performed_note = 'Sem intercorrências administrativas' where id = $1 returning status, performed_at",
      [draft.id],
    );
    expect(row.status).toBe("realizada");
    expect(row.performed_at).not.toBeNull();
    await expectDenied(as(medA, "update surgeries set status = 'cancelada', cancel_reason = 'outro', cancel_note = 'Tentativa de cancelar' where id = $1", [draft.id]));
  });

  it("paciente, médico, código e organização não mudam depois de criados", async () => {
    const s = await createSurgery(medA, orgA, patientA, medA.id);
    for (const sql of [
      "update surgeries set patient_id = $2 where id = $1",
      "update surgeries set responsible_doctor_id = $2 where id = $1",
      "update surgeries set code = 'X' where id = $1",
      "update surgeries set organization_id = $2 where id = $1",
      "update surgeries set version = 99 where id = $1",
    ]) {
      const params = sql.includes("$2") ? [s.id, sql.includes("patient") ? patientA2 : sql.includes("organization") ? orgB : med2A.id] : [s.id];
      const err = await expectDenied(as(medA, sql, params));
      expect(err.code).toBe("42501");
    }
  });

  it("versão sobe a cada mudança (controle de edição simultânea)", async () => {
    const s = await createSurgery(medA, orgA, patientA, medA.id);
    const [a] = await as<{ version: number }>(medA, "update surgeries set admin_notes = 'Primeira' where id = $1 and version = 1 returning version", [s.id]);
    expect(a.version).toBe(2);
    const stale = await as(secA, "update surgeries set admin_notes = 'Atrasada' where id = $1 and version = 1 returning version", [s.id]);
    expect(stale.length).toBe(0);
  });
});

describe("procedimentos da cirurgia", () => {
  it("guarda cópia do catálogo; primeiro vira principal; trocar o principal desmarca o outro", async () => {
    const s = await createSurgery(medA, orgA, patientA, medA.id);
    const a = await addProcedure(medA, s.id, procSample);
    expect(a.is_primary).toBe(true);
    expect(a.catalog_label).toMatch(/Amostra/);
    const b = await addProcedure(secA, s.id, proc2Sample, "direita");
    expect(b.is_primary).toBe(false);
    await as(medA, "update surgery_procedures set is_primary = true where id = $1", [b.id]);
    const rows = await as<{ id: string; is_primary: boolean }>(medA, "select id, is_primary from surgery_procedures where surgery_id = $1", [s.id]);
    expect(rows.find((r) => r.id === b.id)!.is_primary).toBe(true);
    expect(rows.find((r) => r.id === a.id)!.is_primary).toBe(false);
    // Remover o principal promove o outro.
    await as(medA, "delete from surgery_procedures where id = $1", [b.id]);
    const [left] = await as<{ is_primary: boolean }>(medA, "select is_primary from surgery_procedures where surgery_id = $1", [s.id]);
    expect(left.is_primary).toBe(true);
  });

  it("não deixa falsificar código ou descrição", async () => {
    const s = await createSurgery(medA, orgA, patientA, medA.id);
    const err = await expectDenied(
      as(medA, "insert into surgery_procedures (surgery_id, procedure_id, description) values ($1, $2, 'Falso')", [s.id, procSample]),
    );
    expect(err.code).toBe("42501");
  });

  it("não usa procedimento próprio de outra organização", async () => {
    const [p] = await as<{ id: string }>(medB, "insert into procedures (organization_id, description) values ($1, 'Próprio de B') returning id", [orgB]);
    const s = await createSurgery(medA, orgA, patientA, medA.id);
    await expectDenied(addProcedure(medA, s.id, p.id));
  });

  it("cirurgia agendada não fica sem procedimento", async () => {
    const s = await readySurgery(medA);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
    const err = await expectDenied(as(medA, "delete from surgery_procedures where surgery_id = $1", [s.id]));
    expect(err.message).toMatch(/ao menos um/);
  });
});

describe("histórico", () => {
  it("ninguém edita nem apaga eventos pela API", async () => {
    const s = await readySurgery(medA);
    const err = await expectDenied(as(medA, "update surgery_events set kind = 'x' where surgery_id = $1", [s.id]));
    expect(err.code).toBe("42501");
    const err2 = await expectDenied(as(medA, "delete from surgery_events where surgery_id = $1", [s.id]));
    expect(err2.code).toBe("42501");
    const err3 = await expectDenied(
      as(medA, "insert into surgery_events (organization_id, surgery_id, kind) values ($1, $2, 'falso')", [orgA, s.id]),
    );
    expect(err3.code).toBe("42501");
    await expectDenied(superQuery("update surgery_events set kind = 'x' where surgery_id = $1", [s.id]));
  });
});

describe("alertas de duplicidade e horário", () => {
  it("avisa outra cirurgia da paciente no mesmo dia e choque de horário do médico", async () => {
    const first = await readySurgery(medA, patientA, medA, 50);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [first.id]);
    const w = await as<{ kind: string; surgery_code: string | null }>(
      secA,
      "select * from surgery_warnings($1, $2, $3, $4, 60, null)",
      [orgA, patientA, medA.id, future(50, 16)],
    );
    expect(w.some((x) => x.kind === "mesmo_dia_paciente" && x.surgery_code === first.code)).toBe(true);
    const overlap = await as<{ kind: string }>(medA, "select * from surgery_warnings($1, $2, $3, $4, 60, null)", [
      orgA,
      patientA2,
      medA.id,
      future(50, 10),
    ]);
    expect(overlap.map((x) => x.kind)).toContain("horario_medico");
    const none = await as(medA, "select * from surgery_warnings($1, $2, $3, $4, 60, $5)", [orgA, patientA, medA.id, future(50, 10), first.id]);
    expect(none.length).toBe(0);
  });

  it("não serve para espiar a agenda de outro médico", async () => {
    await expectDenied(as(med2A, "select * from surgery_warnings($1, $2, $3, now(), 60, null)", [orgA, patientA, medA.id]));
    await expectDenied(as(medB, "select * from surgery_warnings($1, $2, $3, now(), 60, null)", [orgA, patientA, medA.id]));
  });
});

describe("exclusão definitiva da paciente", () => {
  it("anonimiza as cirurgias realizadas e apaga as demais junto com o cadastro", async () => {
    const p = await insertPatient(medA, orgA, medA.id, "Paciente Para Excluir D");
    const [plan] = await superQuery<{ id: string }>("select pp.id from payer_plans pp join payers p on p.id = pp.payer_id where pp.active and p.active and pp.organization_id is null limit 1");
    const [ins] = await as<{ id: string }>(
      medA,
      "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '9999 0000') returning id",
      [p, plan.id],
    );
    const s = await createSurgery(medA, orgA, p, medA.id, {
      hospital_id: hospitalGlobal, scheduled_start: future(3), patient_insurance_id: ins.id,
      admin_notes: "Paciente Para Excluir D prefere quarto individual",
    });
    await addProcedure(medA, s.id, procSample);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
    await moveToPast(s.id, "1 hour");
    await as(medA, "update surgeries set status = 'realizada', performed_note = 'Sem intercorrências com Paciente Para Excluir D' where id = $1", [s.id]);
    const draft = await createSurgery(medA, orgA, p, medA.id, { hospital_id: hospitalGlobal, scheduled_start: future(9) });

    const [{ id: req }] = await as<{ id: string }>(medA, "select request_patient_erasure($1, 'Pedido da titular por e-mail, protocolo 77') as id", [p]);
    await asAal2(adminA, "select decide_patient_erasure($1, true, null)", [req]);

    expect(await superQuery("select id from patients where id = $1", [p])).toHaveLength(0);
    expect(await superQuery("select id from surgeries where id = $1", [draft.id])).toHaveLength(0);

    const [kept] = await superQuery<Record<string, unknown>>("select * from surgeries where id = $1", [s.id]);
    expect(kept.patient_id).toBeNull();
    expect(kept.patient_insurance_id).toBeNull();
    expect(kept.admin_notes).toBeNull();
    expect(kept.performed_note).toBeNull();
    expect(kept.anonymized_at).not.toBeNull();
    expect(kept.anonymized_insurance).toMatch(/·/);
    expect(kept.status).toBe("realizada");
    expect(kept.hospital_id).toBe(hospitalGlobal);
    expect(await superQuery("select id from surgery_procedures where surgery_id = $1", [s.id])).toHaveLength(1);

    const events = await superQuery<{ kind: string; changes: unknown; note: string | null }>(
      "select kind, changes, note from surgery_events where surgery_id = $1 order by id", [s.id]);
    expect(events.map((e) => e.kind)).toContain("anonimizada");
    expect(JSON.stringify(events)).not.toContain("Para Excluir D");
    expect(JSON.stringify(events)).not.toContain("9999");

    // O médico continua vendo a cirurgia, sem a paciente.
    const seen = await as<{ id: string; patient_id: string | null }>(medA, "select id, patient_id from surgeries where id = $1", [s.id]);
    expect(seen).toHaveLength(1);
    expect(seen[0].patient_id).toBeNull();
  });

  it("cirurgia anonimizada não pode ser alterada nem anonimizada fora da exclusão", async () => {
    const p = await insertPatient(medA, orgA, medA.id, "Paciente Anonimizar Manual");
    const s = await createSurgery(medA, orgA, p, medA.id, { hospital_id: hospitalGlobal, scheduled_start: future(3) });
    await addProcedure(medA, s.id, procSample);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
    await moveToPast(s.id, "1 hour");
    await as(medA, "update surgeries set status = 'realizada' where id = $1", [s.id]);
    // Nem o dono do banco anonimiza sem um pedido executado na mesma transação.
    await expectDenied(superQuery("update surgeries set anonymized_at = now() where id = $1", [s.id]));
    await expectDenied(as(medA, "update surgeries set anonymized_at = now() where id = $1", [s.id]));
    await expectDenied(superQuery("update surgery_events set note = 'x' where surgery_id = $1", [s.id]));

    const [{ id: req }] = await as<{ id: string }>(medA, "select request_patient_erasure($1, 'Pedido da titular por telefone, protocolo 78') as id", [p]);
    await asAal2(adminA, "select decide_patient_erasure($1, true, null)", [req]);
    await expectDenied(superQuery("update surgeries set duration_minutes = 60 where id = $1", [s.id]));
  });

  it("recusar o pedido não mexe nas cirurgias", async () => {
    const p = await insertPatient(medA, orgA, medA.id, "Paciente Pedido Recusado");
    const s = await createSurgery(medA, orgA, p, medA.id, { hospital_id: hospitalGlobal, scheduled_start: future(4) });
    const [{ id: req }] = await as<{ id: string }>(medA, "select request_patient_erasure($1, 'Pedido sem confirmação de identidade') as id", [p]);
    await asAal2(adminA, "select decide_patient_erasure($1, false, 'Identidade não conferida')", [req]);
    const [row] = await superQuery<{ patient_id: string }>("select patient_id from surgeries where id = $1", [s.id]);
    expect(row.patient_id).toBe(p);
  });
});

describe("amostra de procedimentos", () => {
  it("inclui a laparoscopia robótica", async () => {
    const rows = await superQuery<{ description: string }>(
      "select p.description from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'amostra' and p.description ilike '%robótica%'");
    expect(rows.length).toBe(2);
  });
});

describe("funções internas", () => {
  it("rótulos do histórico não podem ser chamados pela API", async () => {
    const err = await expectDenied(as(medA, "select app_private.hospital_label($1)", [hospitalB]));
    expect(err.code).toBe("42501");
    await expectDenied(as(medA, "select app_private.insurance_label(gen_random_uuid())"));
  });
});
