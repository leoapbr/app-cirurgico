-- =============================================================================
-- Fatia D — Cirurgias
-- hospitals, procedure_catalogs, procedures, surgeries, surgery_procedures,
-- surgery_events (histórico) e surgery_code_counters
--
-- Decisões aplicadas (modelo de dados MVP 1 + matriz de permissões v0.5):
--   * A cirurgia pertence a uma organização e tem um médico responsável. Quem vê
--     e opera: o próprio médico e a secretária com delegação vigente dele
--     ("ver" só lê; "operar" escreve). Médicos do mesmo grupo não veem as
--     cirurgias uns dos outros (S1). Admin não vê cirurgias (S3, LGPD).
--     A fatia E acrescenta a visão reduzida de quem participa da equipe.
--   * Ciclo de vida gravado: rascunho → agendada → realizada; rascunho ou
--     agendada → cancelada. Agendar exige paciente ativo, hospital, data/hora e
--     ao menos um procedimento. Cancelar exige motivo e nota justificativa;
--     previsão de nova data é opcional. Realizada e cancelada não mudam mais.
--     Reagendar não é estado: muda data/hora e fica no histórico.
--   * Só cirurgias eletivas (GO1). Conflito de agenda e duplicidade só alertam
--     (P5); a checagem completa entre organizações fica na fatia E.
--   * Histórico (PRD módulo 03): cada mudança grava em surgery_events quem, quando,
--     valor anterior e novo valor, por trigger. Não dá para editar nem apagar.
--   * Hospitais e procedimentos: catálogo global (fictício/amostra) só leitura +
--     itens próprios da organização, cadastrados por quem cadastra profissionais
--     (médico, secretária delegada, admin com MFA).
--   * A cirurgia guarda cópia do código e da descrição do procedimento no momento
--     do uso, para que mudança no catálogo não reescreva o que foi pedido.
--   * Amostra de procedimentos de Ginecologia SEM código TUSS: os códigos oficiais
--     entram com a importação da tabela da ANS (fatia F) e a validação da médica.
--   * Quem tem acesso a uma cirurgia passa a ver (só ler) a paciente dela.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
create type public.surgery_status as enum ('rascunho', 'agendada', 'realizada', 'cancelada');
create type public.surgery_cancel_reason as enum (
  'pedido_paciente', 'autorizacao', 'condicao_clinica', 'agenda_hospital', 'agenda_equipe', 'outro'
);
create type public.laterality as enum ('nao_se_aplica', 'direita', 'esquerda', 'bilateral');
create type public.procedure_source as enum ('tuss_ans', 'propria', 'amostra');

-- -----------------------------------------------------------------------------
-- Tabelas
-- -----------------------------------------------------------------------------

-- organization_id nulo = catálogo global, só leitura.
create table public.hospitals (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid references public.organizations (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 2 and 120),
  unit             text check (unit is null or char_length(btrim(unit)) between 2 and 80),
  cnes             text check (cnes is null or cnes ~ '^[0-9]{7}$'),
  address          text check (address is null or char_length(btrim(address)) between 3 and 200),
  city             text check (city is null or char_length(btrim(city)) between 2 and 80),
  state            char(2) check (state is null or state ~ '^[A-Z]{2}$'),
  phone            text check (phone is null or phone ~ '^\+?[0-9 ()-]{8,20}$'),
  is_synthetic     boolean not null default false,
  active           boolean not null default true,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index hospitals_org_idx on public.hospitals (organization_id, active, name);
create index hospitals_created_by_idx on public.hospitals (created_by);
create unique index hospitals_unique_name
  on public.hospitals (coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name), lower(coalesce(unit, '')));

create table public.procedure_catalogs (
  id               uuid primary key default gen_random_uuid(),
  source           public.procedure_source not null,
  organization_id  uuid references public.organizations (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 2 and 120),
  version          text not null check (char_length(btrim(version)) between 1 and 40),
  published_on     date,
  imported_at      timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  -- Catálogo próprio é sempre de uma organização; TUSS e amostra são globais.
  check ((source = 'propria') = (organization_id is not null))
);
create unique index procedure_catalogs_unique
  on public.procedure_catalogs (source, coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), version);
create index procedure_catalogs_org_idx on public.procedure_catalogs (organization_id);

create table public.procedures (
  id               uuid primary key default gen_random_uuid(),
  catalog_id       uuid not null references public.procedure_catalogs (id) on delete cascade,
  organization_id  uuid references public.organizations (id) on delete cascade,
  code             text check (code is null or code ~ '^[0-9A-Za-z.-]{2,20}$'),
  description      text not null check (char_length(btrim(description)) between 3 and 300),
  specialty_id     uuid references public.specialties (id),
  valid_from       date,
  valid_to         date,
  active           boolean not null default true,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (valid_to is null or valid_from is null or valid_to >= valid_from)
);
create index procedures_catalog_idx on public.procedures (catalog_id);
create index procedures_org_idx on public.procedures (organization_id, active);
create index procedures_specialty_idx on public.procedures (specialty_id);
create index procedures_created_by_idx on public.procedures (created_by);
create unique index procedures_catalog_code on public.procedures (catalog_id, code) where code is not null;
create unique index procedures_catalog_description on public.procedures (catalog_id, lower(description));

