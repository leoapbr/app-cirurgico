-- =============================================================================
-- Fatia H: pós-alta (PRD módulos 09 e 10)
--
--   * Data de alta da cirurgia realizada. Sem alta registrada, a pesquisa não
--     sai (a cirurgia aparece em "realizadas sem alta").
--   * Questionário configurável por organização (médico ou admin, como o
--     checklist), com as 6 perguntas sugeridas no PRD. Cada pesquisa guarda a
--     cópia das perguntas do momento do envio.
--   * A pesquisa sai no dia seguinte à alta, às 9h (São Paulo), pela fila da
--     fatia G (sandbox). A paciente responde por link seguro, sem conta; o
--     link vale 7 dias. Opt-out da paciente bloqueia o envio.
--   * Respostas que batem com os critérios de alerta geram um alerta com
--     prioridade e uma tarefa com responsável e prazo; médico e secretárias
--     recebem aviso no app. Registra quem viu e quem resolveu.
--   * Painel com números agregados (admin vê só números, sem pacientes).
--
-- A pesquisa não é triagem diagnóstica: os critérios de alerta são sugestão e
-- precisam do aval da médica. A tela da paciente orienta procurar urgência.
--
-- Roda depois de 20261204000100 (fatia G).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Questionário da organização
-- -----------------------------------------------------------------------------
create table public.survey_questions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  position         int not null default 0 check (position between 0 and 999),
  kind             text not null check (kind in ('opcoes', 'sim_nao', 'texto')),
  text             text not null check (char_length(btrim(text)) between 5 and 200),
  options          text[] not null default '{}',
  -- Respostas que geram alerta (para "texto": qualquer texto preenchido, se alert_kind estiver definido).
  alert_options    text[] not null default '{}',
  alert_kind       text check (alert_kind in ('sintoma', 'contato', 'duvida')),
  required         boolean not null default true,
  active           boolean not null default true,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (kind <> 'opcoes' or cardinality(options) between 2 and 8),
  check (kind = 'opcoes' or cardinality(options) = 0),
  check (alert_options <@ (case when kind = 'sim_nao' then array['Sim', 'Não'] else options end)),
  check (kind <> 'texto' or cardinality(alert_options) = 0),
  check (cardinality(alert_options) = 0 or alert_kind is not null)
);
create index survey_questions_org_idx on public.survey_questions (organization_id, position);
create index survey_questions_created_by_idx on public.survey_questions (created_by);
create trigger survey_questions_updated_at before update on public.survey_questions
  for each row execute function app_private.set_updated_at();

create function app_private.guard_survey_question() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.organization_id <> old.organization_id or new.created_by is distinct from old.created_by) then
    raise exception 'Pergunta não pode mudar de organização' using errcode = 'P0001';
  end if;
  new.text := btrim(regexp_replace(new.text, '\s+', ' ', 'g'));
  new.options := coalesce((select array_agg(btrim(o) order by n) from unnest(new.options) with ordinality as x(o, n)
                           where btrim(o) <> ''), '{}');
  new.alert_options := coalesce((select array_agg(btrim(o)) from unnest(new.alert_options) o where btrim(o) <> ''), '{}');
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  end if;
  return new;
end $$;
create trigger survey_questions_guard before insert or update on public.survey_questions
  for each row execute function app_private.guard_survey_question();
create trigger survey_questions_audit after insert or update or delete on public.survey_questions
  for each row execute function app_private.audit_row();

