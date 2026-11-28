-- =============================================================================
-- Fatia C — Pacientes
-- payers, payer_plans, patients, patient_insurances, patient_erasure_requests
--
-- Decisões aplicadas (modelo de dados MVP 1 + matriz de permissões v0.5):
--   * Paciente é da organização e tem um médico responsável. Quem vê: o próprio
--     médico e a secretária com delegação ativa dele. Médicos do mesmo grupo não
--     veem os pacientes uns dos outros (S1). Admin não vê pacientes (S3).
--     A fatia D amplia o acesso para quem tem acesso a uma cirurgia do paciente.
--   * Escrever (cadastrar, editar, inativar, convênio) exige delegação com escopo
--     "operar"; delegação "ver" só lê.
--   * Dados mínimos (PRD módulo 02): nome, nascimento, CPF opcional (único na
--     organização, P4), contato, responsável, convênio e base legal. Nenhum dado
--     clínico. Observações administrativas limitadas a 500 caracteres.
--   * Contato, CPF, responsável e observações só saem pela função get_patient,
--     que registra a leitura em audit_logs (PRD 8.5). A tabela libera por SELECT
--     apenas o necessário para a lista.
--   * Busca por CPF responde "já cadastrado" sem mostrar dados quando o paciente
--     é de outro médico (S10), com limite por hora e registro em auditoria.
--   * Protótipo: o banco recusa paciente não marcado como fictício (is_synthetic).
--   * A auditoria de paciente guarda QUAIS campos mudaram, nunca os valores, para
--     não copiar dado pessoal para o log e para que a exclusão definitiva apague
--     de fato (LGPD art. 18).
--   * Exclusão definitiva só pelo admin com MFA (S9), a partir de um pedido
--     registrado pelo médico ou pela secretária. O admin decide sem ver o paciente.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
-- Bases legais da LGPD para dado de saúde (art. 11). Padrão: tutela da saúde.
create type public.legal_basis as enum ('tutela_saude', 'consentimento', 'obrigacao_legal', 'exercicio_direitos');
create type public.accommodation as enum ('enfermaria', 'apartamento', 'nao_informado');
create type public.erasure_status as enum ('pendente', 'executada', 'recusada');