-- Numeração legível por organização e ano (CIR-2026-0001). Só o banco mexe.
create table public.surgery_code_counters (
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  year             int not null,
  last_number      int not null default 0,
  primary key (organization_id, year)
);

create table public.surgeries (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete cascade,
  code                  text not null,
  -- A exclusão definitiva da paciente (LGPD) apaga também as cirurgias dela.
  patient_id            uuid not null references public.patients (id) on delete cascade,
  responsible_doctor_id uuid not null references public.profiles (id) on delete restrict,
  hospital_id           uuid references public.hospitals (id),
  patient_insurance_id  uuid references public.patient_insurances (id) on delete set null,
  specialty_id          uuid references public.specialties (id),
  scheduled_start       timestamptz,
  duration_minutes      int not null default 120 check (duration_minutes between 15 and 1440),
  admin_notes           text check (admin_notes is null or char_length(admin_notes) <= 1000),
  status                public.surgery_status not null default 'rascunho',
  scheduled_at          timestamptz,
  performed_at          timestamptz,
  performed_note        text check (performed_note is null or char_length(btrim(performed_note)) between 3 and 500),
  cancel_reason         public.surgery_cancel_reason,
  cancel_note           text check (cancel_note is null or char_length(btrim(cancel_note)) between 10 and 500),
  expected_new_date     date,
  cancelled_at          timestamptz,
  cancelled_by          uuid references auth.users (id) on delete set null,
  version               int not null default 1,
  created_by            uuid references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organization_id, code),
  check (status <> 'agendada' or (hospital_id is not null and scheduled_start is not null)),
  check (status <> 'realizada' or (hospital_id is not null and scheduled_start is not null and performed_at is not null)),
  check (status <> 'cancelada' or (cancelled_at is not null and cancel_reason is not null and cancel_note is not null))
);
create index surgeries_org_doctor_start_idx on public.surgeries (organization_id, responsible_doctor_id, scheduled_start);
create index surgeries_doctor_idx on public.surgeries (responsible_doctor_id);
create index surgeries_patient_idx on public.surgeries (patient_id);
create index surgeries_hospital_idx on public.surgeries (hospital_id);
create index surgeries_insurance_idx on public.surgeries (patient_insurance_id);
create index surgeries_specialty_idx on public.surgeries (specialty_id);
create index surgeries_created_by_idx on public.surgeries (created_by);
create index surgeries_cancelled_by_idx on public.surgeries (cancelled_by);

