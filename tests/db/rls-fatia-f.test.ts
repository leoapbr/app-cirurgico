/**
 * Testes da fatia F (convênios): operadoras e planos, autorização com itens
 * TUSS solicitados x autorizados, documentos no bucket privado, importação da
 * TUSS e conferência pela médica. Postgres real com RLS, como nas outras fatias.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, asAal2, createOrg, createUser, expectDenied, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, med2A: TestUser, secA: TestUser, secViewA: TestUser, secNoDelA: TestUser;
let anestA: TestUser, adminB: TestUser, medB: TestUser;
let orgA: string, orgB: string;
let hospital: string, procSample: string, procSample2: string, procRobotic: string;
let planBradesco: string, patientA: string, insuranceA: string, patientB: string;

const future = (days: number, hour = 10) => {
  const d = new Date(Date.now() + days * 86400000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00-03:00`;
};
const todaySP = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);

const insertPatient = (user: TestUser, org: string, doctor: string, name: string) =>
  as<{ id: string }>(
    user,
    "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, $3, '1985-06-01') returning id",
    [org, doctor, name],
  ).then((r) => r[0].id);

async function surgery(user: TestUser, opts: { insurance?: string | null; patient?: string; org?: string; doctor?: TestUser; procs?: string[] } = {}) {
  const [s] = await as<{ id: string; organization_id: string }>(
    user,
    `insert into surgeries (organization_id, patient_id, responsible_doctor_id, hospital_id, scheduled_start, patient_insurance_id)
     values ($1, $2, $3, $4, $5, $6) returning id, organization_id`,
    [opts.org ?? orgA, opts.patient ?? patientA, (opts.doctor ?? medA).id, hospital, future(10), opts.insurance === undefined ? insuranceA : opts.insurance],
  );
  for (const p of opts.procs ?? [procSample]) {
    await as(user, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s.id, p]);
  }
  return s.id;
}

const start = (user: TestUser, s: string) =>
  as<{ id: string }>(user, "select start_authorization($1) as id", [s]).then((r) => r[0].id);

const authStatus = (user: TestUser, s: string) =>
  as<{ st: string | null }>(user, "select authorization_status(s) as st from surgeries s where id = $1", [s]).then((r) => r[0]?.st);

/** Importa linhas da TUSS como a plataforma faz (arquivo gerado pelo script). */
async function importTuss(version: string, published: string, rows: [string, string, string | null, string | null][]) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("create temp table tuss_import (code text, description text, valid_from date, valid_to date) on commit drop");
    for (const r of rows) await client.query("insert into tuss_import values ($1, $2, $3, $4)", r);
    const res = await client.query("select app_private.apply_tuss_import($1, $2) as r", [version, published]);
    await client.query("commit");
    return res.rows[0].r as { novos: number; atualizados: number; encerrados: number };
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}

const tussId = (code: string) =>
  superQuery<{ id: string }>(
    "select p.id from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'tuss_ans' and p.code = $1",
    [code],
  ).then((r) => r[0]?.id);

