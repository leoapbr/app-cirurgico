-- =============================================================================
-- Fatia E — Equipe e agenda
-- surgery_team (equipe e convites), schedule_conflicts (conflitos ignorados),
-- notifications (avisos por e-mail, idempotentes), calendar_connections e
-- calendar_events (Google Agenda com sincronização idempotente).
--
-- Decisões aplicadas (modelo de dados MVP 1 + matriz de permissões v0.4):
--   * Quem monta a equipe: o médico responsável e a secretária com delegação
--     "operar" dele (mesma regra de escrever na cirurgia).
--   * O profissional convidado aceita ou recusa pelo link do e-mail, sem conta
--     (P2/S15). Para ver detalhes da cirurgia precisa entrar; mesmo assim vê só
--     a visão reduzida (S2): data, hora, hospital, procedimento, função e o
--     contato do responsável. Da paciente, cirurgião principal e anestesista
--     veem nome e nascimento; as outras funções, iniciais e idade (P3).
--   * O convite vale 7 dias (S14), nunca além do início da cirurgia, e pode ser
--     reenviado com nova data limite. Os convites saem quando a cirurgia é
--     agendada; no rascunho a equipe fica montada, sem envio.
--   * Equipe completa = funções obrigatórias da organização aceitas (padrão:
--     cirurgião principal e anestesista, P7), sem convite pendente nem recusa
--     sem substituto. O subestado é calculado (team_status), nunca gravado à mão.
--   * Reagendar (data ou hospital) devolve os aceites para "pendente" com
--     pedido de reconfirmação; o app reenvia os convites.
--   * Conflito de agenda só alerta (P5): o banco compara as cirurgias de cada
--     pessoa da equipe em TODAS as organizações, mas devolve só "ocupado das X
--     às Y", sem paciente nem organização (S13). Ignorar exige motivo.
--   * Google Agenda: cada pessoa conecta a própria conta; o token fica
--     criptografado pelo servidor do app (a chave não está no banco). O evento
--     no Google não leva dado da paciente.
--   * Correção do teste de 29/11: a realização só pode ser registrada depois do
--     horário marcado, e a data efetiva não pode ser anterior ao dia agendado.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
create type public.team_invite_status as enum ('pendente', 'aceito', 'recusado', 'cancelado', 'substituido');
create type public.team_response_channel as enum ('link', 'app', 'manual', 'automatico');

-- -----------------------------------------------------------------------------
-- Tabelas
-- -----------------------------------------------------------------------------
create table public.surgery_team (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  surgery_id        uuid not null references public.surgeries (id) on delete cascade,
  professional_id   uuid not null references public.professionals (id) on delete cascade,
  role              public.team_role not null,
  status            public.team_invite_status not null default 'pendente',
  -- E-mail para onde o convite foi (cópia do cadastro no momento do envio).
  email             text check (email is null or email = lower(email)),
  token_hash        text unique check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  invited_at        timestamptz,               -- nulo: convite ainda não enviado
  expires_at        timestamptz,
  responded_at      timestamptz,
  response_channel  public.team_response_channel,
  responded_by      uuid references auth.users (id) on delete set null,
  response_note     text check (response_note is null or char_length(response_note) <= 300),
  reconfirm         boolean not null default false,   -- aceito antes de um reagendamento
  replaces_id       uuid references public.surgery_team (id) on delete set null,
  closed_reason     text check (closed_reason is null or char_length(closed_reason) <= 300),
  closed_at         timestamptz,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index surgery_team_surgery_idx on public.surgery_team (surgery_id);
create index surgery_team_org_idx on public.surgery_team (organization_id);
create index surgery_team_professional_idx on public.surgery_team (professional_id);
create index surgery_team_replaces_idx on public.surgery_team (replaces_id);
create index surgery_team_created_by_idx on public.surgery_team (created_by);
create index surgery_team_responded_by_idx on public.surgery_team (responded_by);
-- Checagem de "ocupado" (conflitos e busy_slots) varre cirurgias agendadas por horário.
create index surgeries_scheduled_busy_idx on public.surgeries (scheduled_start) where status = 'agendada';
-- Uma participação aberta por profissional e cirurgia.
create unique index surgery_team_one_open
  on public.surgery_team (surgery_id, professional_id)
  where status in ('pendente', 'aceito', 'recusado');

-- Conflitos de agenda que alguém decidiu ignorar, com motivo. Vale só para o
-- horário em que foi ignorado: mudou a data, o conflito volta a valer.
create table public.schedule_conflicts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  surgery_id       uuid not null references public.surgeries (id) on delete cascade,
  subject_user_id  uuid not null references public.profiles (id) on delete cascade,
  surgery_start    timestamptz not null,
  reason           text not null check (char_length(btrim(reason)) between 5 and 300),
  ignored_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  unique (surgery_id, subject_user_id, surgery_start)
);
create index schedule_conflicts_org_idx on public.schedule_conflicts (organization_id);
create index schedule_conflicts_subject_idx on public.schedule_conflicts (subject_user_id);
create index schedule_conflicts_ignored_by_idx on public.schedule_conflicts (ignored_by);

