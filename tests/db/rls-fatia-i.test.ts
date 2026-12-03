/**
 * Testes da fatia I (financeiro): conta nasce na cirurgia realizada,
 * faturamento, recebimentos, glosas e recurso, situação calculada, regras de
 * honorários (especificidade e vigência), previsto x distribuível, pagamentos
 * a profissionais, relatórios e isolamento entre organizações.
 * Postgres real com RLS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, asAal2, createOrg, createUser, expectDenied, newToken, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, med2A: TestUser, secA: TestUser, secViewA: TestUser, anest: TestUser, adminB: TestUser, medB: TestUser;
let orgA: string, orgB: string, hospital: string, proc: string, patientA: string, insurance: string;
let profSurgeon: string, profAnest: string, profAux: string;

type Billing = {
  id: string; status: string; payer_label: string; billed_amount: string | null;
  received: string; glosa_open: string; glosa_lost: string; owed: string; pending: string;
};
type Hon = { professional_id: string; role: string | null; rule_id: string | null; expected: string; distributable: string; paid: string; pending: string };

async function professional(name: string, email: string, role: string, linkTo?: TestUser) {
  const [p] = await as<{ id: string }>(
    medA, "insert into professionals (organization_id, full_name, email, default_role) values ($1, $2, $3, $4::team_role) returning id", [orgA, name, email, role]);
  if (linkTo) {
    const { token, hash } = newToken();
    await as(medA, "insert into professional_invitations (organization_id, professional_id, token_hash) values ($1, $2, $3)", [orgA, p.id, hash]);
    await as(linkTo, "select accept_professional_invitation($1)", [token]);
  }
  return p.id;
}

/** Cirurgia realizada (com convênio, se pedido) e equipe confirmada. */
async function performed(opts: { insured?: boolean; doctor?: TestUser; patient?: string } = {}) {
  const doctor = opts.doctor ?? medA;
  const [s] = await as<{ id: string }>(
    doctor,
    "insert into surgeries (organization_id, patient_id, responsible_doctor_id, hospital_id, scheduled_start, patient_insurance_id) values ($1, $2, $3, $4, now() + interval '1 hour', $5) returning id",
    [orgA, opts.patient ?? patientA, doctor.id, hospital, opts.insured === false ? null : insurance],
  );
  await as(doctor, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s.id, proc]);
  await as(doctor, "update surgeries set status = 'agendada' where id = $1", [s.id]);
  for (const [prof, role] of [[profSurgeon, "cirurgiao_principal"], [profAnest, "anestesista"], [profAux, "auxiliar"]]) {
    const [{ id }] = await as<{ id: string }>(doctor, "select add_team_member($1, $2, $3::team_role) as id", [s.id, prof, role]);
    await as(doctor, "select record_team_response($1, true, 'Confirmou por telefone')", [id]);
  }
  await superQuery(
    `begin; set local session_replication_role = replica;
     update surgeries set scheduled_start = now() - interval '3 hours' where id = '${s.id}'; commit;`,
  );
  await as(doctor, "update surgeries set status = 'realizada' where id = $1", [s.id]);
  return s.id;
}

const billing = (u: TestUser, s: string) => as<Billing>(u, "select * from surgery_billing($1)", [s]).then((r) => r[0]);
const hon = (u: TestUser, s: string) => as<Hon>(u, "select * from surgery_honorariums($1)", [s]);
const byProf = (rows: Hon[], id: string) => rows.find((r) => r.professional_id === id)!;