create table public.surgery_procedures (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  surgery_id       uuid not null references public.surgeries (id) on delete cascade,
  procedure_id     uuid references public.procedures (id) on delete set null,
  -- Cópia do catálogo no momento do uso.
  code             text,
  description      text not null,
  catalog_label    text not null,
  quantity         int not null default 1 check (quantity between 1 and 99),
  is_primary       boolean not null default false,
  laterality       public.laterality not null default 'nao_se_aplica',
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index surgery_procedures_surgery_idx on public.surgery_procedures (surgery_id);
create index surgery_procedures_org_idx on public.surgery_procedures (organization_id);
create index surgery_procedures_procedure_idx on public.surgery_procedures (procedure_id);
create index surgery_procedures_created_by_idx on public.surgery_procedures (created_by);
create unique index surgery_procedures_one_primary on public.surgery_procedures (surgery_id) where is_primary;
create unique index surgery_procedures_unique_item
  on public.surgery_procedures (surgery_id, procedure_id, laterality) where procedure_id is not null;

-- Histórico de eventos da cirurgia: só inserção, pelo banco.
create table public.surgery_events (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  surgery_id       uuid not null references public.surgeries (id) on delete cascade,
  actor_id         uuid,
  kind             text not null,
  changes          jsonb not null default '[]'::jsonb,
  note             text,
  created_at       timestamptz not null default now()
);
create index surgery_events_surgery_idx on public.surgery_events (surgery_id, created_at desc);
create index surgery_events_org_idx on public.surgery_events (organization_id);

-- -----------------------------------------------------------------------------
-- Funções de permissão
-- -----------------------------------------------------------------------------

-- Quem cadastra hospitais e procedimentos próprios: a mesma regra de quem
-- cadastra profissionais (médico, secretária delegada, admin com MFA).
create function app_private.can_manage_catalogs(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.can_manage_professionals(p_org)
$$;

-- Acesso à cirurgia: médico responsável ou secretária delegada dele
-- (para escrever, delegação "operar"). A fatia E soma a equipe.
create function app_private.can_access_surgery(p_surgery uuid, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.surgeries s
    where s.id = p_surgery
      and app_private.can_act_for_doctor(s.organization_id, s.responsible_doctor_id, p_write)
  )
$$;

-- A paciente tem alguma cirurgia que a pessoa pode ver.
create function app_private.can_view_patient_via_surgery(p_patient uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.surgeries s
    where s.patient_id = p_patient
      and app_private.can_act_for_doctor(s.organization_id, s.responsible_doctor_id, false)
  )
$$;

-- Ampliação prometida na fatia C: ler a paciente também por uma cirurgia dela.
-- Escrever continua só com o médico responsável e a secretária "operar" dele.
create or replace function app_private.can_access_patient(p_patient uuid, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.patients p
    where p.id = p_patient
      and (
        app_private.can_act_for_doctor(p.organization_id, p.responsible_doctor_id, p_write)
        or (not p_write and app_private.can_view_patient_via_surgery(p.id))
      )
  )
$$;

revoke all on function app_private.can_manage_catalogs(uuid),
                       app_private.can_access_surgery(uuid, boolean),
                       app_private.can_view_patient_via_surgery(uuid)
  from public;
grant execute on function app_private.can_manage_catalogs(uuid),
                          app_private.can_access_surgery(uuid, boolean),
                          app_private.can_view_patient_via_surgery(uuid)
  to authenticated;

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------
create trigger hospitals_updated_at before update on public.hospitals
  for each row execute function app_private.set_updated_at();
create trigger procedures_updated_at before update on public.procedures
  for each row execute function app_private.set_updated_at();
create trigger surgeries_updated_at before update on public.surgeries
  for each row execute function app_private.set_updated_at();
create trigger surgery_procedures_updated_at before update on public.surgery_procedures
  for each row execute function app_private.set_updated_at();

-- Hospital: organização e autoria fixas; texto normalizado.
create function app_private.guard_hospital() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name := btrim(new.name);
  new.unit := nullif(btrim(coalesce(new.unit, '')), '');
  new.address := nullif(btrim(coalesce(new.address, '')), '');
  new.city := nullif(btrim(coalesce(new.city, '')), '');
  new.state := nullif(upper(btrim(coalesce(new.state, ''))), '');
  new.cnes := nullif(regexp_replace(coalesce(new.cnes, ''), '[^0-9]', '', 'g'), '');
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    if auth.uid() is not null then
      new.is_synthetic := false;
      new.active := true;
    end if;
    return new;
  end if;
  if new.organization_id is distinct from old.organization_id or new.created_by is distinct from old.created_by
     or new.is_synthetic <> old.is_synthetic then
    raise exception 'Não é permitido mover o hospital para outra organização' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger hospitals_guard before insert or update on public.hospitals
  for each row execute function app_private.guard_hospital();

-- Procedimento próprio: vai sempre para o catálogo "próprio" da organização.
create function app_private.guard_procedure() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_catalog uuid;
begin
  new.description := btrim(new.description);
  new.code := nullif(upper(btrim(coalesce(new.code, ''))), '');
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id or new.catalog_id <> old.catalog_id
       or new.created_by is distinct from old.created_by then
      raise exception 'Não é permitido mover o procedimento para outro catálogo' using errcode = 'P0001';
    end if;
    return new;
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  if new.organization_id is not null then
    select id into v_catalog from public.procedure_catalogs
     where source = 'propria' and organization_id = new.organization_id;
    if v_catalog is null then
      insert into public.procedure_catalogs (source, organization_id, name, version)
      values ('propria', new.organization_id, 'Procedimentos próprios', 'propria')
      on conflict do nothing;
      select id into v_catalog from public.procedure_catalogs
       where source = 'propria' and organization_id = new.organization_id;
    end if;
    new.catalog_id := v_catalog;
    new.active := true;
  elsif auth.uid() is not null then
    raise exception 'Procedimentos do catálogo global só entram pela importação' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger procedures_guard before insert or update on public.procedures
  for each row execute function app_private.guard_procedure();

-- Cirurgia: numeração, vínculos válidos e regras do ciclo de vida.
create function app_private.guard_surgery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_patient public.patients;
  v_year int;
  v_number int;
begin
  new.admin_notes := nullif(btrim(coalesce(new.admin_notes, '')), '');
  new.performed_note := nullif(btrim(coalesce(new.performed_note, '')), '');
  new.cancel_note := nullif(btrim(coalesce(new.cancel_note, '')), '');

  if tg_op = 'INSERT' then
    select * into v_patient from public.patients where id = new.patient_id;
    if v_patient.id is null or v_patient.organization_id <> new.organization_id
       or not app_private.can_access_patient(new.patient_id, false) then
      raise exception 'Paciente não encontrado' using errcode = 'P0002';
    end if;
    if not v_patient.active then
      raise exception 'Paciente inativo. Reative o cadastro antes de criar a cirurgia' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.memberships
      where organization_id = new.organization_id and user_id = new.responsible_doctor_id
        and status = 'ativo' and 'medico' = any (roles)
    ) then
      raise exception 'O médico responsável precisa ser médico ativo nesta organização' using errcode = 'P0001';
    end if;

    v_year := extract(year from (now() at time zone 'America/Sao_Paulo'))::int;
    insert into public.surgery_code_counters as c (organization_id, year, last_number)
    values (new.organization_id, v_year, 1)
    on conflict (organization_id, year) do update set last_number = c.last_number + 1
    returning last_number into v_number;
    new.code := format('CIR-%s-%s', v_year, lpad(v_number::text, 4, '0'));

    new.status := 'rascunho';
    new.version := 1;
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.scheduled_at := null;
    new.performed_at := null;
    new.performed_note := null;
    new.cancel_reason := null;
    new.cancel_note := null;
    new.expected_new_date := null;
    new.cancelled_at := null;
    new.cancelled_by := null;
  else
    -- Convênio apagado em cascata (exclusão definitiva da paciente): só limpa a referência.
    if old.patient_insurance_id is not null and new.patient_insurance_id is null
       and (to_jsonb(new) - 'patient_insurance_id' - 'updated_at') = (to_jsonb(old) - 'patient_insurance_id' - 'updated_at')
       and not exists (select 1 from public.patient_insurances where id = old.patient_insurance_id) then
      return new;
    end if;
    if new.organization_id <> old.organization_id or new.code <> old.code or new.patient_id <> old.patient_id
       or new.responsible_doctor_id <> old.responsible_doctor_id or new.created_by is distinct from old.created_by then
      raise exception 'Não é permitido trocar a organização, o código, a paciente ou o médico responsável' using errcode = 'P0001';
    end if;
    if old.status in ('realizada', 'cancelada') then
      raise exception 'Cirurgia % não pode mais ser alterada', case old.status when 'realizada' then 'realizada' else 'cancelada' end
        using errcode = 'P0001';
    end if;
    if new.status <> old.status and not (
         (old.status = 'rascunho' and new.status in ('agendada', 'cancelada'))
      or (old.status = 'agendada' and new.status in ('realizada', 'cancelada'))
    ) then
      raise exception 'Mudança de situação inválida' using errcode = 'P0001';
    end if;
    -- Campos de cada transição só entram junto com ela.
    if new.status <> 'cancelada' then
      new.cancel_reason := null; new.cancel_note := null; new.expected_new_date := null;
      new.cancelled_at := null; new.cancelled_by := null;
    end if;
    if new.status <> 'realizada' then
      new.performed_at := null; new.performed_note := null;
    end if;
    new.scheduled_at := old.scheduled_at;
    new.version := old.version + 1;
  end if;

  -- Hospital visível para a organização e ativo (quando muda).
  if new.hospital_id is not null and (tg_op = 'INSERT' or new.hospital_id is distinct from old.hospital_id) then
    if not exists (select 1 from public.hospitals h where h.id = new.hospital_id and h.active
                   and (h.organization_id is null or h.organization_id = new.organization_id)) then
      raise exception 'Hospital inválido' using errcode = 'P0001';
    end if;
  end if;
  -- Convênio precisa ser da própria paciente e estar ativo (quando muda).
  if new.patient_insurance_id is not null
     and (tg_op = 'INSERT' or new.patient_insurance_id is distinct from old.patient_insurance_id) then
    if not exists (select 1 from public.patient_insurances i where i.id = new.patient_insurance_id
                   and i.patient_id = new.patient_id and i.active) then
      raise exception 'Convênio inválido para esta paciente' using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status <> old.status then
    if new.status = 'agendada' then
      if new.hospital_id is null or new.scheduled_start is null then
        raise exception 'Para agendar, informe hospital, data e horário' using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.surgery_procedures where surgery_id = new.id) then
        raise exception 'Para agendar, inclua ao menos um procedimento' using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.patients where id = new.patient_id and active) then
        raise exception 'Paciente inativo. Reative o cadastro antes de agendar' using errcode = 'P0001';
      end if;
      if new.scheduled_start < now() then
        raise exception 'A data da cirurgia já passou. Escolha uma data futura' using errcode = 'P0001';
      end if;
      new.scheduled_at := now();
    elsif new.status = 'realizada' then
      new.performed_at := coalesce(new.performed_at, now());
      if new.performed_at > now() + interval '5 minutes' then
        raise exception 'A data de realização não pode estar no futuro' using errcode = 'P0001';
      end if;
      if new.performed_at < new.scheduled_start - interval '1 day' then
        raise exception 'A data de realização é anterior à data agendada' using errcode = 'P0001';
      end if;
    elsif new.status = 'cancelada' then
      if new.cancel_reason is null then
        raise exception 'Escolha o motivo do cancelamento' using errcode = 'P0001';
      end if;
      if new.cancel_note is null or char_length(new.cancel_note) < 10 then
        raise exception 'Escreva a nota justificativa do cancelamento (ao menos 10 caracteres)' using errcode = 'P0001';
      end if;
      if new.expected_new_date is not null and new.expected_new_date < (now() at time zone 'America/Sao_Paulo')::date then
        raise exception 'A previsão de nova data não pode estar no passado' using errcode = 'P0001';
      end if;
      new.cancelled_at := now();
      new.cancelled_by := auth.uid();
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'agendada'
        and new.scheduled_start is distinct from old.scheduled_start and new.scheduled_start < now() then
    raise exception 'A nova data da cirurgia já passou. Escolha uma data futura' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger surgeries_guard before insert or update on public.surgeries
  for each row execute function app_private.guard_surgery();