-- Avisos enviados (e-mail no MVP 1). idempotency_key impede envio duplicado.
create table public.notifications (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  surgery_id       uuid references public.surgeries (id) on delete cascade,
  channel          text not null default 'email' check (channel in ('email')),
  recipient        text not null check (char_length(recipient) between 3 and 254),
  template         text not null check (template ~ '^[a-z_]{3,40}$'),
  idempotency_key  text not null unique check (char_length(idempotency_key) between 8 and 200),
  status           text not null default 'pendente' check (status in ('pendente', 'enviado', 'sandbox', 'falhou')),
  attempts         int not null default 1,
  error            text check (error is null or char_length(error) <= 300),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz
);
create index notifications_org_idx on public.notifications (organization_id);
create index notifications_surgery_idx on public.notifications (surgery_id);
create index notifications_created_by_idx on public.notifications (created_by);

-- Conexão da pessoa com o Google Agenda. refresh_token_enc vem cifrado pelo
-- servidor do app (AES-256-GCM); a chave fica só na Vercel.
create table public.calendar_connections (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null unique references public.profiles (id) on delete cascade,
  provider           text not null default 'google' check (provider = 'google'),
  account_email      text check (account_email is null or char_length(account_email) <= 254),
  scopes             text[] not null default '{}',
  refresh_token_enc  text not null check (char_length(refresh_token_enc) between 20 and 4000),
  calendar_id        text not null default 'primary' check (char_length(calendar_id) between 1 and 200),
  status             text not null default 'ativo' check (status in ('ativo', 'erro')),
  last_sync_at       timestamptz,
  last_error         text check (last_error is null or char_length(last_error) <= 300),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Um evento por conexão e cirurgia. surgery_id sem FK de propósito: se a
-- cirurgia for apagada, a linha continua para o app remover o evento no Google.
create table public.calendar_events (
  id             uuid primary key default gen_random_uuid(),
  connection_id  uuid not null references public.calendar_connections (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  surgery_id     uuid not null,
  external_id    text not null check (external_id ~ '^[a-v0-9]{5,255}$'),
  etag           text,
  content_hash   text,
  status         text not null default 'sincronizado' check (status in ('sincronizado', 'erro', 'removido')),
  attempts       int not null default 0,
  last_error     text check (last_error is null or char_length(last_error) <= 300),
  synced_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (connection_id, surgery_id)
);
create index calendar_events_user_idx on public.calendar_events (user_id);

-- -----------------------------------------------------------------------------
-- Funções auxiliares
-- -----------------------------------------------------------------------------

-- Conta ligada ao cadastro do profissional (pode ser nula).
create function app_private.professional_user(p_professional uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.professionals where id = p_professional
$$;

-- A participação é da pessoa da sessão (cadastro de profissional vinculado à conta).
create function app_private.is_my_team_row(p_member uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.surgery_team t
    join public.professionals p on p.id = t.professional_id
    where t.id = p_member and p.user_id = (select auth.uid())
  )
$$;

-- Funções obrigatórias configuradas na organização (padrão P7).
create function app_private.required_team_roles(p_org uuid) returns public.team_role[]
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select array_agg(r::public.team_role)
       from public.organizations o,
            jsonb_array_elements_text(coalesce(o.settings -> 'required_team_roles', '[]'::jsonb)) r
      where o.id = p_org
        and r in ('cirurgiao_principal', 'auxiliar', 'anestesista', 'instrumentador', 'neonatologista', 'outra')),
    '{}'::public.team_role[])
$$;

-- Intervalos em que a pessoa está ocupada: cirurgias agendadas em que é a
-- médica responsável ou está na equipe (convite enviado ou aceito), em
-- qualquer organização. Uso interno: quem chama decide o que mostrar.
create function app_private.user_busy(p_user uuid, p_from timestamptz, p_to timestamptz, p_exclude uuid)
returns table (surgery_id uuid, organization_id uuid, responsible_doctor_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.organization_id, s.responsible_doctor_id, s.scheduled_start,
         s.scheduled_start + make_interval(mins => s.duration_minutes)
  from public.surgeries s
  where s.status = 'agendada'
    and s.id is distinct from p_exclude
    and s.scheduled_start < p_to
    and s.scheduled_start + make_interval(mins => s.duration_minutes) > p_from
    and (
      s.responsible_doctor_id = p_user
      or exists (
        select 1 from public.surgery_team t
        join public.professionals p on p.id = t.professional_id
        where t.surgery_id = s.id and p.user_id = p_user
          and (t.status = 'aceito' or (t.status = 'pendente' and t.invited_at is not null))
      )
    )
$$;

-- Registro no histórico da cirurgia (equipe e convites).
create function app_private.log_team_event(p_member public.surgery_team, p_kind text, p_note text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  select full_name into v_name from public.professionals where id = p_member.professional_id;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
  values (p_member.organization_id, p_member.surgery_id, auth.uid(), p_kind,
          jsonb_build_array(jsonb_build_object('field', 'team_role', 'old', null, 'new', p_member.role)),
          concat_ws(' · ', v_name, nullif(btrim(coalesce(p_note, '')), '')));
end $$;

-- Cirurgia aberta e gerenciável pela pessoa da sessão (para montar a equipe).
create function app_private.team_surgery_for_write(p_surgery uuid) returns public.surgeries
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
begin
  select * into v_s from public.surgeries where id = p_surgery for update;
  if v_s.id is null or not app_private.can_access_surgery(v_s.id, true) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  if v_s.status not in ('rascunho', 'agendada') then
    raise exception 'A equipe de cirurgia encerrada não pode ser alterada' using errcode = 'P0001';
  end if;
  return v_s;
end $$;

create function app_private.team_row_for_write(p_member uuid) returns public.surgery_team
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.surgery_team;
begin
  select * into v_t from public.surgery_team where id = p_member;
  if v_t.id is null or not app_private.can_access_surgery(v_t.surgery_id, true) then
    raise exception 'Participação não encontrada' using errcode = 'P0002';
  end if;
  perform app_private.team_surgery_for_write(v_t.surgery_id);
  select * into v_t from public.surgery_team where id = p_member for update;
  return v_t;
end $$;

revoke all on function app_private.professional_user(uuid), app_private.is_my_team_row(uuid),
                       app_private.required_team_roles(uuid),
                       app_private.user_busy(uuid, timestamptz, timestamptz, uuid),
                       app_private.log_team_event(public.surgery_team, text, text),
                       app_private.team_surgery_for_write(uuid), app_private.team_row_for_write(uuid)
  from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Gatilhos
-- -----------------------------------------------------------------------------
create trigger surgery_team_updated_at before update on public.surgery_team
  for each row execute function app_private.set_updated_at();
create trigger calendar_connections_updated_at before update on public.calendar_connections
  for each row execute function app_private.set_updated_at();
create trigger calendar_events_updated_at before update on public.calendar_events
  for each row execute function app_private.set_updated_at();

-- Reagendou (data ou hospital): quem tinha aceitado precisa reconfirmar.
-- O próprio responsável (aceite automático) continua aceito.
create function app_private.reconfirm_team_on_reschedule() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  if old.status = 'agendada' and new.status = 'agendada'
     and (new.scheduled_start is distinct from old.scheduled_start or new.hospital_id is distinct from old.hospital_id) then
    update public.surgery_team
       set status = 'pendente', reconfirm = true, responded_at = null, response_channel = null,
           responded_by = null, response_note = null
     where surgery_id = new.id and status = 'aceito' and response_channel is distinct from 'automatico';
    get diagnostics v_count = row_count;
    if v_count > 0 then
      insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
      values (new.organization_id, new.id, auth.uid(), 'equipe_reconfirmar', '[]'::jsonb,
              v_count || case when v_count = 1 then ' profissional precisa reconfirmar' else ' profissionais precisam reconfirmar' end);
    end if;
  end if;
  return null;
end $$;

create trigger surgeries_team_reconfirm after update on public.surgeries
  for each row execute function app_private.reconfirm_team_on_reschedule();

-- Correção (teste de 29/11): realização só depois do horário marcado e nunca
-- com data efetiva anterior ao dia agendado. O resto da regra segue a fatia D.
create or replace function app_private.guard_surgery() returns trigger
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

  if new.hospital_id is not null and (tg_op = 'INSERT' or new.hospital_id is distinct from old.hospital_id) then
    if not exists (select 1 from public.hospitals h where h.id = new.hospital_id and h.active
                   and (h.organization_id is null or h.organization_id = new.organization_id)) then
      raise exception 'Hospital inválido' using errcode = 'P0001';
    end if;
  end if;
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
      if now() < old.scheduled_start then
        raise exception 'A realização só pode ser registrada depois do horário marcado (%). Se a data mudou, reagende antes',
          to_char(old.scheduled_start at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') using errcode = 'P0001';
      end if;
      new.performed_at := coalesce(new.performed_at, now());
      if new.performed_at > now() + interval '5 minutes' then
        raise exception 'A data de realização não pode estar no futuro' using errcode = 'P0001';
      end if;
      if (new.performed_at at time zone 'America/Sao_Paulo')::date < (old.scheduled_start at time zone 'America/Sao_Paulo')::date then
        raise exception 'A data de realização é anterior ao dia agendado' using errcode = 'P0001';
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

-- O histórico não se edita.
create trigger schedule_conflicts_no_update before update on public.schedule_conflicts
  for each row execute function app_private.audit_is_append_only();

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.surgery_team         enable row level security;
alter table public.schedule_conflicts   enable row level security;
alter table public.notifications        enable row level security;
alter table public.calendar_connections enable row level security;
alter table public.calendar_events      enable row level security;

revoke all on public.surgery_team, public.schedule_conflicts, public.notifications,
              public.calendar_connections, public.calendar_events
  from anon, authenticated;

-- Equipe: lida por quem vê a cirurgia; escrita só pelas funções abaixo.
grant select (id, organization_id, surgery_id, professional_id, role, status, email, invited_at, expires_at,
              responded_at, response_channel, responded_by, response_note, reconfirm, replaces_id,
              closed_reason, closed_at, created_by, created_at, updated_at)
  on public.surgery_team to authenticated;
create policy surgery_team_select on public.surgery_team
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));

grant select on public.schedule_conflicts to authenticated;
create policy schedule_conflicts_select on public.schedule_conflicts
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));

