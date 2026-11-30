/**
 * Testes de isolamento e permissões da fatia C (pacientes).
 * Mesma abordagem das fatias A e B: Postgres real com RLS, assumindo o papel
 * `authenticated`/`anon` e o JWT de cada pessoa fictícia.
 * Os CPFs abaixo são gerados (dígitos verificadores válidos), não pertencem a ninguém.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, asAal2, createOrg, createUser, expectDenied, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, med2A: TestUser, secA: TestUser, secNoDelA: TestUser, secViewA: TestUser, profA: TestUser;
let adminB: TestUser, medB: TestUser, outsider: TestUser;
let orgA: string, orgB: string;
let planId: string, plan2Id: string;

/** Gera um CPF com dígitos verificadores válidos a partir de 9 dígitos. */
function cpf(base: string) {
  const d = base.split("").map(Number);
  const dv = (len: number) => {
    const s = d.slice(0, len).reduce((acc, n, i) => acc + n * (len + 1 - i), 0);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  d.push(dv(9));
  d.push(dv(10));
  return d.join("");
}

const insertPatient = (user: TestUser, org: string, doctor: string, name: string, extra: Record<string, unknown> = {}) => {
  const cols = ["organization_id", "responsible_doctor_id", "full_name", "birth_date", ...Object.keys(extra)];
  const vals = [org, doctor, name, "1988-04-12", ...Object.values(extra)];
  const sql = `insert into patients (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning id`;
  return as<{ id: string }>(user, sql, vals).then((r) => r[0].id);
};

const visible = (user: TestUser, id: string) => as(user, "select id from patients where id = $1", [id]).then((r) => r.length);

beforeAll(async () => {
  [adminA, medA, med2A, secA, secNoDelA, secViewA, profA, adminB, medB, outsider] = await Promise.all([
    createUser("c-admin-a"),
    createUser("c-med-a"),
    createUser("c-med2-a"),
    createUser("c-sec-a"),
    createUser("c-sec-sem-delegacao-a"),
    createUser("c-sec-so-ver-a"),
    createUser("c-prof-a"),
    createUser("c-admin-b"),
    createUser("c-med-b"),
    createUser("c-outsider"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa C (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta C (fictício)");
  await addMember(adminA, orgA, medA, ["medico"]);
  await addMember(adminA, orgA, med2A, ["medico"]);
  await addMember(adminA, orgA, secA, ["secretaria"]);
  await addMember(adminA, orgA, secNoDelA, ["secretaria"]);
  await addMember(adminA, orgA, secViewA, ["secretaria"]);
  await addMember(adminA, orgA, profA, ["profissional"]);
  await addMember(adminB, orgB, medB, ["medico"]);
  await as(medA, "insert into delegations (organization_id, secretary_user_id, doctor_user_id) values ($1, $2, $3)", [orgA, secA.id, medA.id]);
  await as(medA, "insert into delegations (organization_id, secretary_user_id, doctor_user_id, scope) values ($1, $2, $3, 'ver')", [
    orgA,
    secViewA.id,
    medA.id,
  ]);
  const plans = await superQuery<{ id: string }>(
    "select pp.id from payer_plans pp join payers p on p.id = pp.payer_id where pp.active and p.active and pp.organization_id is null order by p.name, pp.name limit 2",
  );
  [planId, plan2Id] = plans.map((p) => p.id);
});

afterAll(async () => {
  await pool.end();
});

describe("cadastro de pacientes", () => {
  it("médico cadastra para si; secretária com delegação cadastra para o médico delegante", async () => {
    expect(await insertPatient(medA, orgA, medA.id, "Paciente Fictícia Um")).toBeTruthy();
    expect(await insertPatient(secA, orgA, medA.id, "Paciente Fictícia Dois")).toBeTruthy();
  });

  it("ninguém cadastra em nome de médico que não é ele nem seu delegante", async () => {
    await expectDenied(insertPatient(medA, orgA, med2A.id, "Para outro médico"));
    await expectDenied(insertPatient(secA, orgA, med2A.id, "Fora da delegação"));
  });

  it("secretária sem delegação, delegação só de leitura, profissional e admin não cadastram", async () => {
    await expectDenied(insertPatient(secNoDelA, orgA, medA.id, "Tentativa"));
    await expectDenied(insertPatient(secViewA, orgA, medA.id, "Tentativa"));
    await expectDenied(insertPatient(profA, orgA, medA.id, "Tentativa"));
    await expectDenied(
      asAal2(adminA, "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, 'X', '1990-01-01')", [
        orgA,
        medA.id,
      ]),
    );
  });

  it("médico responsável precisa ser médico ativo da organização", async () => {
    // medB não é de A; mesmo que alguém tente com o próprio id em outra org, o banco recusa.
    await expectDenied(insertPatient(medB, orgA, medB.id, "Org errada"));
    await expectDenied(insertPatient(medA, orgB, medA.id, "Org errada"));
  });

  it("protótipo: paciente sempre fictício", async () => {
    const id = await insertPatient(medA, orgA, medA.id, "Marcada como fictícia");
    const [row] = await superQuery<{ is_synthetic: boolean }>("select is_synthetic from patients where id = $1", [id]);
    expect(row.is_synthetic).toBe(true);
    await expectDenied(insertPatient(medA, orgA, medA.id, "Tentativa real", { is_synthetic: false }));
    // Nem por fora da API: o gatilho força a marca e a restrição impede tirá-la.
    const [forced] = await superQuery<{ is_synthetic: boolean }>(
      "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date, is_synthetic) values ($1, $2, 'Real', '1990-01-01', false) returning is_synthetic",
      [orgA, medA.id],
    );
    expect(forced.is_synthetic).toBe(true);
    await expectDenied(as(medA, "update patients set is_synthetic = false where id = $1", [id]));
    await expectDenied(superQuery("update patients set is_synthetic = false where id = $1", [id]));
  });

  it("valida nascimento, CPF e responsável", async () => {
    await expectDenied(
      as(medA, "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, 'Futuro', current_date + 1)", [orgA, medA.id]),
    );
    await expectDenied(insertPatient(medA, orgA, medA.id, "CPF errado", { cpf: "12345678900" }));
    await expectDenied(insertPatient(medA, orgA, medA.id, "CPF repetido", { cpf: "11111111111" }));
    await expectDenied(insertPatient(medA, orgA, medA.id, "Sem nome do responsável", { guardian_phone: "11 99999-0000" }));
    const id = await insertPatient(medA, orgA, medA.id, "CPF com máscara", { cpf: cpf("529982247").replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") });
    const [row] = await superQuery<{ cpf: string }>("select cpf from patients where id = $1", [id]);
    expect(row.cpf).toBe(cpf("529982247"));
  });

  it("base legal consentimento registra a data do consentimento", async () => {
    const id = await insertPatient(medA, orgA, medA.id, "Com consentimento", { legal_basis: "consentimento" });
    const [row] = await superQuery<{ consent_recorded_at: string | null }>("select consent_recorded_at from patients where id = $1", [id]);
    expect(row.consent_recorded_at).not.toBeNull();
  });

  it("CPF é único na organização, mas pode repetir em outra", async () => {
    const c = cpf("123456789");
    await insertPatient(medA, orgA, medA.id, "Dona do CPF", { cpf: c });
    const dup = await expectDenied(insertPatient(med2A, orgA, med2A.id, "Mesmo CPF", { cpf: c }));
    expect(dup.code).toBe("23505");
    expect(await insertPatient(medB, orgB, medB.id, "Mesmo CPF em B", { cpf: c })).toBeTruthy();
  });
});

describe("quem vê pacientes", () => {
  let p1: string;
  beforeAll(async () => {
    p1 = await insertPatient(medA, orgA, medA.id, "Paciente Visibilidade");
  });

  it("médico responsável, secretária delegada e delegação só de leitura veem", async () => {
    expect(await visible(medA, p1)).toBe(1);
    expect(await visible(secA, p1)).toBe(1);
    expect(await visible(secViewA, p1)).toBe(1);
  });

  it("outro médico da mesma organização não vê (S1)", async () => {
    expect(await visible(med2A, p1)).toBe(0);
  });

  it("secretária sem delegação, profissional e admin com MFA não veem (S3)", async () => {
    expect(await visible(secNoDelA, p1)).toBe(0);
    expect(await visible(profA, p1)).toBe(0);
    expect((await asAal2(adminA, "select id from patients")).length).toBe(0);
    expect((await asAal2(adminA, "select * from get_patient($1)", [p1])).length).toBe(0);
  });

  it("outra organização, quem não tem organização e anônimo não veem", async () => {
    expect(await visible(medB, p1)).toBe(0);
    expect((await asAal2(adminB, "select id from patients where organization_id = $1", [orgA])).length).toBe(0);
    expect((await as(outsider, "select id from patients")).length).toBe(0);
    expect((await as(medB, "select * from get_patient($1)", [p1])).length).toBe(0);
    for (const t of ["patients", "patient_insurances", "patient_erasure_requests", "payers", "payer_plans"]) {
      const err = await expectDenied(as(null, `select 1 from ${t}`));
      expect(err.code).toBe("42501");
    }
    await expectDenied(as(null, "select * from get_patient($1)", [p1]));
  });

  it("CPF, contato e observações não saem pela tabela, só pela ficha", async () => {
    for (const col of ["cpf", "phone", "email", "guardian_name", "notes"]) {
      const err = await expectDenied(as(medA, `select ${col} from patients where id = $1`, [p1]));
      expect(err.code).toBe("42501");
    }
    await expectDenied(as(medA, "select * from patients where id = $1", [p1]));
  });

  it("ler a ficha registra quem leu; quem não tem acesso não gera ficha", async () => {
    const before = await superQuery<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'view' and resource_id = $1",
      [p1],
    );
    const [row] = await as<{ id: string; full_name: string }>(secA, "select * from get_patient($1)", [p1]);
    expect(row.full_name).toBe("Paciente Visibilidade");
    await as(med2A, "select * from get_patient($1)", [p1]);
    const after = await superQuery<{ actor_id: string }>(
      "select actor_id from audit_logs where action = 'view' and resource_id = $1 order by id",
      [p1],
    );
    expect(after.length).toBe(before[0].n + 1);
    expect(after.at(-1)!.actor_id).toBe(secA.id);
  });

  it("delegação revogada tira o acesso na hora", async () => {
    const sec2 = await createUser("c-sec-temp");
    await addMember(adminA, orgA, sec2, ["secretaria"]);
    const [{ id }] = await as<{ id: string }>(
      medA,
      "insert into delegations (organization_id, secretary_user_id, doctor_user_id) values ($1, $2, $3) returning id",
      [orgA, sec2.id, medA.id],
    );
    expect(await visible(sec2, p1)).toBe(1);
    await as(medA, "update delegations set revoked_at = now() where id = $1", [id]);
    expect(await visible(sec2, p1)).toBe(0);
  });

  it("lista de médicos para cadastro: secretária vê os delegantes; médico vê a si", async () => {
    const sec = await as<{ doctor_id: string; can_write: boolean }>(secA, "select * from patient_doctor_options($1)", [orgA]);
    expect(sec.map((r) => r.doctor_id)).toEqual([medA.id]);
    expect(sec[0].can_write).toBe(true);
    const view = await as<{ doctor_id: string; can_write: boolean }>(secViewA, "select * from patient_doctor_options($1)", [orgA]);
    expect(view).toEqual([expect.objectContaining({ doctor_id: medA.id, can_write: false })]);
    const med = await as<{ doctor_id: string }>(medA, "select * from patient_doctor_options($1)", [orgA]);
    expect(med.map((r) => r.doctor_id)).toEqual([medA.id]);
    expect((await as(secNoDelA, "select * from patient_doctor_options($1)", [orgA])).length).toBe(0);
    expect((await as(medB, "select * from patient_doctor_options($1)", [orgA])).length).toBe(0);
  });
});

describe("edição, inativação e exclusão física", () => {
  let p: string;
  beforeAll(async () => {
    p = await insertPatient(medA, orgA, medA.id, "Paciente Edição");
  });

  it("médico e secretária delegada editam; delegação só de leitura e outro médico não", async () => {
    expect((await as(medA, "update patients set phone = '11 90000-0001' where id = $1 returning id", [p])).length).toBe(1);
    expect((await as(secA, "update patients set notes = 'Prefere contato à tarde' where id = $1 returning id", [p])).length).toBe(1);
    expect((await as(secViewA, "update patients set notes = 'x' where id = $1 returning id", [p])).length).toBe(0);
    expect((await as(med2A, "update patients set notes = 'x' where id = $1 returning id", [p])).length).toBe(0);
    expect((await asAal2(adminA, "update patients set notes = 'x' where id = $1 returning id", [p])).length).toBe(0);
    const [row] = await superQuery<{ notes: string }>("select notes from patients where id = $1", [p]);
    expect(row.notes).toBe("Prefere contato à tarde");
  });

  it("não muda organização, médico responsável nem apaga pela API", async () => {
    await expectDenied(as(medA, "update patients set organization_id = $2 where id = $1", [p, orgB]));
    await expectDenied(as(medA, "update patients set responsible_doctor_id = $2 where id = $1", [p, med2A.id]));
    await expectDenied(as(medA, "delete from patients where id = $1", [p]));
  });

  it("inativar exige motivo e registra a data; reativar limpa", async () => {
    await expectDenied(as(medA, "update patients set active = false where id = $1", [p]));
    await as(medA, "update patients set active = false, inactive_reason = 'Mudou de cidade' where id = $1", [p]);
    let [row] = await superQuery<{ inactivated_at: string | null; inactive_reason: string | null }>(
      "select inactivated_at, inactive_reason from patients where id = $1",
      [p],
    );
    expect(row.inactivated_at).not.toBeNull();
    await as(medA, "update patients set active = true where id = $1", [p]);
    [row] = await superQuery("select inactivated_at, inactive_reason from patients where id = $1", [p]);
    expect(row.inactivated_at).toBeNull();
    expect(row.inactive_reason).toBeNull();
  });
});

describe("busca por CPF (S10)", () => {
  const c = cpf("987654321");
  let p: string;
  beforeAll(async () => {
    p = await insertPatient(medA, orgA, medA.id, "Paciente CPF", { cpf: c });
  });

  const check = (u: TestUser, value: string, org = orgA) =>
    as<{ status: string; patient_id: string | null }>(u, "select * from check_patient_cpf($1, $2)", [org, value]).then((r) => r[0]);

  it("quem tem acesso recebe o paciente; outro médico recebe só 'já cadastrado'", async () => {
    expect(await check(medA, c)).toEqual({ status: "acessivel", patient_id: p });
    expect(await check(secA, c)).toEqual({ status: "acessivel", patient_id: p });
    expect(await check(med2A, c)).toEqual({ status: "ja_cadastrado", patient_id: null });
  });

  it("CPF livre e CPF inválido", async () => {
    expect((await check(medA, cpf("111222333"))).status).toBe("livre");
    expect((await check(medA, "123.456.789-00")).status).toBe("invalido");
  });

  it("só quem cadastra pacientes na organização consulta; outra organização não descobre", async () => {
    await expectDenied(check(secNoDelA, c));
    await expectDenied(check(secViewA, c));
    await expectDenied(check(profA, c));
    await expectDenied(asAal2(adminA, "select * from check_patient_cpf($1, $2)", [orgA, c]));
    await expectDenied(check(medB, c, orgA));
    expect((await check(medB, c, orgB)).status).not.toBe("acessivel");
  });

  it("cada consulta fica registrada e há limite por hora", async () => {
    const user = await createUser("c-med-limite");
    await addMember(adminA, orgA, user, ["medico"]);
    await superQuery(
      "insert into audit_logs (organization_id, actor_id, action, resource_type) select $1, $2, 'cpf_check', 'patients' from generate_series(1, 60)",
      [orgA, user.id],
    );
    const err = await expectDenied(check(user, c));
    expect(err.code).toBe("54000");
    const logged = await superQuery<{ n: number }>("select count(*)::int as n from audit_logs where actor_id = $1 and action = 'cpf_check'", [medA.id]);
    expect(logged[0].n).toBeGreaterThan(0);
  });
});

describe("convênios do paciente", () => {
  let p: string;
  beforeAll(async () => {
    p = await insertPatient(medA, orgA, medA.id, "Paciente Convênio");
  });

  it("médico e secretária delegada registram; organização vem do paciente", async () => {
    const [ins] = await as<{ id: string; organization_id: string }>(
      secA,
      "insert into patient_insurances (patient_id, payer_plan_id, card_number, valid_until, accommodation) values ($1, $2, '0001 2345 6789', '2027-12-31', 'apartamento') returning id, organization_id",
      [p, planId],
    );
    expect(ins.organization_id).toBe(orgA);
    expect((await as(medA, "select card_number from patient_insurances where patient_id = $1", [p])).length).toBe(1);
  });

  it("outro médico, delegação de leitura e outra organização não registram nem leem", async () => {
    for (const u of [med2A, secViewA, medB]) {
      await expectDenied(
        as(u, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '9999 0000')", [p, plan2Id]),
      );
    }
    expect((await as(secViewA, "select 1 from patient_insurances where patient_id = $1", [p])).length).toBe(1);
    for (const u of [med2A, medB, secNoDelA]) {
      expect((await as(u, "select 1 from patient_insurances where patient_id = $1", [p])).length).toBe(0);
    }
    expect((await asAal2(adminA, "select 1 from patient_insurances")).length).toBe(0);
  });

  it("mesmo plano ativo não se repete; trocar de plano exige novo registro", async () => {
    await expectDenied(as(medA, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '1111 2222')", [p, planId]));
    const [{ id }] = await as<{ id: string }>(medA, "select id from patient_insurances where patient_id = $1", [p]);
    await expectDenied(as(medA, "update patient_insurances set payer_plan_id = $2 where id = $1", [id, plan2Id]));
    await as(medA, "update patient_insurances set active = false where id = $1", [id]);
    expect(
      await as(medA, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '1111 2222') returning id", [p, planId]),
    ).toHaveLength(1);
  });

  it("operadoras e planos do catálogo global são só leitura", async () => {
    await expectDenied(as(medA, "insert into payers (name) values ('Operadora Pirata')"));
    expect(await as(medA, "update payer_plans set name = 'x' where organization_id is null returning id")).toHaveLength(0);
    expect((await as(medA, "select 1 from payer_plans")).length).toBeGreaterThan(0);
  });
});

describe("auditoria sem dado pessoal", () => {
  it("cadastro e edição registram quais campos mudaram, sem os valores", async () => {
    const c = cpf("555444333");
    const id = await insertPatient(medA, orgA, medA.id, "Nome Muito Específico Auditado", { cpf: c, phone: "11 95555-4444" });
    await as(medA, "update patients set phone = '11 97777-6666' where id = $1", [id]);
    const rows = await superQuery<{ action: string; old_data: unknown; new_data: { fields: string[] } | null }>(
      "select action, old_data, new_data from audit_logs where resource_type = 'patients' and resource_id = $1 and action in ('insert', 'update') order by id",
      [id],
    );
    expect(rows.map((r) => r.action)).toEqual(["insert", "update"]);
    expect(rows[1].new_data?.fields).toEqual(["phone"]);
    expect(rows[0].new_data?.fields).toEqual(expect.arrayContaining(["cpf", "full_name", "phone"]));
    const text = JSON.stringify(rows);
    expect(text).not.toContain("Específico");
    expect(text).not.toContain(c);
    expect(text).not.toContain("95555");
  });

  it("admin com MFA não lê a auditoria de pacientes", async () => {
    expect((await asAal2(adminA, "select 1 from audit_logs where resource_type in ('patients', 'patient_insurances')")).length).toBe(0);
  });
});

describe("exclusão definitiva (S9)", () => {
  let p: string, req: string;
  const c = cpf("246813579");
  beforeAll(async () => {
    p = await insertPatient(medA, orgA, medA.id, "Paciente Para Excluir Definitivamente", { cpf: c });
    await as(medA, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '7777 8888')", [p, planId]);
  });

  it("só quem escreve no paciente pede; um pedido aberto por vez", async () => {
    await expectDenied(as(med2A, "select request_patient_erasure($1, 'Pedido da titular por e-mail')", [p]));
    await expectDenied(as(secViewA, "select request_patient_erasure($1, 'Pedido da titular por e-mail')", [p]));
    await expectDenied(asAal2(adminA, "select request_patient_erasure($1, 'Pedido da titular por e-mail')", [p]));
    await expectDenied(as(medA, "select request_patient_erasure($1, 'curto')", [p]));
    [{ id: req }] = await as<{ id: string }>(secA, "select request_patient_erasure($1, 'Pedido da titular por e-mail, protocolo 12') as id", [p]);
    await expectDenied(as(medA, "select request_patient_erasure($1, 'Segundo pedido igual ao primeiro')", [p]));
  });

  it("admin com MFA vê o pedido sem ver o paciente; admin de outra org não vê", async () => {
    const rows = await asAal2<{ id: string; reason: string }>(adminA, "select id, reason from patient_erasure_requests where id = $1", [req]);
    expect(rows).toHaveLength(1);
    expect((await asAal2(adminA, "select 1 from patients where id = $1", [p])).length).toBe(0);
    expect((await as(adminA, "select 1 from patient_erasure_requests where id = $1", [req])).length).toBe(0);
    expect((await asAal2(adminB, "select 1 from patient_erasure_requests where id = $1", [req])).length).toBe(0);
    expect((await as(medA, "select 1 from patient_erasure_requests where id = $1", [req])).length).toBe(1);
    expect((await as(med2A, "select 1 from patient_erasure_requests where id = $1", [req])).length).toBe(0);
  });

  it("ninguém além do admin com MFA decide; recusa exige justificativa", async () => {
    await expectDenied(as(medA, "select decide_patient_erasure($1, true, null)", [req]));
    await expectDenied(as(adminA, "select decide_patient_erasure($1, true, null)", [req]));
    await expectDenied(asAal2(adminB, "select decide_patient_erasure($1, true, null)", [req]));
    await expectDenied(asAal2(adminA, "select decide_patient_erasure($1, false, '')", [req]));
    await expectDenied(as(medA, "update patient_erasure_requests set status = 'executada' where id = $1", [req]));
  });

  it("executar apaga paciente e convênios; nenhum dado sobra na auditoria", async () => {
    await asAal2(adminA, "select decide_patient_erasure($1, true, 'Identidade conferida por telefone')", [req]);
    expect(await superQuery("select 1 from patients where id = $1", [p])).toHaveLength(0);
    expect(await superQuery("select 1 from patient_insurances where patient_id = $1", [p])).toHaveLength(0);
    const [r] = await superQuery<{ status: string; patient_id: string | null; decided_by: string }>(
      "select status, patient_id, decided_by from patient_erasure_requests where id = $1",
      [req],
    );
    expect(r).toEqual({ status: "executada", patient_id: null, decided_by: adminA.id });
    const logs = JSON.stringify(await superQuery("select old_data, new_data from audit_logs"));
    expect(logs).not.toContain(c);
    expect(logs).not.toContain("Para Excluir Definitivamente");
    await expectDenied(asAal2(adminA, "select decide_patient_erasure($1, true, null)", [req]));
  });
});

describe("membro desativado", () => {
  it("médico desativado deixa de ver os próprios pacientes", async () => {
    const doc = await createUser("c-med-desativado");
    await addMember(adminA, orgA, doc, ["medico"]);
    const id = await insertPatient(doc, orgA, doc.id, "Paciente do Médico Desativado");
    expect(await visible(doc, id)).toBe(1);
    await asAal2(adminA, "update memberships set status = 'inativo' where organization_id = $1 and user_id = $2", [orgA, doc.id]);
    expect(await visible(doc, id)).toBe(0);
  });
});