beforeAll(async () => {
  [adminA, medA, med2A, secA, secViewA, anest, adminB, medB] = await Promise.all([
    createUser("i-admin-a"),
    createUser("i-med-a"),
    createUser("i-med2-a"),
    createUser("i-sec-a"),
    createUser("i-sec-ver"),
    createUser("i-anest"),
    createUser("i-admin-b"),
    createUser("i-med-b"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa I (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta I (fictício)");
  for (const [u, r] of [[medA, "medico"], [med2A, "medico"], [secA, "secretaria"], [secViewA, "secretaria"]] as const) {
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
    medA, "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, 'Paciente I', '1979-01-01') returning id",
    [orgA, medA.id]);
  const [plan] = await superQuery<{ id: string }>(
    "select pp.id from payer_plans pp join payers p on p.id = pp.payer_id where pp.active and p.active and pp.organization_id is null order by p.name limit 1");
  [{ id: insurance }] = await as<{ id: string }>(
    medA, "insert into patient_insurances (patient_id, payer_plan_id, card_number) values ($1, $2, '1234 5678') returning id", [patientA, plan.id]);
  profSurgeon = await professional("Dra. Cirurgiã I", "cirurgia.i@exemplo.test", "cirurgiao_principal");
  profAnest = await professional("Dr. Anestesista I", anest.email, "anestesista", anest);
  profAux = await professional("Aux I", "aux.i@exemplo.test", "auxiliar");
});

afterAll(async () => {
  await pool.end();
});

describe("conta e faturamento", () => {
  it("conta nasce ao realizar, com o convênio; quem só vê lê, outra organização não", async () => {
    const s = await performed();
    const b = await billing(secViewA, s);
    expect(b.status).toBe("a_faturar");
    expect(b.payer_label).toMatch(/·/);
    expect(await as(medB, "select * from surgery_billing($1)", [s])).toEqual([]);
    expect(await as(medB, "select id from surgery_billings where surgery_id = $1", [s])).toEqual([]);
    const particular = await performed({ insured: false });
    expect((await billing(medA, particular)).payer_label).toBe("Particular");
    await expectDenied(as(medA, "insert into surgery_billings (organization_id, surgery_id, payer_label) values ($1, $2, 'Outra')", [orgA, s]));
    await expectDenied(as(medA, "delete from surgery_billings where surgery_id = $1", [s]));
  });

  it("faturar: valor e data juntos, nunca no futuro; quem só vê não altera", async () => {
    const s = await performed();
    const { id } = await billing(medA, s);
    await expectDenied(as(secA, "update surgery_billings set billed_amount = 1000 where id = $1", [id]));
    await expectDenied(as(secA, "update surgery_billings set billed_amount = 1000, billed_on = current_date + 3 where id = $1", [id]));
    expect(await as(secViewA, "update surgery_billings set expected_amount = 1 where id = $1 returning id", [id])).toEqual([]);
    expect(await as(medB, "update surgery_billings set expected_amount = 1 where id = $1 returning id", [id])).toEqual([]);
    await expectDenied(as(secA, "update surgery_billings set payer_label = 'Outro' where id = $1", [id]));
    await as(secA, "update surgery_billings set expected_amount = 5000, billed_amount = 4800, billed_on = current_date, protocol = ' P-77 ' where id = $1", [id]);
    expect((await billing(medA, s)).status).toBe("faturado");
    await as(secA, "update surgery_billings set in_analysis = true where id = $1", [id]);
    expect((await billing(medA, s)).status).toBe("em_analise");
    const ev = await as<{ kind: string }>(medA, "select kind from surgery_events where surgery_id = $1 and kind = 'faturamento'", [s]);
    expect(ev.length).toBeGreaterThanOrEqual(2);
  });

  it("recebimentos: parcial, depois pago; apagar lançamento recalcula", async () => {
    const s = await performed();
    const { id } = await billing(medA, s);
    await as(secA, "update surgery_billings set billed_amount = 1000, billed_on = current_date where id = $1", [id]);
    await expectDenied(as(secA, "insert into billing_payments (billing_id, received_on, amount) values ($1, current_date + 1, 100)", [id]));
    await expectDenied(as(secViewA, "insert into billing_payments (billing_id, received_on, amount) values ($1, current_date, 100)", [id]));
    await as(secA, "insert into billing_payments (billing_id, received_on, amount, note) values ($1, current_date, 600, 'Primeira parcela')", [id]);
    expect(await billing(medA, s)).toMatchObject({ status: "pago_parcial", received: "600.00", pending: "400.00" });
    const [p2] = await as<{ id: string }>(secA, "insert into billing_payments (billing_id, received_on, amount) values ($1, current_date, 400) returning id", [id]);
    expect((await billing(medA, s)).status).toBe("pago");
    await as(secA, "delete from billing_payments where id = $1", [p2.id]);
    expect((await billing(medA, s)).status).toBe("pago_parcial");
    expect(await as(medB, "delete from billing_payments where billing_id = $1 returning id", [id])).toEqual([]);
  });

  it("glosa: aberta → recurso → revertida; aceita reduz o devido", async () => {
    const s = await performed();
    const { id } = await billing(medA, s);
    await expectDenied(as(secA, "insert into billing_glosas (billing_id, amount, reason) values ($1, 100, 'Antes de faturar')", [id]));
    await as(secA, "update surgery_billings set billed_amount = 1000, billed_on = current_date where id = $1", [id]);
    await expectDenied(as(secA, "insert into billing_glosas (billing_id, amount, reason) values ($1, 2000, 'Maior que o faturado')", [id]));
    const [g1] = await as<{ id: string; status: string }>(
      secA, "insert into billing_glosas (billing_id, amount, reason, status) values ($1, 300, 'Código não autorizado', 'aceita') returning id, status", [id]).catch(() => [{ id: "", status: "" }]);
    expect(g1.id).toBe("");
    const [g] = await as<{ id: string; status: string }>(secA, "insert into billing_glosas (billing_id, amount, reason) values ($1, 300, 'Código não autorizado') returning id, status", [id]);
    expect(g.status).toBe("aberta");
    await as(secA, "insert into billing_payments (billing_id, received_on, amount) values ($1, current_date, 700)", [id]);
    expect(await billing(medA, s)).toMatchObject({ status: "glosado", glosa_open: "300.00" });
    expect((await expectDenied(as(secA, "update billing_glosas set status = 'em_recurso' where id = $1", [g.id]))).message).toMatch(/data do recurso/);
    await as(secA, "update billing_glosas set status = 'em_recurso', appealed_on = current_date, appeal_protocol = 'REC-1' where id = $1", [g.id]);
    expect((await billing(medA, s)).status).toBe("em_recurso");
    await expectDenied(as(secA, "update billing_glosas set status = 'aberta' where id = $1", [g.id]));
    await expectDenied(as(secA, "update billing_glosas set amount = 10 where id = $1", [g.id]));
    await as(secA, "update billing_glosas set status = 'revertida', recovered_amount = 200 where id = $1", [g.id]);
    // 100 perdidos: devido = 900; recebido 700 → parcial até receber os 200 recuperados.
    expect(await billing(medA, s)).toMatchObject({ status: "pago_parcial", glosa_lost: "100.00", owed: "900.00", pending: "200.00" });
    await as(secA, "insert into billing_payments (billing_id, received_on, amount, note) values ($1, current_date, 200, 'Recurso')", [id]);
    expect((await billing(medA, s)).status).toBe("pago");
    const kinds = (await as<{ kind: string }>(medA, "select kind from surgery_events where surgery_id = $1 order by id", [s])).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["glosa_registrada", "glosa_atualizada", "recebimento_registrado"]));
  });
});

describe("honorários", () => {
  it("regras: médico só da própria equipe, admin com MFA de todas; secretária e outra organização não", async () => {
    await expectDenied(as(medA, "insert into honorarium_rules (organization_id, doctor_id, role, kind, value) values ($1, $2, 'anestesista', 'percentual', 20)", [orgA, med2A.id]));
    await expectDenied(as(medA, "insert into honorarium_rules (organization_id, role, kind, value) values ($1, 'anestesista', 'percentual', 20)", [orgA]));
    await expectDenied(as(secA, "insert into honorarium_rules (organization_id, doctor_id, role, kind, value) values ($1, $2, 'anestesista', 'percentual', 20)", [orgA, medA.id]));
    await expectDenied(as(adminA, "insert into honorarium_rules (organization_id, role, kind, value) values ($1, 'anestesista', 'percentual', 20)", [orgA]));
    await expectDenied(as(medA, "insert into honorarium_rules (organization_id, doctor_id, role, kind, value) values ($1, $2, 'auxiliar', 'percentual', 120)", [orgA, medA.id]));
    await expectDenied(as(medA, "insert into honorarium_rules (organization_id, doctor_id, kind, value) values ($1, $2, 'fixo', 100)", [orgA, medA.id]));
    await expectDenied(as(medB, "insert into honorarium_rules (organization_id, doctor_id, role, kind, value) values ($1, $2, 'auxiliar', 'fixo', 100)", [orgA, medB.id]));
    // Regra da organização (admin), regras da equipe do médico A e uma vencida.
    await asAal2(adminA, "insert into honorarium_rules (organization_id, role, kind, value) values ($1, 'auxiliar', 'percentual', 5)", [orgA]);
    await as(medA, "insert into honorarium_rules (organization_id, doctor_id, role, kind, value) values ($1, $2, 'cirurgiao_principal', 'percentual', 70)", [orgA, medA.id]);
    await as(medA, "insert into honorarium_rules (organization_id, doctor_id, role, kind, value) values ($1, $2, 'anestesista', 'percentual', 20)", [orgA, medA.id]);
    await as(medA, "insert into honorarium_rules (organization_id, doctor_id, professional_id, kind, value, valid_from, valid_to) values ($1, $2, $3, 'fixo', 999, '2020-01-01', '2020-12-31')", [orgA, medA.id, profAnest]);
    await as(medA, "insert into honorarium_rules (organization_id, doctor_id, role, procedure_id, kind, value) values ($1, $2, 'auxiliar', $3, 'fixo', 150)", [orgA, medA.id, proc]);
    expect((await as(secA, "select id from honorarium_rules where organization_id = $1", [orgA])).length).toBe(5);
    expect((await as(med2A, "select id from honorarium_rules where organization_id = $1", [orgA])).length).toBe(1);
    expect(await as(medB, "select id from honorarium_rules where organization_id = $1", [orgA])).toEqual([]);
  });

  it("previsto sobre o faturado, distribuível sobre o recebido, a regra mais específica vence", async () => {
    const s = await performed();
    const { id } = await billing(medA, s);
    await as(secA, "update surgery_billings set billed_amount = 1000, billed_on = current_date where id = $1", [id]);
    let rows = await hon(secViewA, s);
    expect(byProf(rows, profSurgeon)).toMatchObject({ expected: "700.00", distributable: "0.00" });
    expect(byProf(rows, profAnest)).toMatchObject({ expected: "200.00" });
    // Auxiliar: fixo de 150 do procedimento vence o percentual da organização.
    expect(byProf(rows, profAux)).toMatchObject({ expected: "150.00", distributable: "0.00" });
    await as(secA, "insert into billing_payments (billing_id, received_on, amount) values ($1, current_date, 500)", [id]);
    rows = await hon(medA, s);
    expect(byProf(rows, profSurgeon).distributable).toBe("350.00");
    expect(byProf(rows, profAnest).distributable).toBe("100.00");
    expect(byProf(rows, profAux).distributable).toBe("75.00");
    // Pagamento ao profissional da equipe; fora da equipe, não.
    await expectDenied(as(secViewA, "insert into honorarium_payouts (billing_id, professional_id, paid_on, amount) values ($1, $2, current_date, 50)", [id, profAnest]));
    const [{ id: stranger }] = await as<{ id: string }>(medA, "insert into professionals (organization_id, full_name, default_role) values ($1, 'Fora da equipe', 'auxiliar') returning id", [orgA]);
    await expectDenied(as(secA, "insert into honorarium_payouts (billing_id, professional_id, paid_on, amount) values ($1, $2, current_date, 50)", [id, stranger]));
    await as(secA, "insert into honorarium_payouts (billing_id, professional_id, paid_on, amount, note) values ($1, $2, current_date, 60, 'PIX')", [id, profAnest]);
    expect(byProf(await hon(medA, s), profAnest)).toMatchObject({ paid: "60.00", pending: "40.00" });
    expect(await as(medB, "select * from surgery_honorariums($1)", [s])).toEqual([]);
  });

  it("sem regra: aparece com zero, para a equipe configurar", async () => {
    const [{ id: p2 }] = await as<{ id: string }>(
      med2A, "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, 'Paciente I2', '1990-01-01') returning id",
      [orgA, med2A.id]);
    const s = await performed({ doctor: med2A, patient: p2, insured: false });
    const { id } = await billing(med2A, s);
    await as(med2A, "update surgery_billings set billed_amount = 2000, billed_on = current_date where id = $1", [id]);
    const rows = await hon(med2A, s);
    expect(byProf(rows, profSurgeon)).toMatchObject({ rule_id: null, expected: "0.00" });
    // A regra da organização (auxiliar 5%) vale para todas as equipes.
    expect(byProf(rows, profAux).expected).toBe("100.00");
  });
});

describe("relatórios", () => {
  it("totais e quebras para quem acompanha; admin com MFA vê números; outra organização, nada", async () => {
    const [m] = await as<{ contas: number; faturado: string; recebido: string; em_recurso: string; honorarios_pagos: string }>(
      medA, "select * from finance_summary($1)", [orgA]);
    expect(m.contas).toBeGreaterThanOrEqual(6);
    expect(Number(m.faturado)).toBeGreaterThanOrEqual(4800 + 1000 * 3);
    expect(Number(m.honorarios_pagos)).toBe(60);
    // med2A vê só a própria cirurgia.
    const [m2] = await as<{ contas: number; faturado: string }>(med2A, "select * from finance_summary($1)", [orgA]);
    expect(m2).toMatchObject({ contas: 1, faturado: "2000.00" });
    const [adm] = await asAal2<{ contas: number }>(adminA, "select * from finance_summary($1)", [orgA]);
    expect(adm.contas).toBe(m.contas + 1);
    const [noMfa] = await as<{ contas: number }>(adminA, "select * from finance_summary($1)", [orgA]);
    expect(noMfa.contas).toBe(0);
    expect(await as(medB, "select * from finance_summary($1)", [orgA])).toEqual([]);

    const byPayer = await as<{ group_label: string; contas: number }>(medA, "select * from finance_breakdown($1, 'convenio')", [orgA]);
    expect(byPayer.map((r) => r.group_label)).toContain("Particular");
    const byDoctor = await asAal2<{ group_key: string }>(adminA, "select * from finance_breakdown($1, 'medico')", [orgA]);
    expect(byDoctor.map((r) => r.group_key).sort()).toEqual([medA.id, med2A.id].sort());
    expect(await as(medA, "select * from finance_breakdown($1, 'qualquer')", [orgA])).toEqual([]);
    const rep = await as<{ professional_id: string; pago: string; sem_regra: number }>(medA, "select * from honorarium_report($1)", [orgA]);
    expect(rep.find((r) => r.professional_id === profAnest)!.pago).toBe("60.00");
    expect(await as(medB, "select * from honorarium_report($1)", [orgA])).toEqual([]);
  });
});