-- Perguntas iniciais do PRD (módulo 09). Critérios de alerta: sugestão a validar.
create function app_private.seed_survey_questions(p_org uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.survey_questions (organization_id, position, kind, text, options, alert_options, alert_kind, required)
  select p_org, v.pos, v.kind, v.text, v.options, v.alerts, v.alert_kind, v.required
  from (values
    (10, 'opcoes', 'Como você está se sentindo hoje?',
         array['Muito bem', 'Bem', 'Com desconforto', 'Não estou me sentindo bem'], array['Não estou me sentindo bem'], 'sintoma', true),
    (20, 'opcoes', 'Está sentindo dor?',
         array['Não', 'Leve', 'Moderada', 'Intensa'], array['Intensa'], 'sintoma', true),
    (30, 'opcoes', 'Está conseguindo seguir as orientações recebidas na alta?',
         array['Sim', 'Em parte', 'Não'], array['Não'], 'contato', true),
    (40, 'sim_nao', 'Está apresentando alguma dificuldade ou desconforto?',
         '{}'::text[], array['Sim'], 'sintoma', true),
    (50, 'texto', 'Tem alguma dúvida sobre os cuidados pós-operatórios?',
         '{}'::text[], '{}'::text[], 'duvida', false),
    (60, 'sim_nao', 'Gostaria de receber contato da equipe médica?',
         '{}'::text[], array['Sim'], 'contato', true)
  ) as v(pos, kind, text, options, alerts, alert_kind, required)
  where not exists (select 1 from public.survey_questions q where q.organization_id = p_org)
$$;

create function app_private.seed_survey_on_org() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.seed_survey_questions(new.id);
  return null;
end $$;
create trigger organizations_seed_survey after insert on public.organizations
  for each row execute function app_private.seed_survey_on_org();

-- -----------------------------------------------------------------------------
-- Alta, pesquisa, alertas e tarefas
-- -----------------------------------------------------------------------------
alter table public.patients add column survey_opt_out boolean not null default false;

create table public.surgery_discharges (
  surgery_id       uuid primary key references public.surgeries (id) on delete cascade,
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  discharged_at    timestamptz not null,
  note             text check (note is null or char_length(note) <= 300),
  recorded_by      uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index surgery_discharges_org_idx on public.surgery_discharges (organization_id, discharged_at);
create index surgery_discharges_recorded_by_idx on public.surgery_discharges (recorded_by);
create trigger surgery_discharges_updated_at before update on public.surgery_discharges
  for each row execute function app_private.set_updated_at();

create type public.survey_status as enum ('agendada', 'enviada', 'respondida', 'expirada', 'sem_contato', 'bloqueada', 'cancelada');

create table public.patient_surveys (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  surgery_id       uuid not null unique references public.surgeries (id) on delete cascade,
  status           public.survey_status not null default 'agendada',
  scheduled_for    timestamptz not null,
  token_hash       text unique check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  channel          text check (channel in ('email', 'whatsapp')),
  sent_at          timestamptz,
  expires_at       timestamptz,
  answered_at      timestamptz,
  -- Cópia das perguntas do momento do envio e as respostas da paciente.
  questions        jsonb check (questions is null or jsonb_typeof(questions) = 'array'),
  answers          jsonb check (answers is null or jsonb_typeof(answers) = 'object'),
  status_note      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (status <> 'enviada' or (token_hash is not null and sent_at is not null and expires_at is not null)),
  check (status <> 'respondida' or (answers is not null and answered_at is not null))
);
create index patient_surveys_org_idx on public.patient_surveys (organization_id, status);
create index patient_surveys_due_idx on public.patient_surveys (scheduled_for) where status = 'agendada';
create trigger patient_surveys_updated_at before update on public.patient_surveys
  for each row execute function app_private.set_updated_at();

-- O link em claro só existe aqui, fora da API: para o envio e para quem cuida
-- da cirurgia copiar enquanto o provedor oficial não está ligado.
create table app_private.survey_links (
  survey_id   uuid primary key references public.patient_surveys (id) on delete cascade,
  token       text not null,
  created_at  timestamptz not null default now()
);

create table public.followup_alerts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  surgery_id       uuid not null references public.surgeries (id) on delete cascade,
  survey_id        uuid not null unique references public.patient_surveys (id) on delete cascade,
  kind             text not null check (kind in ('sintoma', 'contato', 'duvida')),
  priority         text not null check (priority in ('baixa', 'media', 'alta')),
  reasons          text[] not null check (cardinality(reasons) > 0),
  contact_requested boolean not null default false,
  status           text not null default 'aberto' check (status in ('aberto', 'visto', 'resolvido')),
  seen_at          timestamptz,
  seen_by          uuid references auth.users (id) on delete set null,
  resolved_at      timestamptz,
  resolved_by      uuid references auth.users (id) on delete set null,
  resolution_note  text check (resolution_note is null or char_length(resolution_note) between 3 and 500),
  created_at       timestamptz not null default now(),
  check (status = 'aberto' or seen_at is not null),
  check (status <> 'resolvido' or (resolved_at is not null and resolution_note is not null))
);
create index followup_alerts_org_idx on public.followup_alerts (organization_id, status);
create index followup_alerts_surgery_idx on public.followup_alerts (surgery_id);
create index followup_alerts_seen_by_idx on public.followup_alerts (seen_by);
create index followup_alerts_resolved_by_idx on public.followup_alerts (resolved_by);

create table public.followup_tasks (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete cascade,
  surgery_id           uuid not null references public.surgeries (id) on delete cascade,
  alert_id             uuid references public.followup_alerts (id) on delete set null,
  title                text not null check (char_length(btrim(title)) between 3 and 160),
  responsible_user_id  uuid references public.profiles (id) on delete set null,
  priority             text not null default 'media' check (priority in ('baixa', 'media', 'alta')),
  due_on               date,
  status               text not null default 'aberta' check (status in ('aberta', 'concluida', 'cancelada')),
  note                 text check (note is null or char_length(note) <= 500),
  done_at              timestamptz,
  done_by              uuid references auth.users (id) on delete set null,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (status = 'aberta' or done_at is not null)
);
create index followup_tasks_org_idx on public.followup_tasks (organization_id, status, due_on);
create index followup_tasks_surgery_idx on public.followup_tasks (surgery_id);
create index followup_tasks_alert_idx on public.followup_tasks (alert_id);
create index followup_tasks_responsible_idx on public.followup_tasks (responsible_user_id);
create index followup_tasks_done_by_idx on public.followup_tasks (done_by);
create index followup_tasks_created_by_idx on public.followup_tasks (created_by);
create trigger followup_tasks_updated_at before update on public.followup_tasks
  for each row execute function app_private.set_updated_at();

create function app_private.guard_followup_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
begin
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.surgery_id <> old.surgery_id
       or new.alert_id is distinct from old.alert_id and new.alert_id is not null
       or new.created_by is distinct from old.created_by then
      raise exception 'Tarefa não pode mudar de cirurgia' using errcode = 'P0001';
    end if;
  else
    select * into v_s from public.surgeries where id = new.surgery_id;
    if v_s.id is null or v_s.status <> 'realizada' then
      raise exception 'Tarefas de acompanhamento são para cirurgias realizadas' using errcode = 'P0001';
    end if;
    new.organization_id := v_s.organization_id;
    new.created_by := coalesce(auth.uid(), new.created_by);
  end if;
  new.title := btrim(regexp_replace(new.title, '\s+', ' ', 'g'));
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'aberta' then
      new.done_at := null;
      new.done_by := null;
    else
      new.done_at := now();
      new.done_by := auth.uid();
    end if;
  end if;
  if new.responsible_user_id is not null
     and (tg_op = 'INSERT' or new.responsible_user_id is distinct from old.responsible_user_id)
     and not exists (select 1 from public.memberships m
                     where m.organization_id = new.organization_id and m.user_id = new.responsible_user_id
                       and m.status = 'ativo' and m.roles && array['medico', 'secretaria']::public.member_role[]) then
    raise exception 'O responsável precisa ser médico ou secretária ativa da organização' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger followup_tasks_guard before insert or update on public.followup_tasks
  for each row execute function app_private.guard_followup_task();

create function app_private.log_followup_task() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and auth.uid() is not null then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, note)
    values (new.organization_id, new.surgery_id, auth.uid(), 'tarefa_criada', new.title);
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
    values (new.organization_id, new.surgery_id, auth.uid(), 'tarefa',
            jsonb_build_array(jsonb_build_object('field', 'task_status', 'old', old.status, 'new', new.status)), new.title);
  end if;
  return null;