-- Rótulos legíveis para o histórico (sem depender de o item continuar existindo).
create function app_private.hospital_label(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select h.name || coalesce(' · ' || h.unit, '') from public.hospitals h where h.id = p_id
$$;
create function app_private.insurance_label(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select py.name || ' · ' || pp.name
  from public.patient_insurances i
  join public.payer_plans pp on pp.id = i.payer_plan_id
  join public.payers py on py.id = pp.payer_id
  where i.id = p_id
$$;
create function app_private.specialty_label(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select name from public.specialties where id = p_id
$$;

-- Só os gatilhos (SECURITY DEFINER) usam estes rótulos; ninguém chama direto.
revoke all on function app_private.hospital_label(uuid), app_private.insurance_label(uuid),
                       app_private.specialty_label(uuid)
  from public, anon, authenticated;

-- Histórico da cirurgia: campo, valor anterior e valor novo, já legíveis.
create function app_private.log_surgery_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_changes jsonb := '[]'::jsonb;
  v_kind text;
  v_note text;
  v_old jsonb;
  v_new jsonb;
  f text;
  v_fields text[] := array['hospital', 'scheduled_start', 'duration_minutes', 'specialty', 'insurance',
                           'admin_notes', 'status', 'performed_at', 'performed_note', 'cancel_reason',
                           'cancel_note', 'expected_new_date'];
begin
  v_new := jsonb_build_object(
    'hospital', app_private.hospital_label(new.hospital_id),
    'scheduled_start', new.scheduled_start,
    'duration_minutes', new.duration_minutes,
    'specialty', app_private.specialty_label(new.specialty_id),
    'insurance', app_private.insurance_label(new.patient_insurance_id),
    'admin_notes', new.admin_notes,
    'status', new.status,
    'performed_at', new.performed_at,
    'performed_note', new.performed_note,
    'cancel_reason', new.cancel_reason,
    'cancel_note', new.cancel_note,
    'expected_new_date', new.expected_new_date
  );
  if tg_op = 'INSERT' then
    v_old := '{}'::jsonb;
    v_kind := 'criada';
  else
    v_old := jsonb_build_object(
      'hospital', app_private.hospital_label(old.hospital_id),
      'scheduled_start', old.scheduled_start,
      'duration_minutes', old.duration_minutes,
      'specialty', app_private.specialty_label(old.specialty_id),
      'insurance', app_private.insurance_label(old.patient_insurance_id),
      'admin_notes', old.admin_notes,
      'status', old.status,
      'performed_at', old.performed_at,
      'performed_note', old.performed_note,
      'cancel_reason', old.cancel_reason,
      'cancel_note', old.cancel_note,
      'expected_new_date', old.expected_new_date
    );
  end if;

  foreach f in array v_fields loop
    if coalesce(v_new -> f, 'null'::jsonb) is distinct from coalesce(v_old -> f, 'null'::jsonb)
       and not (tg_op = 'INSERT' and coalesce(v_new -> f, 'null'::jsonb) = 'null'::jsonb) then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'field', f, 'old', coalesce(v_old -> f, 'null'::jsonb), 'new', coalesce(v_new -> f, 'null'::jsonb)));
    end if;
  end loop;

  if tg_op = 'UPDATE' then
    if jsonb_array_length(v_changes) = 0 then
      return null;
    end if;
    if new.status <> old.status then
      v_kind := new.status::text;
      v_note := case new.status when 'cancelada' then new.cancel_note when 'realizada' then new.performed_note end;
    elsif new.status = 'agendada' and new.scheduled_start is distinct from old.scheduled_start then
      v_kind := 'reagendada';
    else
      v_kind := 'atualizada';
    end if;
  end if;

  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
  values (new.organization_id, new.id, auth.uid(), v_kind, v_changes, v_note);
  return null;
end $$;

create trigger surgeries_events after insert or update on public.surgeries
  for each row execute function app_private.log_surgery_event();

-- Procedimento da cirurgia: cópia do catálogo, organização da cirurgia,
-- só enquanto a cirurgia está em rascunho ou agendada.
create function app_private.guard_surgery_procedure() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_surgery public.surgeries;
  v_proc record;
begin
  select * into v_surgery from public.surgeries
   where id = case when tg_op = 'DELETE' then old.surgery_id else new.surgery_id end;
  if v_surgery.id is null then
    -- Exclusão em cascata da cirurgia (rascunho descartado ou paciente excluída).
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if v_surgery.status not in ('rascunho', 'agendada') then
    raise exception 'Procedimentos de cirurgia encerrada não podem ser alterados' using errcode = 'P0001';
  end if;

  if tg_op = 'DELETE' then
    if v_surgery.status = 'agendada'
       and (select count(*) from public.surgery_procedures where surgery_id = old.surgery_id) <= 1 then
      raise exception 'A cirurgia agendada precisa de ao menos um procedimento' using errcode = 'P0001';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if new.surgery_id <> old.surgery_id or new.procedure_id is distinct from old.procedure_id
       or new.code is distinct from old.code or new.description <> old.description
       or new.catalog_label <> old.catalog_label or new.organization_id <> old.organization_id then
      raise exception 'Para trocar o procedimento, remova e inclua outro' using errcode = 'P0001';
    end if;
    -- Um principal por cirurgia: marcar este desmarca os outros.
    if new.is_primary and not old.is_primary then
      update public.surgery_procedures set is_primary = false
       where surgery_id = new.surgery_id and id <> new.id and is_primary;
    end if;
    return new;
  end if;

  -- INSERT
  select p.code, p.description, p.organization_id, p.active, c.source, c.name as catalog_name, c.version
    into v_proc
    from public.procedures p join public.procedure_catalogs c on c.id = p.catalog_id
   where p.id = new.procedure_id;
  if v_proc.description is null or not v_proc.active
     or (v_proc.organization_id is not null and v_proc.organization_id <> v_surgery.organization_id) then
    raise exception 'Procedimento inválido' using errcode = 'P0001';
  end if;
  new.organization_id := v_surgery.organization_id;
  new.code := v_proc.code;
  new.description := v_proc.description;
  new.catalog_label := case v_proc.source
                         when 'tuss_ans' then 'TUSS ' || v_proc.version
                         when 'propria' then 'Próprio'
                         else 'Amostra (código a confirmar)'
                       end;
  new.created_by := coalesce(auth.uid(), new.created_by);
  if new.is_primary then
    update public.surgery_procedures set is_primary = false where surgery_id = new.surgery_id and is_primary;
  elsif not exists (select 1 from public.surgery_procedures where surgery_id = new.surgery_id and is_primary) then
    new.is_primary := true;
  end if;
  return new;
end $$;

create trigger surgery_procedures_guard before insert or update or delete on public.surgery_procedures
  for each row execute function app_private.guard_surgery_procedure();

-- Depois de remover o principal, o mais antigo vira principal.
create function app_private.promote_primary_procedure() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.is_primary and exists (select 1 from public.surgeries where id = old.surgery_id) then
    update public.surgery_procedures set is_primary = true
     where id = (select id from public.surgery_procedures where surgery_id = old.surgery_id
                 order by created_at, id limit 1);
  end if;
  return null;
end $$;

create trigger surgery_procedures_promote after delete on public.surgery_procedures
  for each row execute function app_private.promote_primary_procedure();

create function app_private.log_surgery_procedure_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.surgery_procedures := case when tg_op = 'DELETE' then old else new end;
  v_label text;
  v_changes jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.surgeries where id = v_row.surgery_id) then
    return null;  -- cirurgia sendo apagada
  end if;
  v_label := coalesce(v_row.code || ' · ', '') || v_row.description;
  if tg_op = 'UPDATE' then
    if new.quantity <> old.quantity then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'quantity', 'old', old.quantity, 'new', new.quantity));
    end if;
    if new.laterality <> old.laterality then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'laterality', 'old', old.laterality, 'new', new.laterality));
    end if;
    if new.is_primary <> old.is_primary and new.is_primary then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'is_primary', 'old', false, 'new', true));
    end if;
    if jsonb_array_length(v_changes) = 0 then
      return null;
    end if;
  end if;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
  values (v_row.organization_id, v_row.surgery_id, auth.uid(),
          case tg_op when 'INSERT' then 'procedimento_incluido' when 'DELETE' then 'procedimento_removido'
                     else 'procedimento_alterado' end,
          v_changes, v_label);
  return null;