-- -----------------------------------------------------------------------------
-- Funções de validação
-- -----------------------------------------------------------------------------
-- CPF com 11 dígitos e dígitos verificadores corretos (rejeita sequências iguais).
create function app_private.cpf_is_valid(p_cpf text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  d int[];
  s int;
  r int;
begin
  if p_cpf is null or p_cpf !~ '^[0-9]{11}$' or p_cpf ~ '^(.)\1{10}$' then
    return false;
  end if;
  select array_agg(substr(p_cpf, i, 1)::int order by i) into d from generate_series(1, 11) i;
  s := 0;
  for i in 1..9 loop s := s + d[i] * (11 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  if r <> d[10] then return false; end if;
  s := 0;
  for i in 1..10 loop s := s + d[i] * (12 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  return r = d[11];
end $$;
revoke all on function app_private.cpf_is_valid(text) from public;
grant execute on function app_private.cpf_is_valid(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Tabelas
-- -----------------------------------------------------------------------------

-- Operadoras e planos: catálogo global, só leitura. Carga inicial fictícia
-- (PRD §12); o cadastro de operadoras pela organização fica para a fatia F.
create table public.payers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique check (char_length(btrim(name)) between 2 and 120),
  ans_code      text check (ans_code is null or ans_code ~ '^[0-9]{6}$'),
  is_synthetic  boolean not null default true,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table public.payer_plans (
  id          uuid primary key default gen_random_uuid(),
  payer_id    uuid not null references public.payers (id),
  name        text not null check (char_length(btrim(name)) between 2 and 120),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (payer_id, name)
);

create table public.patients (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations (id) on delete cascade,
  responsible_doctor_id  uuid not null references public.profiles (id) on delete restrict,
  full_name              text not null check (char_length(btrim(full_name)) between 2 and 120),
  social_name            text check (social_name is null or char_length(btrim(social_name)) between 2 and 120),
  birth_date             date not null check (birth_date >= date '1900-01-01'),
  cpf                    text check (cpf is null or app_private.cpf_is_valid(cpf)),
  phone                  text check (phone is null or phone ~ '^\+?[0-9 ()-]{8,20}$'),
  email                  text check (email is null or (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  guardian_name          text check (guardian_name is null or char_length(btrim(guardian_name)) between 2 and 120),
  guardian_relationship  text check (guardian_relationship is null or char_length(btrim(guardian_relationship)) between 2 and 40),
  guardian_phone         text check (guardian_phone is null or guardian_phone ~ '^\+?[0-9 ()-]{8,20}$'),
  legal_basis            public.legal_basis not null default 'tutela_saude',
  consent_recorded_at    timestamptz,
  notes                  text check (notes is null or char_length(notes) <= 500),
  -- Trava do protótipo: só pacientes fictícios. Remover com migração própria
  -- apenas depois da revisão jurídica, de segurança e de privacidade (PRD §8).
  is_synthetic           boolean not null default true check (is_synthetic),
  active                 boolean not null default true,
  inactivated_at         timestamptz,
  inactive_reason        text check (inactive_reason is null or char_length(btrim(inactive_reason)) between 3 and 300),
  created_by             uuid references auth.users (id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  -- Dados do responsável só fazem sentido com o nome dele.
  check (guardian_name is not null or (guardian_relationship is null and guardian_phone is null)),
  check (legal_basis <> 'consentimento' or consent_recorded_at is not null)
);
create index patients_org_doctor_idx on public.patients (organization_id, responsible_doctor_id, active, full_name);
create index patients_doctor_idx on public.patients (responsible_doctor_id);
create index patients_created_by_idx on public.patients (created_by);
create unique index patients_cpf_org on public.patients (organization_id, cpf) where cpf is not null;

create table public.patient_insurances (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  patient_id       uuid not null references public.patients (id) on delete cascade,
  payer_plan_id    uuid not null references public.payer_plans (id),
  card_number      text not null check (card_number ~ '^[0-9A-Za-z. -]{4,30}$'),
  valid_until      date,
  accommodation    public.accommodation not null default 'nao_informado',
  active           boolean not null default true,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index patient_insurances_patient_idx on public.patient_insurances (patient_id);
create index patient_insurances_org_idx on public.patient_insurances (organization_id);
create index patient_insurances_plan_idx on public.patient_insurances (payer_plan_id);
-- Um plano ativo por paciente (o mesmo plano não aparece duas vezes ativo).
create unique index patient_insurances_one_active_plan
  on public.patient_insurances (patient_id, payer_plan_id) where active;

-- Pedido de exclusão definitiva (LGPD). Não guarda dado do paciente: só o id,
-- que vira nulo quando a exclusão é executada.
create table public.patient_erasure_requests (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  patient_id       uuid references public.patients (id) on delete set null,
  reason           text not null check (char_length(btrim(reason)) between 10 and 500),
  status           public.erasure_status not null default 'pendente',
  requested_by     uuid references auth.users (id) on delete set null,
  requested_at     timestamptz not null default now(),
  decided_by       uuid references auth.users (id) on delete set null,
  decided_at       timestamptz,
  decision_note    text check (decision_note is null or char_length(btrim(decision_note)) between 3 and 500)
);
create index patient_erasure_requests_org_idx on public.patient_erasure_requests (organization_id, status);
create index patient_erasure_requests_patient_idx on public.patient_erasure_requests (patient_id);
create unique index patient_erasure_requests_one_open
  on public.patient_erasure_requests (patient_id) where status = 'pendente';

-- -----------------------------------------------------------------------------
-- Funções de permissão
-- -----------------------------------------------------------------------------

-- Age em nome do médico p_doctor nesta organização: é o próprio médico, ou
-- secretária com delegação vigente dele (para escrever, com escopo "operar").
-- A fatia D reaproveita esta função para cirurgias.
create function app_private.can_act_for_doctor(p_org uuid, p_doctor uuid, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select (p_doctor = (select auth.uid()) and app_private.has_role(p_org, 'medico'))
      or (
        app_private.has_role(p_org, 'secretaria')
        and exists (
          select 1
          from public.delegations d
          join public.memberships md on md.organization_id = d.organization_id and md.user_id = d.doctor_user_id
          join public.profiles pd on pd.id = d.doctor_user_id
          where d.organization_id = p_org
            and d.secretary_user_id = (select auth.uid())
            and d.doctor_user_id = p_doctor
            and d.revoked_at is null
            and d.starts_at <= now()
            and (d.ends_at is null or d.ends_at > now())
            and md.status = 'ativo'
            and 'medico' = any (md.roles)
            and pd.status = 'ativo'
            and (not p_write or d.scope = 'operar')
        )
      )
$$;

-- Pode cadastrar paciente nesta organização (para algum médico).
create function app_private.can_register_patients(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.has_role(p_org, 'medico')
      or (
        app_private.has_role(p_org, 'secretaria')
        and exists (
          select 1 from public.delegations d
          where d.organization_id = p_org and d.secretary_user_id = (select auth.uid())
            and d.scope = 'operar'
            and app_private.can_act_for_doctor(p_org, d.doctor_user_id, true)
        )
      )
$$;

create function app_private.can_access_patient(p_patient uuid, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.patients p
    where p.id = p_patient
      and app_private.can_act_for_doctor(p.organization_id, p.responsible_doctor_id, p_write)
  )
$$;

revoke all on function app_private.can_act_for_doctor(uuid, uuid, boolean),
                       app_private.can_register_patients(uuid),
                       app_private.can_access_patient(uuid, boolean)
  from public;
grant execute on function app_private.can_act_for_doctor(uuid, uuid, boolean),
                          app_private.can_register_patients(uuid),
                          app_private.can_access_patient(uuid, boolean)
  to authenticated;

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------
create trigger patients_updated_at before update on public.patients
  for each row execute function app_private.set_updated_at();
create trigger patient_insurances_updated_at before update on public.patient_insurances
  for each row execute function app_private.set_updated_at();

create function app_private.guard_patient() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.full_name := btrim(new.full_name);
  new.social_name := nullif(btrim(coalesce(new.social_name, '')), '');
  new.cpf := nullif(regexp_replace(coalesce(new.cpf, ''), '[^0-9]', '', 'g'), '');
  new.email := nullif(lower(btrim(coalesce(new.email, ''))), '');
  new.guardian_name := nullif(btrim(coalesce(new.guardian_name, '')), '');
  new.guardian_relationship := nullif(btrim(coalesce(new.guardian_relationship, '')), '');
  new.inactive_reason := nullif(btrim(coalesce(new.inactive_reason, '')), '');

  if new.birth_date > current_date then
    raise exception 'A data de nascimento não pode estar no futuro' using errcode = 'P0001';
  end if;
  if new.legal_basis = 'consentimento' and new.consent_recorded_at is null then
    new.consent_recorded_at := now();
  elsif new.legal_basis <> 'consentimento' then
    new.consent_recorded_at := null;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.is_synthetic := true;
    new.active := true;
    new.inactivated_at := null;
    new.inactive_reason := null;
    if not exists (
      select 1 from public.memberships
      where organization_id = new.organization_id and user_id = new.responsible_doctor_id
        and status = 'ativo' and 'medico' = any (roles)
    ) then
      raise exception 'O médico responsável precisa ser médico ativo nesta organização' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- UPDATE
  if new.organization_id <> old.organization_id or new.created_by is distinct from old.created_by
     or new.responsible_doctor_id <> old.responsible_doctor_id then
    raise exception 'Não é permitido mover o paciente para outra organização ou médico' using errcode = 'P0001';
  end if;
  if old.active and not new.active then
    if new.inactive_reason is null then
      raise exception 'Informe o motivo da inativação' using errcode = 'P0001';
    end if;
    new.inactivated_at := now();
  elsif new.active then
    new.inactivated_at := null;
    new.inactive_reason := null;
  end if;
  return new;
end $$;

create trigger patients_guard before insert or update on public.patients
  for each row execute function app_private.guard_patient();

-- Convênio: organização sempre a do paciente; paciente nunca muda.
create function app_private.guard_patient_insurance() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
begin
  new.card_number := btrim(new.card_number);
  if tg_op = 'UPDATE' then
    if new.patient_id <> old.patient_id or new.organization_id <> old.organization_id
       or new.payer_plan_id <> old.payer_plan_id or new.created_by is distinct from old.created_by then
      raise exception 'Para trocar de plano, inative este convênio e cadastre outro' using errcode = 'P0001';
    end if;
    return new;
  end if;
  select organization_id into v_org from public.patients where id = new.patient_id;
  if v_org is null then
    raise exception 'Paciente não encontrado' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.payer_plans pp join public.payers py on py.id = pp.payer_id
                 where pp.id = new.payer_plan_id and pp.active and py.active) then
    raise exception 'Plano inválido' using errcode = 'P0001';
  end if;
  new.organization_id := v_org;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.active := true;
  return new;
end $$;

create trigger patient_insurances_guard before insert or update on public.patient_insurances
  for each row execute function app_private.guard_patient_insurance();

-- Auditoria de dados de paciente: só QUAIS campos mudaram, sem valores.
create function app_private.audit_sensitive_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_fields text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into v_fields
    from jsonb_object_keys(v_new) k
    where k <> 'updated_at' and v_new -> k is distinct from v_old -> k;
    if v_fields is null then
      return null;
    end if;
  elsif tg_op = 'INSERT' then
    select array_agg(k order by k) into v_fields
    from jsonb_each(v_new) e(k, v)
    where v <> 'null'::jsonb and k not in ('id', 'organization_id', 'created_at', 'updated_at', 'created_by');
  end if;
  insert into public.audit_logs (organization_id, actor_id, action, resource_type, resource_id, old_data, new_data, ip)
  values ((v_row ->> 'organization_id')::uuid, auth.uid(), lower(tg_op), tg_table_name, (v_row ->> 'id')::uuid,
          null,
          case when v_fields is not null then jsonb_build_object('fields', to_jsonb(v_fields)) end,
          app_private.request_ip());
  return null;
end $$;

create trigger patients_audit after insert or update or delete on public.patients
  for each row execute function app_private.audit_sensitive_row();
create trigger patient_insurances_audit after insert or update or delete on public.patient_insurances
  for each row execute function app_private.audit_sensitive_row();
-- Pedido de exclusão: o motivo é escrito sem dado do paciente; a auditoria
-- comum (com valores) basta.
create trigger patient_erasure_requests_audit after insert or update or delete on public.patient_erasure_requests
  for each row execute function app_private.audit_row();

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.payers                   enable row level security;
alter table public.payer_plans              enable row level security;
alter table public.patients                 enable row level security;
alter table public.patient_insurances       enable row level security;
alter table public.patient_erasure_requests enable row level security;

revoke all on public.payers, public.payer_plans, public.patients, public.patient_insurances,
              public.patient_erasure_requests
  from anon, authenticated;

grant select on public.payers, public.payer_plans to authenticated;

-- Pela tabela sai só o que a lista precisa. CPF, contato, responsável e
-- observações saem por get_patient, que registra a leitura.
grant select (id, organization_id, responsible_doctor_id, full_name, social_name, birth_date,
              legal_basis, is_synthetic, active, inactivated_at, created_at, updated_at)
  on public.patients to authenticated;
grant insert (organization_id, responsible_doctor_id, full_name, social_name, birth_date, cpf, phone, email,
              guardian_name, guardian_relationship, guardian_phone, legal_basis, notes)
  on public.patients to authenticated;
grant update (full_name, social_name, birth_date, cpf, phone, email, guardian_name, guardian_relationship,
              guardian_phone, legal_basis, notes, active, inactive_reason)
  on public.patients to authenticated;

grant select on public.patient_insurances to authenticated;
grant insert (patient_id, payer_plan_id, card_number, valid_until, accommodation) on public.patient_insurances to authenticated;
grant update (card_number, valid_until, accommodation, active) on public.patient_insurances to authenticated;

grant select on public.patient_erasure_requests to authenticated;

create policy payers_select on public.payers for select to authenticated using (true);
create policy payer_plans_select on public.payer_plans for select to authenticated using (true);

-- patients: médico responsável e secretária delegada; ninguém apaga pela API.
create policy patients_select on public.patients
  for select to authenticated
  using (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, false));
create policy patients_insert on public.patients
  for insert to authenticated
  with check (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, true));
create policy patients_update on public.patients
  for update to authenticated
  using (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, true))
  with check (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, true));

create policy patient_insurances_select on public.patient_insurances
  for select to authenticated using (app_private.can_access_patient(patient_id, false));
create policy patient_insurances_insert on public.patient_insurances
  for insert to authenticated with check (app_private.can_access_patient(patient_id, true));
create policy patient_insurances_update on public.patient_insurances
  for update to authenticated
  using (app_private.can_access_patient(patient_id, true))
  with check (app_private.can_access_patient(patient_id, true));

-- Pedidos de exclusão: o admin com MFA da organização vê todos (sem dado do
-- paciente); quem pediu vê os seus; quem acessa o paciente vê os dele.
create policy patient_erasure_requests_select on public.patient_erasure_requests
  for select to authenticated
  using (
    app_private.is_org_admin(organization_id)
    or (requested_by = (select auth.uid()) and app_private.is_member(organization_id))
    or (patient_id is not null and app_private.can_access_patient(patient_id, false))
  );

-- Histórico do admin: inclui os pedidos de exclusão, nunca o paciente.
drop policy audit_logs_select_admin on public.audit_logs;
create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated
  using (
    organization_id is not null
    and app_private.is_org_admin(organization_id)
    and resource_type in ('organizations', 'memberships', 'org_invitations', 'delegations',
                          'professionals', 'professional_specialties', 'professional_invitations',
                          'patient_erasure_requests')
  );

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC)
-- -----------------------------------------------------------------------------

-- Ficha completa do paciente. Cada leitura fica em audit_logs (PRD 8.5).
create function public.get_patient(p_patient uuid)
returns setof public.patients
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.patients;
begin
  select * into v_row from public.patients where id = p_patient;
  if not found or not app_private.can_act_for_doctor(v_row.organization_id, v_row.responsible_doctor_id, false) then
    return;
  end if;
  insert into public.audit_logs (organization_id, actor_id, action, resource_type, resource_id, ip)
  values (v_row.organization_id, auth.uid(), 'view', 'patients', v_row.id, app_private.request_ip());
  return next v_row;
end $$;

-- Busca exata por CPF (S10). Responde:
--   'invalido'      CPF com dígitos errados
--   'livre'         não há paciente com este CPF na organização
--   'acessivel'     existe e você tem acesso (devolve o id)
--   'ja_cadastrado' existe, mas é de outro médico (não devolve nada)
create function public.check_patient_cpf(p_org uuid, p_cpf text)
returns table (status text, patient_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_cpf text := regexp_replace(coalesce(p_cpf, ''), '[^0-9]', '', 'g');
  v_row public.patients;
begin
  if auth.uid() is null or not app_private.can_register_patients(p_org) then
    raise exception 'Você não tem permissão para esta ação' using errcode = '42501';
  end if;
  if (select count(*) from public.audit_logs
        where actor_id = auth.uid() and action = 'cpf_check' and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Limite de buscas por CPF atingido. Tente de novo em uma hora' using errcode = '54000';
  end if;
  if not app_private.cpf_is_valid(v_cpf) then
    return query select 'invalido'::text, null::uuid;
    return;
  end if;

  select * into v_row from public.patients where organization_id = p_org and cpf = v_cpf;
  insert into public.audit_logs (organization_id, actor_id, action, resource_type, resource_id, ip)
  values (p_org, auth.uid(), 'cpf_check', 'patients', v_row.id, app_private.request_ip());

  if v_row.id is null then
    return query select 'livre'::text, null::uuid;
  elsif app_private.can_act_for_doctor(p_org, v_row.responsible_doctor_id, false) then
    return query select 'acessivel'::text, v_row.id;
  else
    return query select 'ja_cadastrado'::text, null::uuid;
  end if;
end $$;

-- Médicos em nome de quem a pessoa pode cadastrar pacientes nesta organização.
create function public.patient_doctor_options(p_org uuid)
returns table (doctor_id uuid, full_name text, can_write boolean)
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(p.full_name, p.email), app_private.can_act_for_doctor(p_org, m.user_id, true)
  from public.memberships m
  join public.profiles p on p.id = m.user_id
  where m.organization_id = p_org and m.status = 'ativo' and 'medico' = any (m.roles)
    and app_private.can_act_for_doctor(p_org, m.user_id, false)
  order by (m.user_id = auth.uid()) desc, 2
$$;

-- Médico ou secretária pede a exclusão definitiva; o admin decide (S9).
create function public.request_patient_erasure(p_patient uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_id uuid;
begin
  if not app_private.can_access_patient(p_patient, true) then
    raise exception 'Paciente não encontrado' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.patient_erasure_requests where patient_id = p_patient and status = 'pendente') then
    raise exception 'Já existe um pedido de exclusão pendente para este paciente' using errcode = 'P0001';
  end if;
  select organization_id into v_org from public.patients where id = p_patient;
  insert into public.patient_erasure_requests (organization_id, patient_id, reason, requested_by)
  values (v_org, p_patient, btrim(coalesce(p_reason, '')), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- Admin com MFA executa (apaga o paciente e os convênios) ou recusa o pedido.
create function public.decide_patient_erasure(p_request uuid, p_execute boolean, p_note text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.patient_erasure_requests;
begin
  select * into v_req from public.patient_erasure_requests where id = p_request for update;
  if not found or not app_private.is_org_admin(v_req.organization_id) then
    raise exception 'Pedido não encontrado' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pendente' then
    raise exception 'Este pedido já foi decidido' using errcode = 'P0001';
  end if;
  if not coalesce(p_execute, false) and nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'Explique por que o pedido foi recusado' using errcode = 'P0001';
  end if;

  update public.patient_erasure_requests
     set status = case when p_execute then 'executada'::public.erasure_status else 'recusada'::public.erasure_status end,
         decided_by = auth.uid(),
         decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = v_req.id;

  if p_execute and v_req.patient_id is not null then
    delete from public.patients where id = v_req.patient_id;
  end if;
  return true;
end $$;

revoke all on function public.get_patient(uuid) from public, anon;
revoke all on function public.check_patient_cpf(uuid, text) from public, anon;
revoke all on function public.patient_doctor_options(uuid) from public, anon;
revoke all on function public.request_patient_erasure(uuid, text) from public, anon;
revoke all on function public.decide_patient_erasure(uuid, boolean, text) from public, anon;
grant execute on function public.get_patient(uuid) to authenticated;
grant execute on function public.check_patient_cpf(uuid, text) to authenticated;
grant execute on function public.patient_doctor_options(uuid) to authenticated;
grant execute on function public.request_patient_erasure(uuid, text) to authenticated;
grant execute on function public.decide_patient_erasure(uuid, boolean, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Carga inicial: operadoras e planos FICTÍCIOS (PRD §12). Nomes inventados,
-- sem código ANS, para não parecer convênio real.
-- -----------------------------------------------------------------------------
insert into public.payers (name) values
  ('Aurora Saúde (fictícia)'),
  ('Bem Viver Assistência (fictícia)'),
  ('Cuidar Mais Seguros (fictícia)'),
  ('Rede Horizonte Saúde (fictícia)')
on conflict (name) do nothing;

insert into public.payer_plans (payer_id, name)
select py.id, plan.name
from public.payers py
cross join (values ('Essencial'), ('Executivo'), ('Premium')) as plan(name)
where py.name like '%(fictícia)'
on conflict (payer_id, name) do nothing;