end $$;
create trigger followup_tasks_events after insert or update on public.followup_tasks
  for each row execute function app_private.log_followup_task();

-- -----------------------------------------------------------------------------
-- Funções internas
-- -----------------------------------------------------------------------------

-- Dia seguinte à alta, às 9h de São Paulo.
create function app_private.survey_time(p_discharge timestamptz) returns timestamptz
language sql immutable set search_path = '' as $$
  select (((p_discharge at time zone 'America/Sao_Paulo')::date + 1) + time '09:00') at time zone 'America/Sao_Paulo'
$$;

create function app_private.survey_questions_snapshot(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', q.id, 'kind', q.kind, 'text', q.text, 'options', to_jsonb(q.options),
           'alert_options', to_jsonb(q.alert_options), 'alert_kind', q.alert_kind, 'required', q.required)
         order by q.position, q.created_at), '[]'::jsonb)
  from public.survey_questions q
  where q.organization_id = p_org and q.active
$$;

-- Marca a pesquisa para o dia seguinte à alta (ou agora, se já passou).
create function app_private.schedule_survey(p_surgery uuid, p_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
begin
  select organization_id into v_org from public.surgeries where id = p_surgery;
  insert into public.patient_surveys (organization_id, surgery_id, status, scheduled_for)
  values (v_org, p_surgery, 'agendada', greatest(p_at, now()))
  on conflict (surgery_id) do update
     set status = 'agendada', scheduled_for = excluded.scheduled_for, token_hash = null, channel = null,
         sent_at = null, expires_at = null, questions = null, status_note = null
   where public.patient_surveys.status in ('agendada', 'sem_contato', 'bloqueada', 'expirada', 'cancelada');
  delete from app_private.survey_links l
   using public.patient_surveys s
   where l.survey_id = s.id and s.surgery_id = p_surgery and s.status = 'agendada';
end $$;

-- Envia as pesquisas que chegaram na hora (pg_cron, pela fila da fatia G).
create function app_private.send_due_surveys(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_token text;
  v_channel text;
  v_recipient text;
  n int := 0;
begin
  for r in
    select sv.id, sv.organization_id, sv.surgery_id, s.code, s.patient_id, p.email, p.phone, p.survey_opt_out,
           o.name as org_name
    from public.patient_surveys sv
    join public.surgeries s on s.id = sv.surgery_id
    join public.organizations o on o.id = sv.organization_id
    left join public.patients p on p.id = s.patient_id
    where sv.status = 'agendada' and sv.scheduled_for <= p_now
    order by sv.scheduled_for
    limit 200
    for update of sv skip locked
  loop
    if r.patient_id is null then
      update public.patient_surveys set status = 'cancelada', status_note = 'Paciente excluída' where id = r.id;
      continue;
    end if;
    if r.survey_opt_out then
      update public.patient_surveys set status = 'bloqueada', status_note = 'A paciente pediu para não receber a pesquisa'
       where id = r.id;
      continue;
    end if;
    v_channel := case when r.email is not null then 'email' when r.phone is not null then 'whatsapp' end;
    v_recipient := coalesce(r.email, r.phone);
    if v_channel is null then
      update public.patient_surveys set status = 'sem_contato', status_note = 'Paciente sem e-mail nem telefone no cadastro'
       where id = r.id;
      continue;
    end if;
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    update public.patient_surveys
       set status = 'enviada', token_hash = app_private.professional_token_hash(v_token), channel = v_channel,
           sent_at = p_now, expires_at = p_now + interval '7 days',
           questions = app_private.survey_questions_snapshot(r.organization_id), status_note = null
     where id = r.id;
    insert into app_private.survey_links (survey_id, token) values (r.id, v_token)
      on conflict (survey_id) do update set token = excluded.token, created_at = now();
    -- Sem dado da paciente nem link no conteúdo da fila: o link sai do cofre na hora do envio real.
    perform app_private.enqueue_notification(
      r.organization_id, r.surgery_id, v_channel, 'pesquisa_pos_alta', v_recipient, null,
      jsonb_build_object('org', r.org_name, 'expires', to_char((p_now + interval '7 days') at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')),
      concat_ws(':', 'pesquisa', r.id, extract(epoch from p_now)::bigint));
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, note)
    values (r.organization_id, r.surgery_id, null, 'pesquisa_enviada',
            case v_channel when 'email' then 'Por e-mail' else 'Por WhatsApp' end);
    n := n + 1;
  end loop;
  return n;
end $$;

create function app_private.expire_surveys(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  update public.patient_surveys set status = 'expirada', status_note = 'Sem resposta em 7 dias'
   where status = 'enviada' and expires_at <= p_now;
  get diagnostics n = row_count;
  return n;
end $$;

-- Quem recebe a tarefa: médico para sintoma; secretária "operar" para contato
-- e dúvida (ou o médico, se não houver secretária).
create function app_private.followup_assignee(p_surgery uuid, p_kind text) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    case when p_kind <> 'sintoma' then (
      select d.secretary_user_id
      from public.surgeries s
      join public.delegations d on d.organization_id = s.organization_id and d.doctor_user_id = s.responsible_doctor_id
      join public.memberships m on m.organization_id = d.organization_id and m.user_id = d.secretary_user_id and m.status = 'ativo'
      where s.id = p_surgery and d.scope = 'operar' and d.revoked_at is null and d.starts_at <= now()
        and (d.ends_at is null or d.ends_at > now())
      order by d.starts_at
      limit 1) end,
    (select responsible_doctor_id from public.surgeries where id = p_surgery))
$$;

-- -----------------------------------------------------------------------------
-- Funções públicas: equipe
-- -----------------------------------------------------------------------------

-- Registra (ou corrige) a alta. Agenda a pesquisa enquanto ela não saiu.
create function public.record_discharge(p_surgery uuid, p_at timestamptz, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_old public.surgery_discharges;
  v_survey public.survey_status;
begin
  select * into v_s from public.surgeries where id = p_surgery;
  if v_s.id is null or not app_private.can_access_surgery(p_surgery, true) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  if v_s.status <> 'realizada' then
    raise exception 'A alta só é registrada depois que a cirurgia é marcada como realizada' using errcode = 'P0001';
  end if;
  if p_at is null or p_at > now() + interval '5 minutes' then
    raise exception 'A data da alta não pode estar no futuro' using errcode = 'P0001';
  end if;
  if p_at < v_s.performed_at - interval '1 day' then
    raise exception 'A alta não pode ser anterior à cirurgia' using errcode = 'P0001';
  end if;
  select * into v_old from public.surgery_discharges where surgery_id = p_surgery;
  insert into public.surgery_discharges (surgery_id, organization_id, discharged_at, note, recorded_by)
  values (p_surgery, v_s.organization_id, p_at, nullif(left(btrim(coalesce(p_note, '')), 300), ''), auth.uid())
  on conflict (surgery_id) do update
     set discharged_at = excluded.discharged_at, note = excluded.note, recorded_by = excluded.recorded_by;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes)
  values (v_s.organization_id, p_surgery, auth.uid(),
          case when v_old.surgery_id is null then 'alta_registrada' else 'alta_corrigida' end,
          jsonb_build_array(jsonb_build_object('field', 'discharged_at', 'old', v_old.discharged_at, 'new', p_at)));
  if v_s.patient_id is not null then
    perform app_private.schedule_survey(p_surgery, app_private.survey_time(p_at));
  end if;
  select status into v_survey from public.patient_surveys where surgery_id = p_surgery;
  return coalesce(v_survey::text, 'sem_pesquisa');
end $$;

-- Reenvia agora (novo link): depois de corrigir o contato, de expirar ou de bloqueio.
create function public.send_survey_now(p_surgery uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_sv public.patient_surveys;
begin
  if not app_private.can_access_surgery(p_surgery, true) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  select * into v_sv from public.patient_surveys where surgery_id = p_surgery;
  if v_sv.id is null then
    raise exception 'Registre a alta antes: a pesquisa sai a partir dela' using errcode = 'P0001';
  end if;
  if v_sv.status in ('enviada', 'respondida') then
    raise exception 'A pesquisa já foi enviada' using errcode = 'P0001';
  end if;
  perform app_private.schedule_survey(p_surgery, now());
  perform app_private.send_due_surveys(now());
  select status into v_sv.status from public.patient_surveys where surgery_id = p_surgery;
  return v_sv.status::text;
end $$;

-- Link para copiar e mandar à paciente enquanto o envio é simulado.
create function public.survey_link_token(p_surgery uuid) returns text
language sql stable security definer set search_path = '' as $$
  select l.token
  from public.patient_surveys s
  join app_private.survey_links l on l.survey_id = s.id
  where s.surgery_id = p_surgery and s.status = 'enviada' and s.expires_at > now()
    and app_private.can_access_surgery(p_surgery, true)
$$;

-- Por onde a pesquisa sairia (sem mostrar o contato, que tem leitura registrada).
create function public.survey_channel(p_surgery uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when p.email is not null then 'email' when p.phone is not null then 'whatsapp' end
  from public.surgeries s join public.patients p on p.id = s.patient_id
  where s.id = p_surgery and app_private.can_access_surgery(p_surgery, false)
$$;

-- Opt-out da paciente (pesquisa e mensagens de acompanhamento).
create function public.set_survey_opt_out(p_patient uuid, p_opt_out boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.can_access_patient(p_patient, true) then
    raise exception 'Paciente não encontrado' using errcode = 'P0002';
  end if;
  update public.patients set survey_opt_out = coalesce(p_opt_out, false) where id = p_patient;
end $$;

create function public.mark_alert_seen(p_alert uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.followup_alerts;
begin
  select * into v from public.followup_alerts where id = p_alert;
  if v.id is null or not app_private.can_access_surgery(v.surgery_id, false) then
    raise exception 'Alerta não encontrado' using errcode = 'P0002';
  end if;
  if v.status = 'aberto' then
    update public.followup_alerts set status = 'visto', seen_at = now(), seen_by = auth.uid() where id = v.id;
  end if;
end $$;

create function public.resolve_alert(p_alert uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.followup_alerts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v from public.followup_alerts where id = p_alert;
  if v.id is null or not app_private.can_access_surgery(v.surgery_id, true) then
    raise exception 'Alerta não encontrado' using errcode = 'P0002';
  end if;
  if v.status = 'resolvido' then
    raise exception 'Alerta já resolvido' using errcode = 'P0001';
  end if;
  if v_note is null or char_length(v_note) < 3 then
    raise exception 'Conte o que foi feito (ao menos 3 caracteres)' using errcode = 'P0001';
  end if;
  update public.followup_alerts
     set status = 'resolvido', seen_at = coalesce(seen_at, now()), seen_by = coalesce(seen_by, auth.uid()),
         resolved_at = now(), resolved_by = auth.uid(), resolution_note = left(v_note, 500)
   where id = v.id;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, note)
  values (v.organization_id, v.surgery_id, auth.uid(), 'alerta_resolvido', left(v_note, 500));
end $$;

-- Números do acompanhamento. Médico e secretária: as cirurgias que acompanham.
-- Admin (com MFA): a organização toda, só números, sem pacientes.
create function public.followup_summary(p_org uuid, p_from date default null, p_to date default null,
                                        p_doctor uuid default null, p_hospital uuid default null)
returns table (
  realizadas_sem_alta int,
  pesquisas_agendadas int,
  pesquisas_enviadas int,
  respondidas int,
  aguardando_resposta int,
  expiradas int,
  sem_contato int,
  bloqueadas int,
  pedidos_contato int,
  alertas_abertos int,
  alertas_resolvidos int,
  horas_ate_resolver numeric,
  tarefas_abertas int,
  tarefas_atrasadas int
)
language sql stable security definer set search_path = '' as $$
  with base as (
    select s.id, d.discharged_at
    from public.surgeries s
    left join public.surgery_discharges d on d.surgery_id = s.id
    where s.organization_id = p_org and s.status = 'realizada'
      and app_private.is_member(p_org)
      and (app_private.is_org_admin(p_org) or app_private.can_access_surgery(s.id, false))
      and (p_doctor is null or s.responsible_doctor_id = p_doctor)
      and (p_hospital is null or s.hospital_id = p_hospital)
      and (p_from is null or (coalesce(d.discharged_at, s.performed_at) at time zone 'America/Sao_Paulo')::date >= p_from)
      and (p_to is null or (coalesce(d.discharged_at, s.performed_at) at time zone 'America/Sao_Paulo')::date <= p_to)
  ),
  sv as (select v.* from public.patient_surveys v join base b on b.id = v.surgery_id),
  al as (select a.* from public.followup_alerts a join base b on b.id = a.surgery_id),
  tk as (select t.* from public.followup_tasks t join base b on b.id = t.surgery_id)
  select
    (select count(*) from base where discharged_at is null)::int,
    (select count(*) from sv where status = 'agendada')::int,
    (select count(*) from sv where status in ('enviada', 'respondida', 'expirada'))::int,
    (select count(*) from sv where status = 'respondida')::int,
    (select count(*) from sv where status = 'enviada')::int,
    (select count(*) from sv where status = 'expirada')::int,
    (select count(*) from sv where status = 'sem_contato')::int,
    (select count(*) from sv where status = 'bloqueada')::int,
    (select count(*) from al where contact_requested)::int,
    (select count(*) from al where status <> 'resolvido')::int,
    (select count(*) from al where status = 'resolvido')::int,
    (select round(avg(extract(epoch from resolved_at - created_at) / 3600)::numeric, 1) from al where status = 'resolvido'),
    (select count(*) from tk where status = 'aberta')::int,
    (select count(*) from tk where status = 'aberta' and due_on < app_private.today_sp())::int
  where app_private.is_member(p_org)
$$;

-- -----------------------------------------------------------------------------
-- Funções públicas: paciente, pelo link (sem conta)
-- -----------------------------------------------------------------------------
create function public.get_patient_survey(p_token text)
returns table (organization_name text, doctor_name text, status text, expires_at timestamptz, questions jsonb)
language sql stable security definer set search_path = '' as $$
  select o.name,
         coalesce(d.full_name, 'Equipe médica'),
         case when sv.status = 'enviada' and sv.expires_at <= now() then 'expirada' else sv.status::text end,
         sv.expires_at,
         -- A paciente não vê os critérios de alerta.
         (select coalesce(jsonb_agg(q - 'alert_options' - 'alert_kind'), '[]'::jsonb) from jsonb_array_elements(sv.questions) q)
  from public.patient_surveys sv
  join public.surgeries s on s.id = sv.surgery_id
  join public.organizations o on o.id = sv.organization_id
  left join public.profiles d on d.id = s.responsible_doctor_id
  where char_length(coalesce(p_token, '')) >= 20
    and sv.token_hash = app_private.professional_token_hash(p_token)
$$;

create function public.answer_patient_survey(p_token text, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sv public.patient_surveys;
  v_s public.surgeries;
  q jsonb;
  v_val text;
  v_answers jsonb := '{}'::jsonb;
  v_reasons text[] := '{}';
  v_kinds text[] := '{}';
  v_contact boolean := false;
  v_kind text;
  v_alert uuid;
  v_users uuid[];
begin
  if char_length(coalesce(p_token, '')) < 20 or p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'Pesquisa não encontrada' using errcode = 'P0002';
  end if;
  select * into v_sv from public.patient_surveys
   where token_hash = app_private.professional_token_hash(p_token) for update;
  if v_sv.id is null then
    raise exception 'Pesquisa não encontrada' using errcode = 'P0002';
  end if;
  if v_sv.status = 'respondida' then
    raise exception 'Esta pesquisa já foi respondida. Obrigado!' using errcode = 'P0001';
  end if;
  if v_sv.status <> 'enviada' or v_sv.expires_at <= now() then
    raise exception 'Esta pesquisa não está mais disponível' using errcode = 'P0001';
  end if;

  for q in select * from jsonb_array_elements(v_sv.questions) loop
    v_val := nullif(btrim(coalesce(p_answers ->> (q ->> 'id'), '')), '');
    if v_val is null then
      if (q ->> 'required')::boolean then
        raise exception 'Responda: %', q ->> 'text' using errcode = 'P0001';
      end if;
      continue;
    end if;
    if q ->> 'kind' = 'opcoes' and not (q -> 'options') ? v_val
       or q ->> 'kind' = 'sim_nao' and v_val not in ('Sim', 'Não') then
      raise exception 'Resposta inválida em: %', q ->> 'text' using errcode = 'P0001';
    end if;
    if q ->> 'kind' = 'texto' then
      v_val := left(v_val, 1000);
    end if;
    v_answers := v_answers || jsonb_build_object(q ->> 'id', v_val);
    -- Critérios de alerta (definidos pela equipe).
    if q ->> 'alert_kind' is not null
       and ((q ->> 'kind' = 'texto') or (q -> 'alert_options') ? v_val) then
      v_kinds := v_kinds || (q ->> 'alert_kind');
      v_reasons := v_reasons || case
        when q ->> 'kind' = 'texto' then 'Enviou uma dúvida'
        when q ->> 'alert_kind' = 'contato' and q ->> 'kind' = 'sim_nao' then 'Pediu contato da equipe'
        else (q ->> 'text') || ' ' || v_val end;
      if q ->> 'alert_kind' = 'contato' then
        v_contact := true;
      end if;
    end if;
  end loop;

  update public.patient_surveys set status = 'respondida', answers = v_answers, answered_at = now() where id = v_sv.id;
  delete from app_private.survey_links where survey_id = v_sv.id;
  select * into v_s from public.surgeries where id = v_sv.surgery_id;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, note)
  values (v_sv.organization_id, v_sv.surgery_id, null, 'pesquisa_respondida',
          case when cardinality(v_reasons) > 0 then 'Com alerta' else 'Sem alerta' end);

  if cardinality(v_reasons) > 0 then
    v_kind := case when 'sintoma' = any (v_kinds) then 'sintoma' when 'contato' = any (v_kinds) then 'contato' else 'duvida' end;
    insert into public.followup_alerts (organization_id, surgery_id, survey_id, kind, priority, reasons, contact_requested)
    values (v_sv.organization_id, v_sv.surgery_id, v_sv.id, v_kind,
            case v_kind when 'sintoma' then 'alta' when 'contato' then 'media' else 'baixa' end, v_reasons, v_contact)
    returning id into v_alert;
    insert into public.followup_tasks (organization_id, surgery_id, alert_id, title, responsible_user_id, priority, due_on)
    values (v_sv.organization_id, v_sv.surgery_id, v_alert,
            case v_kind when 'sintoma' then 'Avaliar a resposta da pesquisa pós-alta'
                        when 'contato' then 'Entrar em contato com a paciente'
                        else 'Responder a dúvida da paciente' end,
            app_private.followup_assignee(v_sv.surgery_id, v_kind),
            case v_kind when 'sintoma' then 'alta' when 'contato' then 'media' else 'baixa' end,
            app_private.today_sp() + case when v_kind = 'sintoma' then 0 else 1 end);
    select array_agg(u) into v_users from app_private.surgery_managers(v_sv.surgery_id) u;
    perform app_private.notify_users(v_users, v_sv.organization_id, v_sv.surgery_id, 'alerta_pos_alta',
                                     jsonb_build_object('code', v_s.code, 'kind', v_kind), 'alerta:' || v_alert::text);
  end if;
  return jsonb_build_object('status', 'respondida', 'contact_requested', v_contact);
end $$;

-- -----------------------------------------------------------------------------
-- Exclusão da paciente: cirurgia realizada anonimizada perde a pesquisa
-- (respostas podem identificar). Alertas vão junto; tarefas ficam sem vínculo.
-- -----------------------------------------------------------------------------
create function app_private.purge_followup_on_anonymize() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.anonymized_at is null and new.anonymized_at is not null then
    delete from public.patient_surveys where surgery_id = new.id;
    update public.followup_tasks set note = null where surgery_id = new.id;
  end if;
  return null;
end $$;
create trigger surgeries_purge_followup after update of anonymized_at on public.surgeries
  for each row execute function app_private.purge_followup_on_anonymize();

-- -----------------------------------------------------------------------------
-- Comunicação: modelos novos e o ciclo do pg_cron
-- -----------------------------------------------------------------------------
insert into public.notification_templates (key, channel, category, description, required, approved) values
  ('pesquisa_pos_alta', 'email',    'acompanhamento', 'Convite à paciente para a pesquisa pós-alta (dia seguinte à alta)', '{org,expires}', true),
  ('pesquisa_pos_alta', 'whatsapp', 'acompanhamento', 'Convite à paciente para a pesquisa pós-alta (dia seguinte à alta)', '{org,expires}', false),
  ('alerta_pos_alta',   'interno',  'transacional',   'Resposta da pesquisa com alerta, para médico e secretária', '{code,kind}', true)
on conflict (key, channel) do nothing;

create or replace function app_private.communication_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rem int;
  v_chk int;
  v_sur int;
  v_exp int;
  v_sent int;
begin
  v_rem := app_private.enqueue_reminders();
  v_chk := app_private.enqueue_checklist_reminders();
  v_sur := app_private.send_due_surveys();
  v_exp := app_private.expire_surveys();
  v_sent := app_private.dispatch_notifications(200);
  return jsonb_build_object('lembretes', v_rem, 'checklist', v_chk, 'pesquisas', v_sur, 'expiradas', v_exp,
                            'despachados', v_sent);
end $$;

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.survey_questions   enable row level security;
alter table public.surgery_discharges enable row level security;
alter table public.patient_surveys    enable row level security;
alter table public.followup_alerts    enable row level security;
alter table public.followup_tasks     enable row level security;
alter table app_private.survey_links  enable row level security;
revoke all on public.survey_questions, public.surgery_discharges, public.patient_surveys,
              public.followup_alerts, public.followup_tasks from anon, authenticated;
revoke all on app_private.survey_links from public, anon, authenticated;

-- Questionário: membros leem; médico ou admin (com MFA) configuram. Não se apaga: desativa.
grant select on public.survey_questions to authenticated;
grant insert (organization_id, position, kind, text, options, alert_options, alert_kind, required)
  on public.survey_questions to authenticated;
grant update (position, text, options, alert_options, alert_kind, required, active) on public.survey_questions to authenticated;
create policy survey_questions_select on public.survey_questions
  for select to authenticated using (app_private.is_member(organization_id));
create policy survey_questions_insert on public.survey_questions
  for insert to authenticated
  with check (app_private.has_role(organization_id, 'medico') or app_private.is_org_admin(organization_id));
create policy survey_questions_update on public.survey_questions
  for update to authenticated
  using (app_private.has_role(organization_id, 'medico') or app_private.is_org_admin(organization_id))
  with check (app_private.has_role(organization_id, 'medico') or app_private.is_org_admin(organization_id));

-- Alta, pesquisa e alertas: quem acompanha a cirurgia lê; mudanças pelas funções.
grant select on public.surgery_discharges, public.followup_alerts to authenticated;
grant select (id, organization_id, surgery_id, status, scheduled_for, channel, sent_at, expires_at, answered_at,
              questions, answers, status_note, created_at, updated_at)
  on public.patient_surveys to authenticated;
create policy surgery_discharges_select on public.surgery_discharges
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy patient_surveys_select on public.patient_surveys
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy followup_alerts_select on public.followup_alerts
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));

-- Tarefas: quem acompanha lê; quem opera cria e atualiza. Não se apagam: cancelam.
grant select on public.followup_tasks to authenticated;
grant insert (surgery_id, title, responsible_user_id, priority, due_on, note) on public.followup_tasks to authenticated;
grant update (title, responsible_user_id, priority, due_on, status, note) on public.followup_tasks to authenticated;
create policy followup_tasks_select on public.followup_tasks
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy followup_tasks_insert on public.followup_tasks
  for insert to authenticated with check (app_private.can_access_surgery(surgery_id, true));
create policy followup_tasks_update on public.followup_tasks
  for update to authenticated
  using (app_private.can_access_surgery(surgery_id, true))
  with check (app_private.can_access_surgery(surgery_id, true));

-- Opt-out da paciente: leitura junto com o cadastro, mudança pela função.
grant select (survey_opt_out) on public.patients to authenticated;

revoke all on function app_private.guard_survey_question(), app_private.seed_survey_questions(uuid),
                       app_private.seed_survey_on_org(), app_private.guard_followup_task(),
                       app_private.log_followup_task(), app_private.survey_time(timestamptz),
                       app_private.survey_questions_snapshot(uuid), app_private.schedule_survey(uuid, timestamptz),
                       app_private.send_due_surveys(timestamptz), app_private.expire_surveys(timestamptz),
                       app_private.followup_assignee(uuid, text), app_private.purge_followup_on_anonymize(),
                       app_private.communication_tick()
  from public, anon, authenticated;

revoke all on function public.record_discharge(uuid, timestamptz, text), public.send_survey_now(uuid),
                       public.survey_link_token(uuid), public.set_survey_opt_out(uuid, boolean),
                       public.mark_alert_seen(uuid), public.resolve_alert(uuid, text),
                       public.followup_summary(uuid, date, date, uuid, uuid), public.survey_channel(uuid),
                       public.get_patient_survey(text), public.answer_patient_survey(text, jsonb)
  from public, anon;
grant execute on function public.record_discharge(uuid, timestamptz, text), public.send_survey_now(uuid),
                          public.survey_link_token(uuid), public.set_survey_opt_out(uuid, boolean),
                          public.mark_alert_seen(uuid), public.resolve_alert(uuid, text),
                          public.followup_summary(uuid, date, date, uuid, uuid), public.survey_channel(uuid)
  to authenticated;
grant execute on function public.get_patient_survey(text), public.answer_patient_survey(text, jsonb)
  to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Carga: questionário para as organizações existentes
-- -----------------------------------------------------------------------------
select app_private.seed_survey_questions(o.id) from public.organizations o;