end $$;

create trigger surgery_procedures_events after insert or update or delete on public.surgery_procedures
  for each row execute function app_private.log_surgery_procedure_event();

-- O histórico não se edita. (Apagar só acontece em cascata, com a cirurgia.)
create trigger surgery_events_no_update before update on public.surgery_events
  for each row execute function app_private.audit_is_append_only();

-- Hospitais e procedimentos próprios vão para a auditoria comum (sem dado de paciente).
create trigger hospitals_audit after insert or update or delete on public.hospitals
  for each row execute function app_private.audit_row();
create trigger procedures_audit after insert or update or delete on public.procedures
  for each row execute function app_private.audit_row();

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.hospitals             enable row level security;
alter table public.procedure_catalogs    enable row level security;
alter table public.procedures            enable row level security;
alter table public.surgery_code_counters enable row level security;
alter table public.surgeries             enable row level security;
alter table public.surgery_procedures    enable row level security;
alter table public.surgery_events        enable row level security;

revoke all on public.hospitals, public.procedure_catalogs, public.procedures, public.surgery_code_counters,
              public.surgeries, public.surgery_procedures, public.surgery_events
  from anon, authenticated;

grant select on public.hospitals to authenticated;
grant insert (organization_id, name, unit, cnes, address, city, state, phone) on public.hospitals to authenticated;
grant update (name, unit, cnes, address, city, state, phone, active) on public.hospitals to authenticated;