grant select on public.notifications to authenticated;
create policy notifications_select on public.notifications
  for select to authenticated
  using (case when surgery_id is null then created_by = (select auth.uid())
              else app_private.can_access_surgery(surgery_id, false) end);

-- Google: cada pessoa só enxerga e mexe na própria conexão e nos próprios eventos.
grant select, delete on public.calendar_connections to authenticated;
-- user_id entra no update só para o upsert da reconexão; a política prende à própria conta.
grant insert (user_id, account_email, scopes, refresh_token_enc, calendar_id, status, last_sync_at, last_error)
  on public.calendar_connections to authenticated;
grant update (user_id, account_email, scopes, refresh_token_enc, calendar_id, status, last_sync_at, last_error)
  on public.calendar_connections to authenticated;
create policy calendar_connections_own on public.calendar_connections
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, delete on public.calendar_events to authenticated;
grant insert (connection_id, user_id, surgery_id, external_id, etag, content_hash, status, attempts, last_error, synced_at)
  on public.calendar_events to authenticated;
grant update (etag, content_hash, status, attempts, last_error, synced_at) on public.calendar_events to authenticated;
create policy calendar_events_own on public.calendar_events
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.calendar_connections c where c.id = connection_id and c.user_id = (select auth.uid()))
  );

-- Histórico do admin: traduções novas não mudam; equipe nunca entra (S3).

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC): montar a equipe
-- -----------------------------------------------------------------------------

