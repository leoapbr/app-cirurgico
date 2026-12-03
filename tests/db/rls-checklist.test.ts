/**
 * Testes do checklist pré-operatório (PRD módulo 07): modelo por organização,
 * itens por cirurgia, itens automáticos, prazos, permissões e isolamento.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, as, asAal2, createOrg, createUser, expectDenied, pool, superQuery, type TestUser } from "./helpers";

let adminA: TestUser, medA: TestUser, med2A: TestUser, secA: TestUser, secViewA: TestUser, adminB: TestUser, medB: TestUser;
let orgA: string, orgB: string, hospital: string, procSample: string, procCoded: string, patientA: string;

const future = (days: number, hour = 10) => {
  const d = new Date(Date.now() + days * 86400000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00-03:00`;
};
const todaySP = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

type Item = {
  id: string;
  check_kind: string;
  title: string;
  responsible_role: string;
  responsible_user_id: string | null;
  due_date: string | null;
  status: string;
  effective_status: string;
  is_custom: boolean;
};

async function surgery(opts: { schedule?: boolean; procs?: string[]; days?: number } = {}) {
  const [s] = await as<{ id: string }>(
    medA,
    `insert into surgeries (organization_id, patient_id, responsible_doctor_id, hospital_id, scheduled_start)
     values ($1, $2, $3, $4, $5) returning id`,
    [orgA, patientA, medA.id, hospital, future(opts.days ?? 10)],
  );
  for (const p of opts.procs ?? [procSample]) {
    await as(medA, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s.id, p]);
  }
  if (opts.schedule ?? true) await as(medA, "update surgeries set status = 'agendada' where id = $1", [s.id]);
  return s.id;
}

const items = (user: TestUser, s: string) =>
  as<Item>(user, "select *, to_char(due_date, 'YYYY-MM-DD') as due_date from surgery_checklist($1)", [s]);
const byKind = async (user: TestUser, s: string, kind: string) => (await items(user, s)).find((i) => i.check_kind === kind)!;
const byTitle = async (user: TestUser, s: string, re: RegExp) => (await items(user, s)).find((i) => re.test(i.title))!;
const status = (user: TestUser, s: string) =>
  as<{ st: string | null }>(user, "select checklist_status(s) as st from surgeries s where id = $1", [s]).then((r) => r[0]?.st);

beforeAll(async () => {
  [adminA, medA, med2A, secA, secViewA, adminB, medB] = await Promise.all([
    createUser("ck-admin-a"),
    createUser("ck-med-a"),
    createUser("ck-med2-a"),
    createUser("ck-sec-a"),
    createUser("ck-sec-ver"),
    createUser("ck-admin-b"),
    createUser("ck-med-b"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa Checklist (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta Checklist (fictício)");
  for (const [u, r] of [[medA, "medico"], [med2A, "medico"], [secA, "secretaria"], [secViewA, "secretaria"]] as const) {
    await addMember(adminA, orgA, u, [r]);
  }
  await addMember(adminB, orgB, medB, ["medico"]);
  const del = "insert into delegations (organization_id, secretary_user_id, doctor_user_id, scope) values ($1, $2, $3, $4)";
  await as(medA, del, [orgA, secA.id, medA.id, "operar"]);
  await as(medA, del, [orgA, secViewA.id, medA.id, "ver"]);

  [{ id: hospital }] = await superQuery<{ id: string }>("select id from hospitals where organization_id is null order by name limit 1");
  [{ id: procSample }] = await superQuery<{ id: string }>(
    "select p.id from procedures p join procedure_catalogs c on c.id = p.catalog_id where c.source = 'amostra' order by p.description limit 1",
  );
  [{ id: procCoded }] = await as<{ id: string }>(
    medA, "insert into procedures (organization_id, code, description) values ($1, 'CK-01', 'Procedimento com código (teste)') returning id", [orgA]);
  [{ id: patientA }] = await as<{ id: string }>(
    medA,
    "insert into patients (organization_id, responsible_doctor_id, full_name, birth_date) values ($1, $2, 'Paciente Checklist A', '1985-06-01') returning id",
    [orgA, medA.id],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("modelo da organização", () => {
  it("organização nova já vem com os 12 itens (PRD + GO), 3 deles automáticos", async () => {
    const rows = await as<{ check_kind: string; title: string }>(
      medA, "select check_kind, title from checklist_template_items where organization_id = $1 order by position", [orgA]);
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.check_kind !== "manual").map((r) => r.check_kind).sort()).toEqual(["autorizacao", "equipe", "tuss"]);
  });

  it("médico configura; secretária não; admin só com MFA; outra organização não", async () => {
    const [t] = await as<{ id: string; check_kind: string }>(
      medA, "insert into checklist_template_items (organization_id, title, due_days_before) values ($1, '  Jejum   confirmado ', 1) returning id, check_kind", [orgA]);
    expect(t.check_kind).toBe("manual");
    expect((await superQuery<{ title: string }>("select title from checklist_template_items where id = $1", [t.id]))[0].title).toBe("Jejum confirmado");
    await expectDenied(as(secA, "insert into checklist_template_items (organization_id, title) values ($1, 'Pela secretária')", [orgA]));
    await expectDenied(as(adminA, "insert into checklist_template_items (organization_id, title) values ($1, 'Admin sem MFA')", [orgA]));
    await asAal2(adminA, "update checklist_template_items set active = false where id = $1", [t.id]);
    await expectDenied(as(medB, "insert into checklist_template_items (organization_id, title) values ($1, 'Intrusa')", [orgA]));
    expect(await as(medB, "select id from checklist_template_items where organization_id = $1", [orgA])).toEqual([]);
    // Tipo automático não se escolhe nem se troca.
    await expectDenied(as(medA, "insert into checklist_template_items (organization_id, title, check_kind) values ($1, 'Falso', 'equipe')", [orgA]));
    await expectDenied(as(medA, "update checklist_template_items set check_kind = 'manual' where organization_id = $1", [orgA]));
    await expectDenied(as(medA, "delete from checklist_template_items where id = $1", [t.id]));
  });

  it("procedimento de outra organização não entra no modelo", async () => {
    const [{ id: procB }] = await as<{ id: string }>(
      medB, "insert into procedures (organization_id, description) values ($1, 'Próprio de B') returning id", [orgB]);
    await expectDenied(as(medA, "insert into checklist_template_items (organization_id, title, procedure_id) values ($1, 'Item de B', $2)", [orgA, procB]));
  });
});

describe("checklist da cirurgia", () => {
  it("nasce ao agendar; rascunho só ganha por pedido", async () => {
    const draft = await surgery({ schedule: false });
    expect(await items(medA, draft)).toEqual([]);
    expect(await status(medA, draft)).toBe("sem_checklist");
    await expectDenied(as(secViewA, "select ensure_surgery_checklist($1)", [draft]));
    expect((await as<{ n: number }>(secA, "select ensure_surgery_checklist($1) as n", [draft]))[0].n).toBe(12);
    expect((await as<{ n: number }>(secA, "select ensure_surgery_checklist($1) as n", [draft]))[0].n).toBe(0);

    const s = await surgery();
    const list = await items(medA, s);
    expect(list).toHaveLength(12);
    // Item do papel médico já vem com o médico da cirurgia; prazo = dias antes.
    const tuss = list.find((i) => i.check_kind === "tuss")!;
    expect(tuss.responsible_user_id).toBe(medA.id);
    expect(tuss.due_date).toBe(addDays(future(10).slice(0, 10), -10));
  });

  it("itens automáticos seguem o que está registrado na cirurgia", async () => {
    const s = await surgery({ procs: [procSample] });
    // Amostra sem código → TUSS em aberto; particular → autorização ok; sem equipe → aberto.
    expect((await byKind(medA, s, "tuss")).effective_status).toBe("aberto");
    expect((await byKind(medA, s, "autorizacao")).effective_status).toBe("feito");
    expect((await byKind(medA, s, "equipe")).effective_status).toBe("aberto");
    await as(medA, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s, procCoded]);
    await as(medA, "delete from surgery_procedures where surgery_id = $1 and procedure_id = $2", [s, procSample]);
    expect((await byKind(medA, s, "tuss")).effective_status).toBe("feito");
    // Automático não se marca à mão; pode ser dispensado com motivo.
    const eq = await byKind(medA, s, "equipe");
    await expectDenied(as(secA, "update surgery_checklist_items set status = 'feito' where id = $1", [eq.id]));
    await as(secA, "update surgery_checklist_items set status = 'dispensado', note = 'Cirurgia sem anestesista' where id = $1", [eq.id]);
    expect((await byKind(medA, s, "equipe")).effective_status).toBe("dispensado");
  });

  it("marcar, dispensar e reabrir; quem só vê ou é de fora não mexe", async () => {
    const s = await surgery();
    const it1 = await byTitle(medA, s, /Sala e horário/);
    await expectDenied(as(secViewA, "update surgery_checklist_items set status = 'feito' where id = $1", [it1.id]).then((r) => {
      if (!r.length) throw new Error("negado");
    }));
    expect(await as(med2A, "update surgery_checklist_items set status = 'feito' where id = $1 returning id", [it1.id])).toEqual([]);
    expect(await as(medB, "select id from surgery_checklist_items where surgery_id = $1", [s])).toEqual([]);
    expect(await as(adminA, "select * from surgery_checklist($1)", [s])).toEqual([]);

    const [done] = await as<{ done_by: string; done_at: string | null }>(
      secA, "update surgery_checklist_items set status = 'feito' where id = $1 returning done_by, done_at", [it1.id]);
    expect(done.done_by).toBe(secA.id);
    expect(done.done_at).not.toBeNull();
    await expectDenied(as(secA, "update surgery_checklist_items set status = 'dispensado', note = null where id = $1", [it1.id]));
    const [back] = await as<{ done_by: string | null }>(
      medA, "update surgery_checklist_items set status = 'aberto' where id = $1 returning done_by", [it1.id]);
    expect(back.done_by).toBeNull();
    // Só as colunas do formulário se alteram; nada se apaga.
    await expectDenied(as(medA, "update surgery_checklist_items set title = 'Outro' where id = $1", [it1.id]));
    await expectDenied(as(medA, "delete from surgery_checklist_items where id = $1", [it1.id]));

    const events = await superQuery<{ kind: string; note: string }>(
      "select kind, note from surgery_events where surgery_id = $1 and kind like 'checklist%' order by id", [s]);
    expect(events.map((e) => e.kind)).toEqual(["checklist_item", "checklist_item"]);
  });

  it("responsável precisa ser médico ou secretária ativa da organização", async () => {
    const s = await surgery();
    const it1 = await byTitle(medA, s, /Documentos/);
    await as(medA, "update surgery_checklist_items set responsible_user_id = $2 where id = $1", [it1.id, secA.id]);
    expect((await byTitle(medA, s, /Documentos/)).responsible_user_id).toBe(secA.id);
    await expectDenied(as(medA, "update surgery_checklist_items set responsible_user_id = $2 where id = $1", [it1.id, medB.id]));
  });

  it("item avulso entra no fim, sempre manual e em aberto", async () => {
    const s = await surgery();
    const [c] = await as<{ check_kind: string; status: string; position: number }>(
      secA,
      "insert into surgery_checklist_items (surgery_id, title, due_on) values ($1, 'Reservar sangue', $2) returning check_kind, status, position",
      [s, todaySP()],
    );
    expect(c).toMatchObject({ check_kind: "manual", status: "aberto" });
    expect(c.position).toBeGreaterThan(80);
    const custom = await byTitle(medA, s, /Reservar sangue/);
    expect(custom.is_custom).toBe(true);
    await expectDenied(as(secViewA, "insert into surgery_checklist_items (surgery_id, title) values ($1, 'Pela secretária que só vê')", [s]));
    await expectDenied(as(medB, "insert into surgery_checklist_items (surgery_id, title) values ($1, 'Intrusa')", [s]));
  });

  it("subestado: atrasado com prazo vencido, concluído (pronta) com tudo resolvido", async () => {
    const s = await surgery({ procs: [procCoded] });
    expect(await status(medA, s)).toBe("em_andamento");
    const doc = await byTitle(medA, s, /Documentos/);
    await as(secA, "update surgery_checklist_items set due_on = $2 where id = $1", [doc.id, addDays(todaySP(), -1)]);
    expect(await status(medA, s)).toBe("atrasado");
    const pending = await as<{ title: string; overdue: boolean; surgery_id: string }>(medA, "select * from checklist_pending($1)", [orgA]);
    expect(pending.some((p) => p.surgery_id === s && p.title.startsWith("Documentos") && p.overdue)).toBe(true);
    expect(await as(medB, "select * from checklist_pending($1)", [orgA])).toEqual([]);
    expect(await as(adminA, "select * from checklist_pending($1)", [orgA])).toEqual([]);

    for (const i of await items(medA, s)) {
      if (i.effective_status !== "aberto") continue;
      if (i.check_kind === "manual") await as(secA, "update surgery_checklist_items set status = 'feito' where id = $1", [i.id]);
      else await as(secA, "update surgery_checklist_items set status = 'dispensado', note = 'Não se aplica no teste' where id = $1", [i.id]);
    }
    expect(await status(medA, s)).toBe("concluido");
    expect(await status(medB, s)).toBeUndefined(); // nem vê a cirurgia
  });

  it("item ligado a procedimento entra quando o procedimento entra", async () => {
    await as(medA, "insert into checklist_template_items (organization_id, title, procedure_id) values ($1, 'Kit específico separado', $2)", [orgA, procCoded]);
    const s = await surgery({ procs: [procSample] });
    expect((await items(medA, s)).some((i) => i.title === "Kit específico separado")).toBe(false);
    await as(medA, "insert into surgery_procedures (surgery_id, procedure_id) values ($1, $2)", [s, procCoded]);
    expect((await items(medA, s)).some((i) => i.title === "Kit específico separado")).toBe(true);
  });

  it("cirurgia cancelada congela o checklist", async () => {
    const s = await surgery();
    const it1 = await byTitle(medA, s, /Pendências/);
    await as(medA, "update surgeries set status = 'cancelada', cancel_reason = 'pedido_paciente', cancel_note = 'Paciente pediu adiamento' where id = $1", [s]);
    await expectDenied(as(medA, "update surgery_checklist_items set status = 'feito' where id = $1", [it1.id]));
    await expectDenied(as(medA, "select ensure_surgery_checklist($1)", [s]));
  });
});