grant select on public.procedure_catalogs to authenticated;

grant select on public.procedures to authenticated;
grant insert (organization_id, code, description, specialty_id) on public.procedures to authenticated;
grant update (code, description, specialty_id, active) on public.procedures to authenticated;

grant select on public.surgeries to authenticated;
grant insert (organization_id, patient_id, responsible_doctor_id, hospital_id, patient_insurance_id, specialty_id,
              scheduled_start, duration_minutes, admin_notes)
  on public.surgeries to authenticated;
grant update (hospital_id, patient_insurance_id, specialty_id, scheduled_start, duration_minutes, admin_notes,
              status, performed_at, performed_note, cancel_reason, cancel_note, expected_new_date)
  on public.surgeries to authenticated;
grant delete on public.surgeries to authenticated;

grant select on public.surgery_procedures to authenticated;
grant insert (surgery_id, procedure_id, quantity, is_primary, laterality) on public.surgery_procedures to authenticated;
grant update (quantity, is_primary, laterality) on public.surgery_procedures to authenticated;
grant delete on public.surgery_procedures to authenticated;

grant select on public.surgery_events to authenticated;

-- Catálogos: global para todos os autenticados; próprios só para membros.
create policy hospitals_select on public.hospitals
  for select to authenticated
  using (organization_id is null or app_private.is_member(organization_id));
