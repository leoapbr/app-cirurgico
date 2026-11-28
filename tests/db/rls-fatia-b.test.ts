/**
 * Testes de isolamento e permissões da fatia B (profissionais).
 * Mesma abordagem da fatia A: Postgres real com RLS, assumindo o papel
 * `authenticated`/`anon` e o JWT de cada pessoa fictícia.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  as,
  asAal2,
  createOrg,
  createUser,
  expectDenied,
  newToken,
  pool,
  superQuery,
  type TestUser,
} from "./helpers";

let adminA: TestUser, medA: TestUser, secA: TestUser, secNoDelA: TestUser, profMemberA: TestUser;
let adminB: TestUser, medB: TestUser;
let anest: TestUser, outsider: TestUser;
let orgA: string, orgB: string;
let goSpecialty: string, anestSpecialty: string;

const insertProf = (user: TestUser, org: string, name: string, extra: Record<string, unknown> = {}, aal2 = false) => {
  const cols = ["organization_id", "full_name", ...Object.keys(extra)];
  const vals = [org, name, ...Object.values(extra)];
  const sql = `insert into professionals (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning id`;
  return (aal2 ? asAal2<{ id: string }>(user, sql, vals) : as<{ id: string }>(user, sql, vals)).then((r) => r[0].id);
};

const inviteProf = async (user: TestUser, org: string, professionalId: string) => {
  const { token, hash } = newToken();
  await as(user, "insert into professional_invitations (organization_id, professional_id, token_hash) values ($1, $2, $3)", [
    org,
    professionalId,
    hash,
  ]);
  return token;
};

beforeAll(async () => {
  [adminA, medA, secA, secNoDelA, profMemberA, adminB, medB, anest, outsider] = await Promise.all([
    createUser("b-admin-a"),
    createUser("b-med-a"),
    createUser("b-sec-a"),
    createUser("b-sec-sem-delegacao-a"),
    createUser("b-prof-membro-a"),
    createUser("b-admin-b"),
    createUser("b-med-b"),
    createUser("b-anestesista"),
    createUser("b-outsider"),
  ]);
  orgA = await createOrg(adminA, "Clínica Alfa B (fictícia)");
  orgB = await createOrg(adminB, "Grupo Beta B (fictício)");
  await addMember(adminA, orgA, medA, ["medico"]);
  await addMember(adminA, orgA, secA, ["secretaria"]);
  await addMember(adminA, orgA, secNoDelA, ["secretaria"]);
  await addMember(adminA, orgA, profMemberA, ["profissional"]);
  await addMember(adminB, orgB, medB, ["medico"]);
  await as(medA, "insert into delegations (organization_id, secretary_user_id, doctor_user_id) values ($1, $2, $3)", [
    orgA,
    secA.id,
    medA.id,
  ]);
  const specs = await superQuery<{ id: string; name: string }>(
    "select id, name from specialties where name in ('Ginecologia e Obstetrícia', 'Anestesiologia')",
  );
  goSpecialty = specs.find((s) => s.name === "Ginecologia e Obstetrícia")!.id;
  anestSpecialty = specs.find((s) => s.name === "Anestesiologia")!.id;
});

afterAll(async () => {
  await pool.end();
});

describe("cadastro e leitura do diretório", () => {
  it("médico, secretária com delegação e admin com MFA cadastram", async () => {
    expect(await insertProf(medA, orgA, "Dra. Fictícia Um", { default_role: "cirurgiao_principal" })).toBeTruthy();
    expect(await insertProf(secA, orgA, "Instrumentador Fictício", { default_role: "instrumentador" })).toBeTruthy();
    expect(await insertProf(adminA, orgA, "Auxiliar Fictício", { default_role: "auxiliar" }, true)).toBeTruthy();
  });

  it("secretária sem delegação, profissional membro e admin sem MFA não cadastram", async () => {
    await expectDenied(insertProf(secNoDelA, orgA, "Tentativa Sec"));
    await expectDenied(insertProf(profMemberA, orgA, "Tentativa Prof"));
    await expectDenied(insertProf(adminA, orgA, "Tentativa Admin aal1"));
  });

  it("delegação revogada tira da secretária o direito de cadastrar", async () => {
    const sec2 = await createUser("b-sec-temp");
    await addMember(adminA, orgA, sec2, ["secretaria"]);
    const [{ id }] = await as<{ id: string }>(
      medA,
      "insert into delegations (organization_id, secretary_user_id, doctor_user_id) values ($1, $2, $3) returning id",
      [orgA, sec2.id, medA.id],
    );
    expect(await insertProf(sec2, orgA, "Cadastro com delegação")).toBeTruthy();
    await as(medA, "update delegations set revoked_at = now() where id = $1", [id]);
    await expectDenied(insertProf(sec2, orgA, "Cadastro sem delegação"));
  });

  it("todos os membros ativos leem o diretório, inclusive secretária sem delegação", async () => {
    for (const u of [medA, secA, secNoDelA, profMemberA]) {
      const rows = await as(u, "select id from professionals where organization_id = $1", [orgA]);
      expect(rows.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("membro de B, quem não tem organização e anônimo não veem o diretório de A", async () => {
    const [{ id }] = await superQuery<{ id: string }>("select id from professionals where organization_id = $1 limit 1", [orgA]);
    expect((await as(medB, "select 1 from professionals where id = $1", [id])).length).toBe(0);
    expect((await asAal2(adminB, "select 1 from professionals where organization_id = $1", [orgA])).length).toBe(0);
    expect((await as(outsider, "select 1 from professionals")).length).toBe(0);
    expect((await as(outsider, "select 1 from professional_specialties")).length).toBe(0);
    for (const t of ["professionals", "professional_specialties", "professional_invitations", "specialties"]) {
      const err = await expectDenied(as(null, `select 1 from ${t}`));
      expect(err.code).toBe("42501");
    }
  });

  it("ninguém de A cadastra, altera, convida ou mexe em especialidades em B", async () => {
    const profB = await insertProf(medB, orgB, "Profissional da Beta", { email: "beta.prof@exemplo.test" });
    await expectDenied(insertProf(medA, orgB, "Invasor"));
    expect((await as(medA, "update professionals set notes = 'x' where id = $1 returning id", [profB])).length).toBe(0);
    await expectDenied(as(medA, "insert into professional_specialties (professional_id, specialty_id) values ($1, $2)", [profB, goSpecialty]));
    await expectDenied(inviteProf(medA, orgB, profB));
    await expectDenied(inviteProf(medA, orgA, profB)); // org certa, profissional de outra org
    const [{ notes }] = await superQuery<{ notes: string | null }>("select notes from professionals where id = $1", [profB]);
    expect(notes).toBeNull();
  });

  it("ninguém apaga cadastro nem define a conta vinculada diretamente", async () => {
    const id = await insertProf(medA, orgA, "Cadastro Permanente");
    await expectDenied(as(medA, "delete from professionals where id = $1", [id]));
    await expectDenied(as(medA, "update professionals set user_id = $2 where id = $1", [id, medA.id]));
    await expectDenied(
      as(medA, "insert into professionals (organization_id, full_name, user_id) values ($1, 'Com conta', $2)", [orgA, medA.id]),
    );
  });

  it("não move cadastro para outra organização", async () => {
    const id = await insertProf(medA, orgA, "Cadastro Fixo");
    await expectDenied(as(medA, "update professionals set organization_id = $2 where id = $1", [id, orgB]));
  });

  it("e-mail e registro no conselho não se repetem na organização, mas podem existir em outra", async () => {
    await insertProf(medA, orgA, "CRM Único", { council_type: "CRM", council_number: "123456", council_state: "SP", email: "crm.unico@exemplo.test" });
    await expectDenied(insertProf(medA, orgA, "CRM Repetido", { council_type: "CRM", council_number: "123456", council_state: "SP" }));
    await expectDenied(insertProf(medA, orgA, "E-mail Repetido", { email: "CRM.UNICO@exemplo.test" }));
    expect(await insertProf(medB, orgB, "Mesmo CRM em B", { council_type: "CRM", council_number: "123456", council_state: "SP" })).toBeTruthy();
  });

  it("registro do conselho exige número e UF", async () => {
    await expectDenied(insertProf(medA, orgA, "Sem número", { council_type: "CRM" }));
    await expectDenied(insertProf(medA, orgA, "Sem UF", { council_type: "CRM", council_number: "999" }));
  });

  it("especialidades: quem gere vincula; membro sem permissão não", async () => {
    const id = await insertProf(medA, orgA, "Com Especialidade");
    await as(secA, "insert into professional_specialties (professional_id, specialty_id) values ($1, $2)", [id, goSpecialty]);
    const [row] = await superQuery<{ organization_id: string }>(
      "select organization_id from professional_specialties where professional_id = $1",
      [id],
    );
    expect(row.organization_id).toBe(orgA);
    await expectDenied(as(profMemberA, "insert into professional_specialties (professional_id, specialty_id) values ($1, $2)", [id, anestSpecialty]));
    expect((await as(secNoDelA, "delete from professional_specialties where professional_id = $1 returning id", [id])).length).toBe(0);
  });

  it("catálogo de especialidades é só leitura", async () => {
    await expectDenied(as(medA, "insert into specialties (name) values ('Inventada')"));
    await expectDenied(as(medA, "update specialties set name = 'x' where id = $1", [goSpecialty]));
  });
});

describe("convite de vínculo do profissional", () => {
  let profId: string;
  let token: string;

  beforeAll(async () => {
    profId = await insertProf(medA, orgA, "Anestesista Convidada", {
      email: anest.email,
      default_role: "anestesista",
      council_type: "CRM",
      council_number: "777",
      council_state: "SP",
      notes: "Observação interna da Alfa",
    });
    token = await inviteProf(medA, orgA, profId);
  });

  it("hash do token não é legível; e-mail vem do cadastro, não de quem convida", async () => {
    await expectDenied(as(medA, "select token_hash from professional_invitations where professional_id = $1", [profId]));
    const [{ email }] = await as<{ email: string }>(medA, "select email from professional_invitations where professional_id = $1", [profId]);
    expect(email).toBe(anest.email.toLowerCase());
  });

  it("só quem gere vê e cria convites", async () => {
    expect((await as(secNoDelA, "select 1 from professional_invitations")).length).toBe(0);
    expect((await as(profMemberA, "select 1 from professional_invitations")).length).toBe(0);
    const other = await insertProf(medA, orgA, "Outro convidável", { email: "outro.convidavel@exemplo.test" });
    await expectDenied(inviteProf(secNoDelA, orgA, other));
  });

  it("não convida cadastro sem e-mail nem duplica convite aberto", async () => {
    const semEmail = await insertProf(medA, orgA, "Sem e-mail");
    await expectDenied(inviteProf(medA, orgA, semEmail));
    await expectDenied(inviteProf(medA, orgA, profId));
  });

  it("prévia mostra só nome, organização e e-mail mascarado, inclusive para anônimo", async () => {
    const [p] = await as<{ organization_name: string; professional_name: string; email_hint: string; status: string }>(
      null,
      "select * from get_professional_invitation($1)",
      [token],
    );
    expect(p.organization_name).toBe("Clínica Alfa B (fictícia)");
    expect(p.professional_name).toBe("Anestesista Convidada");
    expect(p.email_hint).not.toContain(anest.email.split("@")[0]);
    expect(p.status).toBe("pendente");
    expect(await as(null, "select * from get_professional_invitation('token-inexistente-000000000000')")).toEqual([]);
  });

  it("aceitar exige conta com o mesmo e-mail, confirmado", async () => {
    await expectDenied(as(null, "select accept_professional_invitation($1)", [token]));
    const err = await expectDenied(as(outsider, "select accept_professional_invitation($1)", [token]));
    expect(err.message).toMatch(/outro e-mail/);
    const [{ v }] = await as<{ v: boolean }>(outsider, "select professional_invitation_is_for_me($1) as v", [token]);
    expect(v).toBe(false);
  });

  it("e-mail não confirmado não aceita", async () => {
    const unconfirmed = await createUser("b-nao-confirmado", { confirmed: false });
    const id = await insertProf(medA, orgA, "Não confirmado", { email: unconfirmed.email });
    const t = await inviteProf(medA, orgA, id);
    await expectDenied(as(unconfirmed, "select accept_professional_invitation($1)", [t]));
  });

  it("aceite liga a conta ao cadastro, sem virar membro da organização", async () => {
    const [{ v }] = await as<{ v: boolean }>(anest, "select professional_invitation_is_for_me($1) as v", [token]);
    expect(v).toBe(true);
    await as(anest, "select accept_professional_invitation($1)", [token]);
    const [row] = await superQuery<{ user_id: string; linked_at: string }>("select user_id, linked_at from professionals where id = $1", [profId]);
    expect(row.user_id).toBe(anest.id);
    expect(row.linked_at).toBeTruthy();
    // Não é membro: não lê a organização, o diretório nem os membros.
    expect((await as(anest, "select 1 from organizations where id = $1", [orgA])).length).toBe(0);
    expect((await as(anest, "select 1 from professionals where organization_id = $1", [orgA])).length).toBe(0);
    expect((await as(anest, "select 1 from memberships where organization_id = $1", [orgA])).length).toBe(0);
    // Vê o próprio vínculo, sem as observações internas.
    const links = await as<Record<string, unknown>>(anest, "select * from my_professional_links()");
    expect(links).toHaveLength(1);
    expect(links[0].organization_name).toBe("Clínica Alfa B (fictícia)");
    expect(links[0]).not.toHaveProperty("notes");
    // Convite usado não serve de novo.
    await expectDenied(as(anest, "select accept_professional_invitation($1)", [token]));
  });

  it("vinculado, a organização não altera nome, e-mail, registro nem especialidades; altera função, notas e situação", async () => {
    await expectDenied(as(medA, "update professionals set full_name = 'Outro nome' where id = $1", [profId]));
    await expectDenied(as(medA, "update professionals set council_number = '000' where id = $1", [profId]));
    await expectDenied(as(medA, "update professionals set email = 'troca@exemplo.test' where id = $1", [profId]));
    await expectDenied(as(medA, "insert into professional_specialties (professional_id, specialty_id) values ($1, $2)", [profId, goSpecialty]));
    const ok = await as(medA, "update professionals set default_role = 'anestesista', notes = 'Plantão às terças' where id = $1 returning id", [profId]);
    expect(ok).toHaveLength(1);
  });

  it("recusa funciona sem conta e encerra o convite", async () => {
    const id = await insertProf(medA, orgA, "Recusa Anônima", { email: "recusa.anonima@exemplo.test" });
    const t = await inviteProf(medA, orgA, id);
    const [{ ok }] = await as<{ ok: boolean }>(null, "select decline_professional_invitation($1) as ok", [t]);
    expect(ok).toBe(true);
    const [{ ok: again }] = await as<{ ok: boolean }>(null, "select decline_professional_invitation($1) as ok", [t]);
    expect(again).toBe(false);
  });

  it("convite expirado ou cancelado não dá vínculo; prorrogação registra quem prorrogou", async () => {
    const u = await createUser("b-expira");
    const id = await insertProf(medA, orgA, "Expira", { email: u.email });
    const t = await inviteProf(medA, orgA, id);
    await superQuery("alter table professional_invitations disable trigger professional_invitations_guard");
    await superQuery("update professional_invitations set expires_at = now() - interval '1 minute' where professional_id = $1", [id]);
    await superQuery("alter table professional_invitations enable trigger professional_invitations_guard");
    await expectDenied(as(u, "select accept_professional_invitation($1)", [t]));

    const [{ id: invId }] = await as<{ id: string }>(
      medA,
      "update professional_invitations set expires_at = now() + interval '7 days' where professional_id = $1 and revoked_at is null returning id",
      [id],
    );
    const [inv] = await superQuery<{ extended_by: string }>("select extended_by from professional_invitations where id = $1", [invId]);
    expect(inv.extended_by).toBe(medA.id);
    await expectDenied(as(medA, "update professional_invitations set expires_at = now() + interval '60 days' where id = $1", [invId]));

    await as(medA, "update professional_invitations set revoked_at = now() where id = $1", [invId]);
    await expectDenied(as(u, "select accept_professional_invitation($1)", [t]));
    await expectDenied(as(medA, "update professional_invitations set revoked_at = null where id = $1", [invId]));
  });

  it("desativar o cadastro ou trocar o e-mail cancela o convite aberto", async () => {
    const u = await createUser("b-desativa");
    const id = await insertProf(medA, orgA, "Desativa", { email: u.email });
    const t = await inviteProf(medA, orgA, id);
    await as(medA, "update professionals set active = false where id = $1", [id]);
    await expectDenied(as(u, "select accept_professional_invitation($1)", [t]));

    const u2 = await createUser("b-troca-email");
    const id2 = await insertProf(medA, orgA, "Troca e-mail", { email: u2.email });
    const t2 = await inviteProf(medA, orgA, id2);
    await as(medA, "update professionals set email = 'novo.email@exemplo.test' where id = $1", [id2]);
    await expectDenied(as(u2, "select accept_professional_invitation($1)", [t2]));
  });

  it("aceite pela tela Minha conta vale só para o e-mail da sessão", async () => {
    const u = await createUser("b-por-id");
    const id = await insertProf(medA, orgA, "Por ID", { email: u.email });
    await inviteProf(medA, orgA, id);
    const mine = await as<{ id: string; organization_name: string }>(u, "select * from my_professional_invitations()");
    expect(mine).toHaveLength(1);
    expect((await as(outsider, "select * from my_professional_invitations()")).length).toBe(0);
    await expectDenied(as(outsider, "select accept_my_professional_invitation($1)", [mine[0].id]));
    const [{ ok }] = await as<{ ok: boolean }>(outsider, "select decline_my_professional_invitation($1) as ok", [mine[0].id]);
    expect(ok).toBe(false);
    await as(u, "select accept_my_professional_invitation($1)", [mine[0].id]);
    const [row] = await superQuery<{ user_id: string }>("select user_id from professionals where id = $1", [id]);
    expect(row.user_id).toBe(u.id);
  });
});

describe("profissional em várias organizações", () => {
  let profA: string, profB: string;
  let multi: TestUser;

  beforeAll(async () => {
    multi = await createUser("b-multi");
    profA = await insertProf(medA, orgA, "Dra. Multi", {
      email: multi.email,
      council_type: "CRM",
      council_number: "4242",
      council_state: "RJ",
      default_role: "cirurgiao_principal",
    });
    await as(medA, "insert into professional_specialties (professional_id, specialty_id) values ($1, $2)", [profA, goSpecialty]);
    await as(multi, "select accept_professional_invitation($1)", [await inviteProf(medA, orgA, profA)]);
    // Em B, cadastrada com outro nome e sem registro: ao aceitar, herda o perfil profissional.
    profB = await insertProf(medB, orgB, "Multi (apelido)", { email: multi.email, default_role: "auxiliar" });
    await as(multi, "select accept_professional_invitation($1)", [await inviteProf(medB, orgB, profB)]);
  });

  it("ao aceitar na segunda organização, herda nome, registro e especialidades", async () => {
    const [b] = await superQuery<{ full_name: string; council_number: string; council_state: string; default_role: string }>(
      "select full_name, council_number, council_state, default_role from professionals where id = $1",
      [profB],
    );
    expect(b).toMatchObject({ full_name: "Dra. Multi", council_number: "4242", council_state: "RJ", default_role: "auxiliar" });
    const specs = await superQuery("select 1 from professional_specialties where professional_id = $1 and specialty_id = $2", [profB, goSpecialty]);
    expect(specs).toHaveLength(1);
  });

  it("a pessoa vê as duas organizações; cada organização continua vendo só o próprio cadastro", async () => {
    const links = await as<{ organization_name: string }>(multi, "select organization_name from my_professional_links()");
    expect(links.map((l) => l.organization_name).sort()).toEqual(["Clínica Alfa B (fictícia)", "Grupo Beta B (fictício)"]);
    expect((await as(medA, "select 1 from professionals where id = $1", [profB])).length).toBe(0);
    expect((await as(medB, "select 1 from professionals where id = $1", [profA])).length).toBe(0);
    expect((await as(medB, "select 1 from professional_specialties where professional_id = $1", [profA])).length).toBe(0);
  });

  it("o próprio profissional atualiza o perfil e a mudança vale nas duas organizações", async () => {
    const [{ n }] = await as<{ n: number }>(
      multi,
      "select update_my_professional_profile('Dra. Multi Silva', '+55 11 90000-0000', 'CRM', '4243', 'rj', $1::uuid[]) as n",
      [[goSpecialty, anestSpecialty]],
    );
    expect(n).toBe(2);
    const rows = await superQuery<{ full_name: string; council_number: string; council_state: string }>(
      "select full_name, council_number, council_state from professionals where user_id = $1",
      [multi.id],
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toMatchObject({ full_name: "Dra. Multi Silva", council_number: "4243", council_state: "RJ" });
    const specs = await superQuery<{ c: string }>(
      "select count(*)::text as c from professional_specialties ps join professionals p on p.id = ps.professional_id where p.user_id = $1",
      [multi.id],
    );
    expect(specs[0].c).toBe("4");
  });

  it("quem não tem vínculo não usa a atualização do perfil para mexer em cadastros alheios", async () => {
    await expectDenied(as(outsider, "select update_my_professional_profile('X', null, null, null, null, '{}')"));
  });

  it("especialidade inexistente é rejeitada", async () => {
    await expectDenied(
      as(multi, "select update_my_professional_profile('Dra. Multi Silva', null, null, null, null, $1::uuid[])", [
        ["00000000-0000-0000-0000-000000000000"],
      ]),
    );
  });

  it("uma conta não se liga a dois cadastros na mesma organização", async () => {
    const dup = await insertProf(medA, orgA, "Cadastro duplicado", { email: "dup.multi@exemplo.test" });
    await expectDenied(superQuery("update professionals set user_id = $2, linked_at = now() where id = $1", [dup, multi.id]));
  });

  it("desfazer o vínculo mantém o cadastro com a organização, sem conta", async () => {
    expect((await as<{ ok: boolean }>(outsider, "select unlink_my_professional($1) as ok", [profB]))[0].ok).toBe(false);
    expect((await as<{ ok: boolean }>(multi, "select unlink_my_professional($1) as ok", [profB]))[0].ok).toBe(true);
    const [b] = await superQuery<{ user_id: string | null; linked_at: string | null }>(
      "select user_id, linked_at from professionals where id = $1",
      [profB],
    );
    expect(b).toEqual({ user_id: null, linked_at: null });
    expect((await as(multi, "select * from my_professional_links()")).length).toBe(1);
    // Sem vínculo, B volta a poder editar os dados.
    expect((await as(medB, "update professionals set full_name = 'Multi (B)' where id = $1 returning id", [profB])).length).toBe(1);
  });
});

describe("membro se adiciona ao diretório", () => {
  it("membro ativo entra no diretório já vinculado; só uma vez", async () => {
    const [{ id }] = await as<{ id: string }>(profMemberA, "select add_me_to_directory($1, 'instrumentador') as id", [orgA]);
    const [row] = await superQuery<{ user_id: string; organization_id: string }>(
      "select user_id, organization_id from professionals where id = $1",
      [id],
    );
    expect(row).toEqual({ user_id: profMemberA.id, organization_id: orgA });
    await expectDenied(as(profMemberA, "select add_me_to_directory($1, 'instrumentador')", [orgA]));
  });

  it("quem não é membro não se adiciona", async () => {
    await expectDenied(as(outsider, "select add_me_to_directory($1, 'auxiliar')", [orgA]));
    await expectDenied(as(medB, "select add_me_to_directory($1, 'auxiliar')", [orgA]));
  });

  it("membro desativado perde a leitura do diretório", async () => {
    const u = await createUser("b-desativado");
    await addMember(adminA, orgA, u, ["medico"]);
    expect((await as(u, "select 1 from professionals where organization_id = $1", [orgA])).length).toBeGreaterThan(0);
    await asAal2(adminA, "update memberships set status = 'inativo' where organization_id = $1 and user_id = $2", [orgA, u.id]);
    expect((await as(u, "select 1 from professionals where organization_id = $1", [orgA])).length).toBe(0);
    await expectDenied(insertProf(u, orgA, "Depois de desativado"));
  });
});

describe("auditoria do diretório", () => {
  it("cadastro, convite e vínculo ficam registrados, sem o hash do token", async () => {
    const rows = await superQuery<{ resource_type: string; new_data: Record<string, unknown> | null }>(
      "select resource_type, new_data from audit_logs where organization_id = $1 and resource_type like 'professional%'",
      [orgA],
    );
    const types = new Set(rows.map((r) => r.resource_type));
    expect(types).toEqual(new Set(["professionals", "professional_specialties", "professional_invitations"]));
    for (const r of rows) expect(r.new_data ?? {}).not.toHaveProperty("token_hash");
  });

  it("admin com MFA lê o histórico do diretório; médico não", async () => {
    expect((await asAal2(adminA, "select 1 from audit_logs where resource_type = 'professionals'")).length).toBeGreaterThan(0);
    expect((await as(medA, "select 1 from audit_logs")).length).toBe(0);
    expect((await asAal2(adminB, "select 1 from audit_logs where organization_id = $1", [orgA])).length).toBe(0);
  });
});