beforeAll(async () => {
  [adminA, medA, med2A, secA, secViewA, secNoDelA, anestA, adminB, medB] = await Promise.all([
    createUser("f-admin-a"),
    createUser("f-med-a"),
    createUser("f-med2-a"),
    createUser("f-sec-a"),
    createUser("f-sec-ver"),
    createUser("f-sec-sem-delegacao"),
    createUser("f-anest-a"),
    createUser("f-admin-b"),
    createUser("f-med-b"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa F (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta F (fictício)");
  for (const [u, r] of [
    [medA, "medico"],
    [med2A, "medico"],
    [secA, "secretaria"],
    [secViewA, "secretaria"],
    [secNoDelA, "secretaria"],
    [anestA, "profissional"],
  ] as const) {
    await addMember(adminA, orgA, u, [r]);
  }
  await addMember(adminB, orgB, medB, ["medico"]);
  const del = "insert into delegations (organization_id, secretary_user_id, doctor_user_id, scope) values ($1, $2, $3, $4)";
  await as(medA, del, [orgA, secA.id, medA.id, "operar"]);
  await as(medA, del, [orgA, secViewA.id, medA.id, "ver"]);

  [{ id: hospital }] = await superQuery<{ id: string }>("select id from hospitals where organization_id is null order by name limit 1");
  const sample = await superQuery<{ id: string; description: string }>(
    "select p.id, p.description from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'amostra' order by p.description",
  );
  procSample = sample[0].id;
  procSample2 = sample[1].id;
  procRobotic = sample.find((p) => /robótica/.test(p.description))!.id;
  [{ id: planBradesco }] = await superQuery<{ id: string }>(
    "select pp.id from payer_plans pp join payers p on p.id = pp.payer_id where p.ans_code = '005711' and pp.organization_id is null",
  );
  patientA = await insertPatient(medA, orgA, medA.id, "Paciente Convênio A");
  patientB = await insertPatient(medB, orgB, medB.id, "Paciente Convênio B");
  [{ id: insuranceA }] = await as<{ id: string }>(
    medA,
    "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '1234 5678') returning id",
    [patientA, planBradesco],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("operadoras e planos", () => {
  it("Bradesco Saúde, Care Plus e Omint ativas com registro ANS; fictícias inativas", async () => {
    const rows = await as<{ name: string; ans_code: string; active: boolean; is_synthetic: boolean }>(
      medA, "select name, ans_code, active, is_synthetic from payers where organization_id is null order by name");
    const active = rows.filter((r) => r.active);
    expect(active.map((r) => [r.name, r.ans_code])).toEqual([
      ["Bradesco Saúde", "005711"],
      ["Care Plus", "379956"],
      ["Omint", "359661"],
    ]);
    expect(active.every((r) => !r.is_synthetic)).toBe(true);
    expect(rows.filter((r) => !r.active).every((r) => r.is_synthetic)).toBe(true);
  });

  it("convênio novo não usa plano de operadora fictícia", async () => {
    const [{ id: fake }] = await superQuery<{ id: string }>(
      "select pp.id from payer_plans pp join payers p on p.id = pp.payer_id where p.is_synthetic limit 1");
    await expectDenied(as(medA, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '5555 6666')", [patientA, fake]));
  });

  it("organização cadastra plano e operadora próprios, que só ela vê e usa", async () => {
    const [{ payer_id }] = await superQuery<{ payer_id: string }>("select payer_id from payer_plans where id = $1", [planBradesco]);
    const [plan] = await as<{ id: string; created_by: string }>(
      secA, "insert into payer_plans (organization_id, payer_id, name) values ($1, $2, 'Nacional Flex') returning id, created_by", [orgA, payer_id]);
    expect(plan.created_by).toBe(secA.id);
    const [own] = await as<{ id: string; is_synthetic: boolean }>(
      medA, "insert into payers (organization_id, name, ans_code) values ($1, 'Operadora Regional A', '123456') returning id, is_synthetic", [orgA]);
    expect(own.is_synthetic).toBe(false);
    await as(medA, "insert into payer_plans (organization_id, payer_id, name) values ($1, $2, 'Básico')", [orgA, own.id]);

    expect(await as(medB, "select id from payer_plans where id = $1", [plan.id])).toHaveLength(0);
    expect(await as(medB, "select id from payers where id = $1", [own.id])).toHaveLength(0);
    // Outra organização não usa o plano nem pendura plano na operadora de A.
    await expectDenied(as(medB, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '5555 6666')", [patientB, plan.id]));
    await expectDenied(as(medB, "insert into payer_plans (organization_id, payer_id, name) values ($1, $2, 'Intruso')", [orgB, own.id]));
    // Quem não gerencia catálogos não cadastra.
    await expectDenied(as(secNoDelA, "insert into payer_plans (organization_id, payer_id, name) values ($1, $2, 'Sem delegação')", [orgA, payer_id]));
    await expectDenied(as(anestA, "insert into payer_plans (organization_id, payer_id, name) values ($1, $2, 'Profissional')", [orgA, payer_id]));
    // Mudar de organização é proibido.
    await expectDenied(as(medA, "update payer_plans set organization_id = $2 where id = $1", [plan.id, orgB]));
  });
});

describe("autorização do convênio", () => {
  it("só inicia com convênio na cirurgia; copia os procedimentos como itens", async () => {
    const particular = await surgery(medA, { insurance: null });
    expect(await authStatus(medA, particular)).toBe("nao_se_aplica");
    await expectDenied(start(medA, particular));

    const s = await surgery(secA, { procs: [procSample, procSample2] });
    expect(await authStatus(medA, s)).toBe("nao_solicitado");
    const id = await start(secA, s);
    const [a] = await as<{ status: string; payer_label: string; active: boolean }>(medA, "select status, payer_label, active from authorizations where id = $1", [id]);
    expect(a).toMatchObject({ status: "nao_solicitado", payer_label: "Bradesco Saúde · Plano não especificado", active: true });
    const items = await as<{ requested_quantity: number }>(medA, "select requested_quantity from authorization_items where authorization_id = $1", [id]);
    expect(items).toHaveLength(2);
  });

  it("quem não escreve na cirurgia não inicia nem vê", async () => {
    const s = await surgery(medA);
    for (const u of [secViewA, secNoDelA, med2A, anestA, medB]) await expectDenied(start(u, s));
    await expectDenied(asAal2(adminA, "select start_authorization($1)", [s]));
    const id = await start(medA, s);
    expect(await as(secViewA, "select id from authorizations where id = $1", [id])).toHaveLength(1);
    for (const u of [secNoDelA, med2A, anestA, medB, adminA]) {
      expect(await as(u, "select id from authorizations where id = $1", [id])).toHaveLength(0);
      expect(await as(u, "select id from authorization_items where authorization_id = $1", [id])).toHaveLength(0);
    }
    expect(await asAal2(adminA, "select id from authorizations where id = $1", [id])).toHaveLength(0);
    expect(await as(secViewA, "update authorizations set protocol = 'X' where id = $1 returning id", [id])).toHaveLength(0);
    await expectDenied(as(null, "select 1 from authorizations"));
  });

  it("status preenche datas, registra no histórico e esconde a senha", async () => {
    const s = await surgery(medA);
    const id = await start(medA, s);
    const [a] = await as<{ requested_on: Date; responded_on: Date | null }>(
      secA, "update authorizations set status = 'solicitado', protocol = ' 2026-ABC ', password = 'S3NHA' where id = $1 returning requested_on, responded_on", [id]);
    expect(a.requested_on.toISOString().slice(0, 10)).toBe(todaySP());
    expect(a.responded_on).toBeNull();
    expect(await authStatus(medA, s)).toBe("solicitado");
    await expectDenied(as(secA, "update authorizations set requested_on = current_date + 5 where id = $1", [id]));
    await expectDenied(as(secA, "update authorizations set responded_on = requested_on - 1 where id = $1", [id]));
    const [b] = await as<{ responded_on: Date; protocol: string }>(
      secA, "update authorizations set status = 'aprovado' where id = $1 returning responded_on, protocol", [id]);
    expect(b.responded_on).not.toBeNull();
    expect(b.protocol).toBe("2026-ABC");

    const ev = await as<{ kind: string; changes: { field: string; old: unknown; new: unknown }[] }>(
      medA, "select kind, changes from surgery_events where surgery_id = $1 and kind like 'autorizacao%' order by id", [s]);
    expect(ev.map((e) => e.kind)).toEqual(["autorizacao_iniciada", "autorizacao_atualizada", "autorizacao_atualizada"]);
    expect(JSON.stringify(ev)).not.toContain("S3NHA");
    expect(ev[1].changes.find((c) => c.field === "authorization_password")?.new).toBe("alterada");
    // Colunas fora da lista não se editam.
    await expectDenied(as(medA, "update authorizations set active = false where id = $1", [id]));
    await expectDenied(as(medA, "update authorizations set payer_label = 'x' where id = $1", [id]));
    await expectDenied(as(medA, "delete from authorizations where id = $1", [id]));
  });

  it("nova solicitação arquiva a anterior, que vira histórico", async () => {
    const s = await surgery(medA);
    const first = await start(medA, s);
    await as(medA, "update authorizations set status = 'negado', protocol = 'P1' where id = $1", [first]);
    const second = await start(medA, s);
    const rows = await as<{ id: string; active: boolean; closed_at: Date | null }>(
      medA, "select id, active, closed_at from authorizations where surgery_id = $1 order by created_at", [s]);
    expect(rows.map((r) => [r.id, r.active])).toEqual([[first, false], [second, true]]);
    expect(rows[0].closed_at).not.toBeNull();
    await expectDenied(as(medA, "update authorizations set protocol = 'P2' where id = $1", [first]));
    await expectDenied(as(medA, "update authorization_items set authorized_quantity = 1 where authorization_id = $1", [first]));
    expect(await authStatus(medA, s)).toBe("nao_solicitado");
  });

  it("itens acompanham os procedimentos e guardam solicitado x autorizado", async () => {
    const s = await surgery(medA, { procs: [procSample] });
    const id = await start(medA, s);
    // Antes de solicitar: incluir, mudar quantidade e remover acompanham.
    const [sp] = await as<{ id: string }>(medA, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2) returning id", [s, procSample2]);
    await as(medA, "update surgery_procedures set quantity = 2 where id = $1", [sp.id]);
    let items = await as<{ surgery_procedure_id: string | null; requested_quantity: number }>(
      medA, "select surgery_procedure_id, requested_quantity from authorization_items where authorization_id = $1", [id]);
    expect(items.find((i) => i.surgery_procedure_id === sp.id)?.requested_quantity).toBe(2);
    await as(medA, "delete from surgery_procedures where id = $1", [sp.id]);
    items = await as(medA, "select surgery_procedure_id, requested_quantity from authorization_items where authorization_id = $1", [id]);
    expect(items).toHaveLength(1);

    // Depois de solicitar: remover mantém o item (cópia do que foi pedido).
    await as(medA, "update authorizations set status = 'solicitado' where id = $1", [id]);
    const [sp2] = await as<{ id: string }>(medA, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2) returning id", [s, procSample2]);
    await as(medA, "delete from surgery_procedures where id = $1", [sp2.id]);
    items = await as(medA, "select surgery_procedure_id, requested_quantity from authorization_items where authorization_id = $1", [id]);
    expect(items).toHaveLength(2);
    expect(items.filter((i) => i.surgery_procedure_id === null)).toHaveLength(1);

    const [item] = await as<{ id: string }>(medA, "select id from authorization_items where authorization_id = $1 and surgery_procedure_id is not null", [id]);
    const [upd] = await as<{ authorized_code: string; authorized_quantity: number }>(
      secA, "update authorization_items set authorized_code = ' 31303064 ', authorized_quantity = 0 where id = $1 returning authorized_code, authorized_quantity", [item.id]);
    expect(upd).toEqual({ authorized_code: "31303064", authorized_quantity: 0 });
    await expectDenied(as(secA, "update authorization_items set requested_quantity = 5 where id = $1", [item.id]));
    await expectDenied(as(secA, "update authorization_items set authorized_code = 'código inválido!' where id = $1", [item.id]));
    expect(await as(secViewA, "update authorization_items set authorized_quantity = 1 where id = $1 returning id", [item.id])).toHaveLength(0);
    const ev = await as<{ kind: string }>(medA, "select kind from surgery_events where surgery_id = $1 and kind = 'autorizacao_item'", [s]);
    expect(ev).toHaveLength(1);
  });

  it("cirurgia cancelada não pede autorização", async () => {
    const s = await surgery(medA);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s]);
    await as(medA, "update surgeries set status = 'cancelada', cancel_reason = 'pedido_paciente', cancel_note = 'Paciente pediu para remarcar' where id = $1", [s]);
    await expectDenied(start(medA, s));
  });
});

describe("documentos", () => {
  const key = (org: string, s: string, ext = "pdf") => `${org}/${s}/${crypto.randomUUID()}.${ext}`;
  const insertDoc = (u: TestUser, s: string, k: string, extra: { authorization_id?: string } = {}) =>
    as<{ id: string; organization_id: string }>(
      u,
      `insert into documents (surgery_id, authorization_id, kind, name, mime_type, size_bytes, storage_key)
       values ($1, $2, 'pedido_medico', 'Pedido.pdf', 'application/pdf', 1000, $3) returning id, organization_id`,
      [s, extra.authorization_id ?? null, k],
    ).then((r) => r[0]);
  const putObject = (u: TestUser, name: string) =>
    as(u, "insert into storage.objects (bucket_id, name, owner) values ('documentos', $1, $2) returning id", [name, u.id]);

  it("bucket privado: só quem escreve na cirurgia envia; quem vê baixa; outros nem enxergam", async () => {
    const [bucket] = await superQuery<{ public: boolean }>("select public from storage.buckets where id = 'documentos'");
    expect(bucket.public).toBe(false);
    const s = await surgery(medA);
    const k = key(orgA, s);
    await putObject(secA, k);
    await expectDenied(putObject(secViewA, key(orgA, s)));
    await expectDenied(putObject(medB, key(orgA, s)));
    await expectDenied(putObject(med2A, key(orgA, s)));
    // Caminho com organização errada ou fora do padrão.
    await expectDenied(putObject(medA, key(orgB, s)));
    await expectDenied(putObject(medA, `${orgA}/${s}/sub/arquivo.pdf`));
    await expectDenied(putObject(medA, "qualquer-coisa.pdf"));

    expect(await as(secViewA, "select id from storage.objects where name = $1", [k])).toHaveLength(1);
    for (const u of [medB, med2A, anestA, secNoDelA]) {
      expect(await as(u, "select id from storage.objects where name = $1", [k])).toHaveLength(0);
    }
    expect(await as(secViewA, "delete from storage.objects where name = $1 returning id", [k])).toHaveLength(0);
    expect(await as(medA, "delete from storage.objects where name = $1 returning id", [k])).toHaveLength(1);
  });

  it("metadados: organização vem da cirurgia; caminho e autorização conferidos; histórico registra", async () => {
    const s = await surgery(medA);
    const auth = await start(medA, s);
    const d = await insertDoc(secA, s, key(orgA, s), { authorization_id: auth });
    expect(d.organization_id).toBe(orgA);
    await expectDenied(insertDoc(secA, s, key(orgA, s, "exe")));
    await expectDenied(insertDoc(secA, s, key(orgB, s)));
    const other = await surgery(medA);
    await expectDenied(insertDoc(secA, s, key(orgA, s), { authorization_id: await start(medA, other) }));
    await expectDenied(insertDoc(secViewA, s, key(orgA, s)));
    await expectDenied(insertDoc(medB, s, key(orgA, s)));
    await expectDenied(as(secA, "update documents set name = 'x' where id = $1", [d.id]));

    expect(await as(secViewA, "select id from documents where id = $1", [d.id])).toHaveLength(1);
    expect(await as(anestA, "select id from documents where id = $1", [d.id])).toHaveLength(0);
    expect(await as(secViewA, "delete from documents where id = $1 returning id", [d.id])).toHaveLength(0);
    expect(await as(secA, "delete from documents where id = $1 returning id", [d.id])).toHaveLength(1);
    const ev = await as<{ kind: string }>(medA, "select kind from surgery_events where surgery_id = $1 and kind like 'documento%' order by id", [s]);
    expect(ev.map((e) => e.kind)).toEqual(["documento_incluido", "documento_removido"]);
  });

  it("rascunho descartado leva os metadados e deixa o arquivo na fila de limpeza", async () => {
    const s = await surgery(medA);
    const k = key(orgA, s);
    await insertDoc(medA, s, k);
    await as(medA, "delete from surgeries where id = $1", [s]);
    expect(await superQuery("select 1 from documents where storage_key = $1", [k])).toHaveLength(0);
    expect(await superQuery("select 1 from app_private.storage_purge_queue where storage_key = $1", [k])).toHaveLength(1);
  });
});

describe("exclusão da paciente (LGPD) com convênio, autorização e documentos", () => {
  it("cirurgia realizada fica com operadora, protocolo e itens; sem documentos, senha e observações", async () => {
    const p = await insertPatient(medA, orgA, medA.id, "Paciente Excluir F");
    const [ins] = await as<{ id: string }>(medA, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '4444 3333') returning id", [p, planBradesco]);
    const s = await surgery(medA, { patient: p, insurance: ins.id });
    const auth = await start(medA, s);
    await as(medA, "update authorizations set status = 'aprovado', protocol = 'PROT-9', password = 'SENHA9', notes = 'Ligar para Paciente Excluir F' where id = $1", [auth]);
    const k = `${orgA}/${s}/${crypto.randomUUID()}.pdf`;
    await as(medA, "insert into documents (surgery_id, kind, name, mime_type, size_bytes, storage_key) values ($1, 'laudo', 'Laudo Paciente Excluir F.pdf', 'application/pdf', 10, $2)", [s, k]);
    await as(medA, "update surgeries set status = 'agendada' where id = $1", [s]);
    await superQuery(
      `begin; set local session_replication_role = replica;
       update surgeries set scheduled_start = now() - interval '2 hours' where id = '${s}'; commit;`,
    );
    await as(medA, "update surgeries set status = 'realizada' where id = $1", [s]);

    const [{ id: req }] = await as<{ id: string }>(medA, "select request_patient_erasure($1, 'Pedido da titular, protocolo 88') as id", [p]);
    await asAal2(adminA, "select decide_patient_erasure($1, true, null)", [req]);

    const [a] = await superQuery<Record<string, unknown>>("select * from authorizations where id = $1", [auth]);
    expect(a).toMatchObject({ status: "aprovado", protocol: "PROT-9", password: null, notes: null, patient_insurance_id: null });
    expect(await superQuery("select 1 from authorization_items where authorization_id = $1", [auth])).toHaveLength(1);
    expect(await superQuery("select 1 from documents where surgery_id = $1", [s])).toHaveLength(0);
    expect(await superQuery("select 1 from app_private.storage_purge_queue where storage_key = $1", [k])).toHaveLength(1);
    const ev = await superQuery("select kind, changes, note from surgery_events where surgery_id = $1", [s]);
    expect(JSON.stringify(ev)).not.toContain("Excluir F");
  });
});

describe("TUSS: importação e conferência pela médica", () => {
  it("só a plataforma importa; atualiza por código e encerra o que saiu da tabela", async () => {
    const r1 = await importTuss("202609", "2026-09-30", [
      ["31303080", "Histerectomia total - qualquer via", "2010-01-01", null],
      ["31303293", "Histeroscopia cirúrgica com biópsia e/ou ressecção de pólipos", "2010-01-01", null],
      ["99999999", "Código que vai sair", "2010-01-01", null],
      ["abc", "Linha inválida", null, null],
    ]);
    expect(r1).toMatchObject({ novos: 3, atualizados: 0 });
    const r2 = await importTuss("202610", "2026-10-31", [
      ["31303080", "Histerectomia total - qualquer via (texto revisado)", "2010-01-01", null],
      ["31303293", "Histeroscopia cirúrgica com biópsia e/ou ressecção de pólipos", "2010-01-01", null],
    ]);
    expect(r2).toMatchObject({ novos: 0, atualizados: 1, encerrados: 1 });
    const rows = await as<{ code: string; description: string; valid_to: Date | null }>(
      medA, "select p.code, p.description, p.valid_to from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'tuss_ans' order by code");
    expect(rows.map((r) => r.code)).toEqual(["31303080", "31303293", "99999999"]);
    expect(rows[0].description).toMatch(/revisado/);
    expect(rows[2].valid_to?.toISOString().slice(0, 10)).toBe("2026-10-30");
    const [cat] = await as<{ version: string }>(medA, "select version from procedure_catalogs where source = 'tuss_ans'");
    expect(cat.version).toBe("202610");
    // Busca sem acento.
    expect(await as(medA, "select id from procedures where code is not null and search_text like '%histeroscopia cirurgica%'")).toHaveLength(1);

    await expectDenied(as(medA, "select app_private.apply_tuss_import('x', null)"));
    await expectDenied(as(medA, "insert into procedures (catalog_id, code, description) select id, '12345678', 'Falso' from procedure_catalogs where source = 'tuss_ans'"));

    const s = await surgery(medA, { procs: [await tussId("31303080")] });
    const [sp] = await as<{ catalog_label: string; code: string }>(medA, "select catalog_label, code from surgery_procedures where surgery_id = $1", [s]);
    expect(sp).toEqual({ catalog_label: "TUSS 202610", code: "31303080" });
  });

  it("médico confere código TUSS no lugar da amostra; secretária e outra organização não", async () => {
    const code = await tussId("31303080");
    const ins = "insert into procedure_reviews (organization_id, procedure_id, replaces_procedure_id, note) values ($1, $2, $3, $4) returning id, reviewed_by";
    await expectDenied(as(secA, ins, [orgA, code, procRobotic, null]));
    await expectDenied(asAal2(adminA, ins, [orgA, code, procRobotic, null]));
    await expectDenied(as(medB, ins, [orgA, code, procRobotic, null]));
    // Só código TUSS confere, e só item de amostra é substituído.
    await expectDenied(as(medA, ins, [orgA, procSample, null, null]));
    await expectDenied(as(medA, ins, [orgA, code, await tussId("31303293"), null]));

    const [r] = await as<{ id: string; reviewed_by: string }>(medA, ins, [orgA, code, procRobotic, "Conferido com a tabela 202610"]);
    expect(r.reviewed_by).toBe(medA.id);
    await expectDenied(as(med2A, ins, [orgA, await tussId("31303293"), procRobotic, null]));
    expect(await as(secA, "select id from procedure_reviews where id = $1", [r.id])).toHaveLength(1);
    expect(await as(medB, "select id from procedure_reviews where id = $1", [r.id])).toHaveLength(0);
    expect(await as(secA, "delete from procedure_reviews where id = $1 returning id", [r.id])).toHaveLength(0);
    expect(await as(med2A, "delete from procedure_reviews where id = $1 returning id", [r.id])).toHaveLength(1);
  });
});