create policy hospitals_insert on public.hospitals
  for insert to authenticated
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));
create policy hospitals_update on public.hospitals
  for update to authenticated
  using (organization_id is not null and app_private.can_manage_catalogs(organization_id))
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));

create policy procedure_catalogs_select on public.procedure_catalogs
  for select to authenticated
  using (organization_id is null or app_private.is_member(organization_id));

create policy procedures_select on public.procedures
  for select to authenticated
  using (organization_id is null or app_private.is_member(organization_id));
create policy procedures_insert on public.procedures
  for insert to authenticated
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));
create policy procedures_update on public.procedures
  for update to authenticated
  using (organization_id is not null and app_private.can_manage_catalogs(organization_id))
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));

-- surgeries: médico responsável e secretária delegada. Apagar, só rascunho.
create policy surgeries_select on public.surgeries
  for select to authenticated
  using (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, false));
create policy surgeries_insert on public.surgeries
  for insert to authenticated
  with check (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, true));
create policy surgeries_update on public.surgeries
  for update to authenticated
  using (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, true))
  with check (app_private.can_act_for_doctor(organization_id, responsible_doctor_id, true));
create policy surgeries_delete on public.surgeries
  for delete to authenticated
  using (status = 'rascunho' and app_private.can_act_for_doctor(organization_id, responsible_doctor_id, true));

create policy surgery_procedures_select on public.surgery_procedures
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy surgery_procedures_insert on public.surgery_procedures
  for insert to authenticated with check (app_private.can_access_surgery(surgery_id, true));
create policy surgery_procedures_update on public.surgery_procedures
  for update to authenticated
  using (app_private.can_access_surgery(surgery_id, true))
  with check (app_private.can_access_surgery(surgery_id, true));
create policy surgery_procedures_delete on public.surgery_procedures
  for delete to authenticated using (app_private.can_access_surgery(surgery_id, true));

create policy surgery_events_select on public.surgery_events
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));

-- Paciente: quem vê uma cirurgia dela também a vê (só leitura).
alter policy patients_select on public.patients
  using (
    app_private.can_act_for_doctor(organization_id, responsible_doctor_id, false)
    or app_private.can_view_patient_via_surgery(id)
  );

-- Histórico do admin: hospitais e procedimentos próprios (nunca cirurgias).
drop policy audit_logs_select_admin on public.audit_logs;
create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated
  using (
    organization_id is not null
    and app_private.is_org_admin(organization_id)
    and resource_type in ('organizations', 'memberships', 'org_invitations', 'delegations',
                          'professionals', 'professional_specialties', 'professional_invitations',
                          'patient_erasure_requests', 'hospitals', 'procedures')
  );

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC)
-- -----------------------------------------------------------------------------