-- Inclui um profissional do diretório da organização numa função.
-- O próprio médico responsável entra já aceito; os demais ficam pendentes até
-- o convite ser enviado (na cirurgia agendada).
create function public.add_team_member(p_surgery uuid, p_professional uuid, p_role public.team_role)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_p public.professionals;
  v_row public.surgery_team;
begin
  v_s := app_private.team_surgery_for_write(p_surgery);
  select * into v_p from public.professionals where id = p_professional;
  if v_p.id is null or v_p.organization_id <> v_s.organization_id then
    raise exception 'Profissional não encontrado no diretório desta organização' using errcode = 'P0002';
  end if;
  if not v_p.active then
    raise exception 'Este profissional está inativo no diretório' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.surgery_team where surgery_id = v_s.id and professional_id = v_p.id
             and status in ('pendente', 'aceito', 'recusado')) then
    raise exception 'Este profissional já está na equipe desta cirurgia' using errcode = 'P0001';
  end if;

  insert into public.surgery_team (organization_id, surgery_id, professional_id, role, email, created_by,
                                   status, responded_at, response_channel, responded_by)
  values (v_s.organization_id, v_s.id, v_p.id, p_role, v_p.email, auth.uid(),
          case when v_p.user_id = v_s.responsible_doctor_id then 'aceito' else 'pendente' end::public.team_invite_status,
          case when v_p.user_id = v_s.responsible_doctor_id then now() end,
          case when v_p.user_id = v_s.responsible_doctor_id then 'automatico' end::public.team_response_channel,
          case when v_p.user_id = v_s.responsible_doctor_id then auth.uid() end)
  returning * into v_row;
  perform app_private.log_team_event(v_row, 'equipe_incluido', null);
  return v_row.id;
end $$;