-- Ficha completa: agora também para quem vê uma cirurgia da paciente.
create or replace function public.get_patient(p_patient uuid)
returns setof public.patients
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.patients;
begin
  select * into v_row from public.patients where id = p_patient;
  if not found or not app_private.can_access_patient(v_row.id, false) then
    return;
  end if;
  insert into public.audit_logs (organization_id, actor_id, action, resource_type, resource_id, ip)
  values (v_row.organization_id, auth.uid(), 'view', 'patients', v_row.id, app_private.request_ip());
  return next v_row;
end $$;

-- Alertas ao salvar data/hora (não bloqueiam, P5):
--   'mesmo_dia_paciente'  outra cirurgia ativa da mesma paciente no mesmo dia
--   'paciente_outro_medico' idem, mas de médico que você não acompanha (sem código)
--   'horario_medico'      o médico já tem cirurgia agendada que se sobrepõe
create function public.surgery_warnings(
  p_org uuid, p_patient uuid, p_doctor uuid, p_start timestamptz, p_duration int, p_exclude uuid
) returns table (kind text, surgery_code text, starts_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.can_act_for_doctor(p_org, p_doctor, false) then
    raise exception 'Você não tem permissão para esta ação' using errcode = '42501';
  end if;
  if p_start is null then
    return;
  end if;
  return query
    select case when app_private.can_act_for_doctor(s.organization_id, s.responsible_doctor_id, false)
                then 'mesmo_dia_paciente' else 'paciente_outro_medico' end,
           case when app_private.can_act_for_doctor(s.organization_id, s.responsible_doctor_id, false)
                then s.code end,
           case when app_private.can_act_for_doctor(s.organization_id, s.responsible_doctor_id, false)
                then s.scheduled_start end
    from public.surgeries s
    where s.organization_id = p_org and s.patient_id = p_patient
      and s.status in ('rascunho', 'agendada')
      and s.id is distinct from p_exclude
      and s.scheduled_start is not null
      and (s.scheduled_start at time zone 'America/Sao_Paulo')::date = (p_start at time zone 'America/Sao_Paulo')::date
    union all
    select 'horario_medico', s.code, s.scheduled_start
    from public.surgeries s
    where s.organization_id = p_org and s.responsible_doctor_id = p_doctor
      and s.status = 'agendada'
      and s.id is distinct from p_exclude
      and s.patient_id <> p_patient
      and tstzrange(s.scheduled_start, s.scheduled_start + make_interval(mins => s.duration_minutes))
          && tstzrange(p_start, p_start + make_interval(mins => greatest(coalesce(p_duration, 120), 15)));
end $$;

revoke all on function public.surgery_warnings(uuid, uuid, uuid, timestamptz, int, uuid) from public, anon;
grant execute on function public.surgery_warnings(uuid, uuid, uuid, timestamptz, int, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Carga inicial (PRD §12): hospitais FICTÍCIOS e amostra de procedimentos de
-- Ginecologia sem código. Os códigos TUSS oficiais entram pela importação da
-- tabela da ANS (fatia F), depois de conferidos com a médica.
-- -----------------------------------------------------------------------------
insert into public.hospitals (name, unit, city, state, is_synthetic) values
  ('Hospital Santa Aurora (fictício)', 'Unidade Paulista', 'São Paulo', 'SP', true),
  ('Maternidade Bem Nascer (fictícia)', null, 'São Paulo', 'SP', true),
  ('Hospital Horizonte (fictício)', 'Centro', 'Campinas', 'SP', true)
on conflict do nothing;

insert into public.procedure_catalogs (source, name, version)
values ('amostra', 'Amostra de Ginecologia (códigos a confirmar)', 'amostra-2026-11')
on conflict do nothing;

insert into public.procedures (catalog_id, description, specialty_id)
select c.id, p.description, (select id from public.specialties where name = 'Ginecologia e Obstetrícia')
from public.procedure_catalogs c
cross join (values
  ('Histeroscopia diagnóstica'),
  ('Histeroscopia cirúrgica (polipectomia, miomectomia ou septoplastia)'),
  ('Histerectomia total por via abdominal'),
  ('Histerectomia total por videolaparoscopia'),
  ('Histerectomia por via vaginal'),
  ('Histerectomia subtotal'),
  ('Videolaparoscopia para tratamento de endometriose'),
  ('Ressecção de endometriose profunda por videolaparoscopia'),
  ('Miomectomia uterina'),
  ('Laparoscopia diagnóstica ginecológica'),
  ('Anexectomia ou ooforectomia'),
  ('Laqueadura tubária')
) as p(description)
where c.source = 'amostra' and c.version = 'amostra-2026-11'
on conflict do nothing;