-- Atalho: o médico responsável como cirurgião principal (aceite automático).
-- Se ele ainda não está no diretório e é quem está usando, entra agora.
create function public.add_responsible_to_team(p_surgery uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_prof uuid;
begin
  v_s := app_private.team_surgery_for_write(p_surgery);
  select id into v_prof from public.professionals
   where organization_id = v_s.organization_id and user_id = v_s.responsible_doctor_id;
  if v_prof is null then
    if v_s.responsible_doctor_id = auth.uid() then
      v_prof := public.add_me_to_directory(v_s.organization_id, 'cirurgiao_principal');
    else
      raise exception 'O médico responsável ainda não está no diretório de profissionais. Ele pode entrar pela tela Profissionais'
        using errcode = 'P0001';
    end if;
  end if;
  return public.add_team_member(p_surgery, v_prof, 'cirurgiao_principal');
end $$;

-- Envia (ou reenvia) o convite: grava o hash do token novo e a validade.
-- Validade padrão 7 dias, nunca depois do início da cirurgia (S14).
create function public.issue_team_invite(p_member uuid, p_token_hash text, p_expires_at timestamptz default null)
returns table (email text, expires_at timestamptz, professional_name text, resent boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.surgery_team;
  v_s public.surgeries;
  v_p public.professionals;
  v_exp timestamptz;
begin
  v_t := app_private.team_row_for_write(p_member);
  select * into v_s from public.surgeries where id = v_t.surgery_id;
  if v_s.status <> 'agendada' then
    raise exception 'Os convites saem quando a cirurgia for agendada' using errcode = 'P0001';
  end if;
  if v_t.status <> 'pendente' then
    raise exception 'Só convites pendentes podem ser enviados' using errcode = 'P0001';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Token inválido' using errcode = '22023';
  end if;
  select * into v_p from public.professionals where id = v_t.professional_id;
  if v_p.email is null then
    raise exception 'Este profissional não tem e-mail no cadastro. Confirme por telefone e registre a resposta'
      using errcode = 'P0001';
  end if;
  v_exp := least(coalesce(p_expires_at, now() + interval '7 days'), v_s.scheduled_start);
  if v_exp <= now() then
    raise exception 'A nova data limite precisa ser futura e antes da cirurgia' using errcode = 'P0001';
  end if;

  update public.surgery_team
     set token_hash = p_token_hash, email = v_p.email, invited_at = now(), expires_at = v_exp
   where id = v_t.id;
  perform app_private.log_team_event(v_t, case when v_t.invited_at is null then 'convite_enviado' else 'convite_reenviado' end,
                                     'válido até ' || to_char(v_exp at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'));
  return query select v_p.email, v_exp, v_p.full_name, v_t.invited_at is not null;
end $$;

-- Tira da equipe (convite deixa de valer). Motivo opcional.
create function public.cancel_team_member(p_member uuid, p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.surgery_team;
begin
  v_t := app_private.team_row_for_write(p_member);
  if v_t.status not in ('pendente', 'aceito', 'recusado') then
    raise exception 'Esta participação já foi encerrada' using errcode = 'P0001';
  end if;
  update public.surgery_team
     set status = 'cancelado', closed_at = now(),
         closed_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = v_t.id;
  perform app_private.log_team_event(v_t, 'equipe_removido', p_reason);
  return true;
end $$;

-- Substitui (normalmente após recusa): a antiga fica "substituída", com motivo,
-- e o novo profissional entra na mesma função, pendente.
create function public.replace_team_member(p_member uuid, p_professional uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.surgery_team;
  v_new uuid;
begin
  v_t := app_private.team_row_for_write(p_member);
  if v_t.status not in ('pendente', 'aceito', 'recusado') then
    raise exception 'Esta participação já foi encerrada' using errcode = 'P0001';
  end if;
  if v_t.professional_id = p_professional then
    raise exception 'Escolha outro profissional para substituir' using errcode = 'P0001';
  end if;
  update public.surgery_team
     set status = 'substituido', closed_at = now(),
         closed_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = v_t.id;
  perform app_private.log_team_event(v_t, 'equipe_substituido', p_reason);
  v_new := public.add_team_member(v_t.surgery_id, p_professional, v_t.role);
  update public.surgery_team set replaces_id = v_t.id where id = v_new;
  return v_new;
end $$;

-- Resposta registrada por quem coordena (ex.: confirmou por telefone).
create function public.record_team_response(p_member uuid, p_accept boolean, p_note text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.surgery_team;
begin
  v_t := app_private.team_row_for_write(p_member);
  if v_t.status not in ('pendente', 'aceito', 'recusado') then
    raise exception 'Esta participação já foi encerrada' using errcode = 'P0001';
  end if;
  if p_note is null or char_length(btrim(p_note)) < 3 then
    raise exception 'Escreva como a resposta chegou (ex.: confirmou por telefone)' using errcode = 'P0001';
  end if;
  update public.surgery_team
     set status = case when p_accept then 'aceito' else 'recusado' end::public.team_invite_status,
         responded_at = now(), response_channel = 'manual', responded_by = auth.uid(),
         response_note = btrim(p_note), reconfirm = false
   where id = v_t.id;
  perform app_private.log_team_event(v_t, case when p_accept then 'equipe_aceitou' else 'equipe_recusou' end,
                                     'registrado manualmente: ' || btrim(p_note));
  return true;
end $$;

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC): resposta do profissional
-- -----------------------------------------------------------------------------

-- Situação do convite vista de fora.
create function app_private.team_invite_state(p_t public.surgery_team, p_s public.surgeries) returns text
language sql stable set search_path = '' as $$
  select case
    when p_s.status in ('realizada', 'cancelada') then 'encerrada'
    when p_t.status in ('cancelado', 'substituido') then 'cancelado'
    when p_t.status = 'aceito' then 'aceito'
    when p_t.status = 'recusado' then 'recusado'
    when p_t.invited_at is null or p_t.expires_at <= now() then 'expirado'
    else 'pendente'
  end
$$;
revoke all on function app_private.team_invite_state(public.surgery_team, public.surgeries) from public, anon, authenticated;

-- Prévia para /equipe/[token], sem login: só dados mínimos (S4). Nada da paciente.
create function public.get_team_invite(p_token text)
returns table (organization_name text, doctor_name text, professional_name text, role public.team_role,
               scheduled_start timestamptz, duration_minutes int, hospital text, email_hint text,
               expires_at timestamptz, status text, reconfirm boolean)
language sql stable security definer set search_path = '' as $$
  select o.name,
         coalesce(d.full_name, 'Médico responsável'),
         p.full_name,
         t.role,
         s.scheduled_start,
         s.duration_minutes,
         h.name || coalesce(' · ' || h.unit, '') || coalesce(' · ' || h.city, ''),
         left(t.email, 2) || '***@' || split_part(t.email, '@', 2),
         t.expires_at,
         app_private.team_invite_state(t, s),
         t.reconfirm
  from public.surgery_team t
  join public.surgeries s on s.id = t.surgery_id
  join public.organizations o on o.id = t.organization_id
  join public.professionals p on p.id = t.professional_id
  left join public.profiles d on d.id = s.responsible_doctor_id
  left join public.hospitals h on h.id = s.hospital_id
  where t.token_hash = app_private.professional_token_hash(p_token)
    and char_length(coalesce(p_token, '')) >= 20
$$;

create function app_private.apply_team_response(p_t public.surgery_team, p_accept boolean, p_note text,
                                               p_channel public.team_response_channel)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_state text;
begin
  if p_t.id is null then
    raise exception 'Convite não encontrado' using errcode = 'P0002';
  end if;
  select * into v_s from public.surgeries where id = p_t.surgery_id;
  v_state := app_private.team_invite_state(p_t, v_s);
  -- Pendente: aceita ou recusa. Já aceito: ainda pode desistir antes da cirurgia.
  if not (v_state = 'pendente' or (v_state = 'aceito' and not p_accept and v_s.scheduled_start > now())) then
    raise exception 'Este convite não está mais disponível (%)', v_state using errcode = 'P0001';
  end if;
  if not p_accept and v_state = 'aceito' and (p_note is null or char_length(btrim(p_note)) < 3) then
    raise exception 'Conte o motivo da desistência' using errcode = 'P0001';
  end if;
  update public.surgery_team
     set status = case when p_accept then 'aceito' else 'recusado' end::public.team_invite_status,
         responded_at = now(), response_channel = p_channel, responded_by = auth.uid(),
         response_note = nullif(left(btrim(coalesce(p_note, '')), 300), ''), reconfirm = false
   where id = p_t.id;
  perform app_private.log_team_event(p_t, case when p_accept then 'equipe_aceitou' else 'equipe_recusou' end, p_note);
  return case when p_accept then 'aceito' else 'recusado' end;
end $$;
revoke all on function app_private.apply_team_response(public.surgery_team, boolean, text, public.team_response_channel)
  from public, anon, authenticated;

-- Pelo link do e-mail, com ou sem conta (P2/S15).
create function public.respond_team_invite(p_token text, p_accept boolean, p_note text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.surgery_team;
begin
  if char_length(coalesce(p_token, '')) < 20 then
    raise exception 'Convite não encontrado' using errcode = 'P0002';
  end if;
  select * into v_t from public.surgery_team
   where token_hash = app_private.professional_token_hash(p_token) for update;
  return app_private.apply_team_response(v_t, p_accept, p_note, 'link');
end $$;

-- Pela tela Minhas participações (conta vinculada ao cadastro do profissional).
create function public.respond_my_team_invite(p_member uuid, p_accept boolean, p_note text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.surgery_team;
begin
  if not app_private.is_my_team_row(p_member) then
    raise exception 'Convite não encontrado' using errcode = 'P0002';
  end if;
  select * into v_t from public.surgery_team where id = p_member for update;
  return app_private.apply_team_response(v_t, p_accept, p_note, 'app');
end $$;

-- Visão reduzida (S2/P3) das cirurgias em que a pessoa participa, de todas as
-- organizações. Cirurgião principal e anestesista: nome e nascimento da
-- paciente; demais funções: iniciais e idade.
create function public.my_surgery_assignments(p_from timestamptz default now() - interval '30 days')
returns table (member_id uuid, surgery_id uuid, organization_name text, surgery_code text, surgery_status public.surgery_status,
               scheduled_start timestamptz, duration_minutes int, hospital text, procedure text, role public.team_role,
               invite_status text, expires_at timestamptz, reconfirm boolean, doctor_name text, doctor_email text,
               patient_label text, patient_detail text)
language sql stable security definer set search_path = '' as $$
  select t.id, s.id, o.name, s.code, s.status, s.scheduled_start, s.duration_minutes,
         h.name || coalesce(' · ' || h.unit, ''),
         (select sp.description from public.surgery_procedures sp where sp.surgery_id = s.id order by sp.is_primary desc, sp.created_at limit 1),
         t.role,
         app_private.team_invite_state(t, s),
         t.expires_at,
         t.reconfirm,
         d.full_name,
         d.email,
         case when t.role in ('cirurgiao_principal', 'anestesista')
              then coalesce(pa.social_name, pa.full_name)
              else (select string_agg(upper(left(w, 1)) || '.', '')
                      from regexp_split_to_table(btrim(coalesce(pa.social_name, pa.full_name)), '\s+') w
                     where char_length(w) > 2)
         end,
         case when t.role in ('cirurgiao_principal', 'anestesista')
              then 'Nascimento ' || to_char(pa.birth_date, 'DD/MM/YYYY')
              else extract(year from age((now() at time zone 'America/Sao_Paulo')::date, pa.birth_date))::int || ' anos'
         end
  from public.surgery_team t
  join public.professionals p on p.id = t.professional_id and p.user_id = (select auth.uid())
  join public.surgeries s on s.id = t.surgery_id
  join public.organizations o on o.id = s.organization_id
  join public.patients pa on pa.id = s.patient_id
  left join public.hospitals h on h.id = s.hospital_id
  left join public.profiles d on d.id = s.responsible_doctor_id
  where t.status in ('pendente', 'aceito', 'recusado')
    and (t.invited_at is not null or t.status <> 'pendente')
    and s.status in ('agendada', 'realizada', 'cancelada')
    and s.scheduled_start >= p_from
  order by s.scheduled_start
$$;

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC): conflitos e agenda
-- -----------------------------------------------------------------------------

-- Choques de horário da equipe (e do responsável) com outras cirurgias, em
-- qualquer organização. Só "ocupado das X às Y" (S13).
create function public.team_conflicts(p_surgery uuid)
returns table (subject_user_id uuid, person_name text, role text, starts_at timestamptz, ends_at timestamptz,
               ignored boolean, ignore_reason text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_end timestamptz;
begin
  select * into v_s from public.surgeries where id = p_surgery;
  if v_s.id is null or not app_private.can_access_surgery(v_s.id, false) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  if v_s.scheduled_start is null or v_s.status not in ('rascunho', 'agendada') then
    return;
  end if;
  v_end := v_s.scheduled_start + make_interval(mins => v_s.duration_minutes);
  return query
    with people as (
      select v_s.responsible_doctor_id as uid, coalesce(pr.full_name, 'Médico responsável') as name, 'responsavel'::text as role
        from public.profiles pr where pr.id = v_s.responsible_doctor_id
      union
      select p.user_id, p.full_name, t.role::text
        from public.surgery_team t join public.professionals p on p.id = t.professional_id
       where t.surgery_id = v_s.id and t.status in ('pendente', 'aceito') and p.user_id is not null
         and p.user_id <> v_s.responsible_doctor_id
    )
    select pe.uid, pe.name, pe.role, b.starts_at, b.ends_at,
           sc.id is not null, sc.reason
    from people pe
    cross join lateral app_private.user_busy(pe.uid, v_s.scheduled_start, v_end, v_s.id) b
    left join public.schedule_conflicts sc
      on sc.surgery_id = v_s.id and sc.subject_user_id = pe.uid and sc.surgery_start = v_s.scheduled_start
    order by b.starts_at;
end $$;

-- Ignorar o conflito de uma pessoa nesta data, com motivo (P5/S9).
create function public.ignore_team_conflict(p_surgery uuid, p_user uuid, p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
begin
  v_s := app_private.team_surgery_for_write(p_surgery);
  if v_s.scheduled_start is null then
    raise exception 'A cirurgia ainda não tem data' using errcode = 'P0001';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'Escreva o motivo para ignorar o conflito (ao menos 5 caracteres)' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.team_conflicts(p_surgery) c where c.subject_user_id = p_user) then
    raise exception 'Não há conflito para esta pessoa' using errcode = 'P0001';
  end if;
  insert into public.schedule_conflicts (organization_id, surgery_id, subject_user_id, surgery_start, reason, ignored_by)
  values (v_s.organization_id, v_s.id, p_user, v_s.scheduled_start, btrim(p_reason), auth.uid())
  on conflict (surgery_id, subject_user_id, surgery_start) do nothing;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
  values (v_s.organization_id, v_s.id, auth.uid(), 'conflito_ignorado', '[]'::jsonb, btrim(p_reason));
  return true;
end $$;

-- "Ocupado" de uma pessoa fora do que quem pergunta já vê (S13): a própria
-- pessoa, ou a secretária com delegação dela nesta organização.
create function public.busy_slots(p_org uuid, p_user uuid, p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (p_user = auth.uid() or app_private.can_act_for_doctor(p_org, p_user, false)) then
    raise exception 'Você não tem permissão para esta ação' using errcode = '42501';
  end if;
  if p_to - p_from > interval '62 days' then
    raise exception 'Período muito longo' using errcode = '22023';
  end if;
  return query
    select b.starts_at, b.ends_at
    from app_private.user_busy(p_user, p_from, p_to, null) b
    where not (b.organization_id = p_org and b.responsible_doctor_id = p_user)
    order by b.starts_at;
end $$;

-- Subestados calculados, usados como colunas pela API (select=*,team_status).
create function public.team_status(s public.surgeries) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_required public.team_role[];
begin
  if s.id is null or not app_private.can_access_surgery(s.id, false) then
    return null;
  end if;
  if not exists (select 1 from public.surgery_team t where t.surgery_id = s.id and t.status in ('pendente', 'aceito', 'recusado')) then
    return 'sem_equipe';
  end if;
  if exists (select 1 from public.surgery_team t where t.surgery_id = s.id and t.status = 'recusado') then
    return 'com_recusa';
  end if;
  if exists (select 1 from public.surgery_team t where t.surgery_id = s.id and t.status = 'pendente') then
    return 'pendente';
  end if;
  v_required := app_private.required_team_roles(s.organization_id);
  if exists (select 1 from unnest(v_required) r
             where not exists (select 1 from public.surgery_team t
                               where t.surgery_id = s.id and t.status = 'aceito' and t.role = r)) then
    return 'incompleta';
  end if;
  return 'completa';
end $$;

create function public.conflict_status(s public.surgeries) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_open int;
  v_total int;
begin
  if s.id is null or not app_private.can_access_surgery(s.id, false) then
    return null;
  end if;
  if s.scheduled_start is null or s.status not in ('rascunho', 'agendada') then
    return 'nao_verificado';
  end if;
  select count(*), count(*) filter (where not c.ignored) into v_total, v_open from public.team_conflicts(s.id) c;
  return case when v_open > 0 then 'conflito' when v_total > 0 then 'ignorado' else 'sem_conflito' end;
end $$;

-- Funções obrigatórias da equipe (para a tela).
create function public.org_required_team_roles(p_org uuid) returns public.team_role[]
language sql stable security definer set search_path = '' as $$
  select case when app_private.is_member(p_org) then app_private.required_team_roles(p_org) end
$$;

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC): avisos idempotentes
-- -----------------------------------------------------------------------------

-- Reserva o envio. Devolve o id (pode enviar) ou nulo (já enviado antes).
-- Envio que falhou pode ser tentado de novo até 3 vezes.
create function public.claim_notification(p_org uuid, p_surgery uuid, p_recipient text, p_template text, p_key text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not app_private.is_member(p_org) then
    raise exception 'Você não tem permissão para esta ação' using errcode = '42501';
  end if;
  if p_surgery is not null and not exists (
       select 1 from public.surgeries where id = p_surgery and organization_id = p_org
         and app_private.can_access_surgery(id, false)) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  insert into public.notifications (organization_id, surgery_id, recipient, template, idempotency_key, created_by)
  values (p_org, p_surgery, lower(btrim(p_recipient)), p_template, p_key, auth.uid())
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  if v_id is null then
    update public.notifications
       set attempts = attempts + 1, status = 'pendente', error = null, created_by = auth.uid()
     where idempotency_key = p_key and status = 'falhou' and attempts < 3 and organization_id = p_org
    returning id into v_id;
  end if;
  return v_id;
end $$;

create function public.finish_notification(p_id uuid, p_status text, p_error text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('enviado', 'sandbox', 'falhou') then
    raise exception 'Situação inválida' using errcode = '22023';
  end if;
  update public.notifications
     set status = p_status, error = left(p_error, 300),
         sent_at = case when p_status in ('enviado', 'sandbox') then now() end
   where id = p_id and created_by = auth.uid() and status = 'pendente';
  return found;
end $$;

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC): Google Agenda
-- -----------------------------------------------------------------------------

-- O que deve estar no Google da pessoa (sem dado da paciente nem procedimento):
--   médica: as próprias cirurgias agendadas;
--   equipe: onde aceitou participar;
--   secretária: as dos médicos que delegaram a ela (S12).
create function public.my_calendar_feed()
returns table (surgery_id uuid, surgery_code text, organization_name text, scheduled_start timestamptz,
               duration_minutes int, hospital text, relation text, doctor_name text)
language sql stable security definer set search_path = '' as $$
  with mine as (
    select s.id, 1 as prio, 'responsavel'::text as relation
      from public.surgeries s
     where s.responsible_doctor_id = (select auth.uid()) and app_private.has_role(s.organization_id, 'medico')
       and s.status = 'agendada'
    union all
    select s.id, 2, t.role::text
      from public.surgery_team t
      join public.professionals p on p.id = t.professional_id and p.user_id = (select auth.uid())
      join public.surgeries s on s.id = t.surgery_id
     where t.status = 'aceito' and s.status = 'agendada'
    union all
    select s.id, 3, 'delegacao'
      from public.surgeries s
     where s.status = 'agendada' and s.responsible_doctor_id <> (select auth.uid())
       and app_private.has_role(s.organization_id, 'secretaria')
       and app_private.can_act_for_doctor(s.organization_id, s.responsible_doctor_id, false)
  ), best as (
    select distinct on (id) id, relation from mine order by id, prio
  )
  select s.id, s.code, o.name, s.scheduled_start, s.duration_minutes,
         h.name || coalesce(' · ' || h.unit, ''),
         b.relation,
         d.full_name
  from best b
  join public.surgeries s on s.id = b.id
  join public.organizations o on o.id = s.organization_id
  left join public.hospitals h on h.id = s.hospital_id
  left join public.profiles d on d.id = s.responsible_doctor_id
  where s.scheduled_start >= now() - interval '1 day'
    and s.scheduled_start < now() + interval '400 days'
$$;

-- -----------------------------------------------------------------------------
-- Privilégios das funções
-- -----------------------------------------------------------------------------
revoke all on function public.add_team_member(uuid, uuid, public.team_role),
                       public.add_responsible_to_team(uuid),
                       public.issue_team_invite(uuid, text, timestamptz),
                       public.cancel_team_member(uuid, text),
                       public.replace_team_member(uuid, uuid, text),
                       public.record_team_response(uuid, boolean, text),
                       public.get_team_invite(text),
                       public.respond_team_invite(text, boolean, text),
                       public.respond_my_team_invite(uuid, boolean, text),
                       public.my_surgery_assignments(timestamptz),
                       public.team_conflicts(uuid),
                       public.ignore_team_conflict(uuid, uuid, text),
                       public.busy_slots(uuid, uuid, timestamptz, timestamptz),
                       public.team_status(public.surgeries),
                       public.conflict_status(public.surgeries),
                       public.org_required_team_roles(uuid),
                       public.claim_notification(uuid, uuid, text, text, text),
                       public.finish_notification(uuid, text, text),
                       public.my_calendar_feed()
  from public, anon;

grant execute on function public.add_team_member(uuid, uuid, public.team_role),
                          public.add_responsible_to_team(uuid),
                          public.issue_team_invite(uuid, text, timestamptz),
                          public.cancel_team_member(uuid, text),
                          public.replace_team_member(uuid, uuid, text),
                          public.record_team_response(uuid, boolean, text),
                          public.respond_my_team_invite(uuid, boolean, text),
                          public.my_surgery_assignments(timestamptz),
                          public.team_conflicts(uuid),
                          public.ignore_team_conflict(uuid, uuid, text),
                          public.busy_slots(uuid, uuid, timestamptz, timestamptz),
                          public.team_status(public.surgeries),
                          public.conflict_status(public.surgeries),
                          public.org_required_team_roles(uuid),
                          public.claim_notification(uuid, uuid, text, text, text),
                          public.finish_notification(uuid, text, text),
                          public.my_calendar_feed()
  to authenticated;

-- Aceitar e recusar pelo link funcionam sem conta (P2/S15).
grant execute on function public.get_team_invite(text), public.respond_team_invite(text, boolean, text)
  to anon, authenticated;
