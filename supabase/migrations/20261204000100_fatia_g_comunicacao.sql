-- =============================================================================
-- Fatia G: comunicação e notificações (PRD módulo 08), em modo sandbox.
--
-- A fila é a tabela notifications (criada na fatia E para os e-mails de
-- convite). Aqui ela ganha canais (e-mail, WhatsApp, aviso no app), modelos
-- aprovados, agendamento, tentativas com espera crescente, preferências e
-- opt-out, e um despachante que roda no próprio banco (pg_cron).
--
-- Modo sandbox: nada sai do sistema. O despachante confere modelo, opt-out e
-- simula o provedor (destinatário em "falha.invalid" simula recusa, para testar
-- reenvio). O provedor oficial entra depois, quando a organização escolher.
--
-- Gatilhos (PRD módulo 08): lembretes à equipe 7 dias antes (configurável),
-- 1 dia antes e no dia; confirmação da escala ao profissional; resposta da
-- equipe para médico e secretária; cancelamento e reagendamento para os
-- afetados; prazos do checklist. Mensagens não levam dado da paciente:
-- código da cirurgia, data, hospital e função, com link que exige login.
--
-- Roda depois de 20261203000100 (checklist).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Fila: notifications ganha canais, agendamento e tentativas
-- -----------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_channel_check;
alter table public.notifications add constraint notifications_channel_check
  check (channel in ('email', 'whatsapp', 'interno'));
alter table public.notifications drop constraint notifications_template_check;
alter table public.notifications add constraint notifications_template_check
  check (template ~ '^[a-z0-9_]{3,40}$');
alter table public.notifications drop constraint notifications_status_check;
alter table public.notifications add constraint notifications_status_check
  check (status in ('pendente', 'enviado', 'sandbox', 'falhou', 'cancelado', 'bloqueado'));

alter table public.notifications
  -- true: entrou pela fila e o despachante do banco envia. false: e-mail que o
  -- app envia na hora (convites da fatia E, com link de uso único).
  add column queued             boolean not null default false,
  add column recipient_user_id  uuid references public.profiles (id) on delete set null,
  add column category           text not null default 'transacional' check (category in ('transacional', 'acompanhamento')),
  -- Só dados não sensíveis para montar o texto (código, data, hospital, função).
  add column payload            jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  add column scheduled_for      timestamptz not null default now(),
  add column next_attempt_at    timestamptz,
  add column last_attempt_at    timestamptz,
  add column read_at            timestamptz;

create index notifications_due_idx on public.notifications (scheduled_for) where queued and status = 'pendente';
create index notifications_inbox_idx on public.notifications (recipient_user_id, created_at desc) where channel = 'interno';

-- -----------------------------------------------------------------------------
-- Modelos aprovados
-- -----------------------------------------------------------------------------
create table public.notification_templates (
  key          text not null check (key ~ '^[a-z0-9_]{3,40}$'),
  channel      text not null check (channel in ('email', 'whatsapp', 'interno')),
  category     text not null check (category in ('transacional', 'acompanhamento')),
  description  text not null,
  -- Campos que precisam estar no payload para o texto fazer sentido.
  required     text[] not null default '{}',
  -- WhatsApp exige modelo aprovado pela Meta antes do primeiro envio.
  approved     boolean not null default true,
  active       boolean not null default true,
  version      int not null default 1,
  primary key (key, channel)
);

insert into public.notification_templates (key, channel, category, description, required, approved) values
  ('lembrete_7d',         'email',    'acompanhamento', 'Lembrete à equipe, dias antes (configurável)', '{code,when,hospital,role}', true),
  ('lembrete_7d',         'interno',  'acompanhamento', 'Lembrete à equipe, dias antes (configurável)', '{code,when,hospital,role}', true),
  ('lembrete_7d',         'whatsapp', 'acompanhamento', 'Lembrete à equipe, dias antes (configurável)', '{code,when,hospital,role}', false),
  ('lembrete_1d',         'email',    'acompanhamento', 'Lembrete à equipe, 1 dia antes', '{code,when,hospital,role}', true),
  ('lembrete_1d',         'interno',  'acompanhamento', 'Lembrete à equipe, 1 dia antes', '{code,when,hospital,role}', true),
  ('lembrete_1d',         'whatsapp', 'acompanhamento', 'Lembrete à equipe, 1 dia antes', '{code,when,hospital,role}', false),
  ('lembrete_dia',        'email',    'acompanhamento', 'Lembrete à equipe no dia, com link seguro', '{code,when,hospital,role}', true),
  ('lembrete_dia',        'interno',  'acompanhamento', 'Lembrete à equipe no dia, com link seguro', '{code,when,hospital,role}', true),
  ('lembrete_dia',        'whatsapp', 'acompanhamento', 'Lembrete à equipe no dia, com link seguro', '{code,when,hospital,role}', false),
  ('confirmacao_escala',  'email',    'transacional',   'Confirmação da escala ao profissional que aceitou', '{code,when,hospital,role}', true),
  ('equipe_respondeu',    'interno',  'transacional',   'Aceite ou recusa da equipe, para médico e secretária', '{code,when,professional,role,response}', true),
  ('cirurgia_cancelada',  'interno',  'transacional',   'Cancelamento, para equipe, médico e secretária', '{code,when}', true),
  ('cirurgia_reagendada', 'interno',  'transacional',   'Reagendamento, para equipe, médico e secretária', '{code,when,old_when}', true),
  ('checklist_prazo',     'interno',  'acompanhamento', 'Item do checklist vencendo ou vencido, para o responsável', '{code,item,due}', true);

-- -----------------------------------------------------------------------------
-- Preferências de cada pessoa (opt-out)
-- -----------------------------------------------------------------------------
create table public.notification_preferences (
  user_id             uuid primary key references public.profiles (id) on delete cascade,
  -- Lembretes (acompanhamento). Avisos transacionais (convite, cancelamento,
  -- confirmação) continuam, como pede a regra de comunicação.
  email_reminders     boolean not null default true,
  whatsapp_reminders  boolean not null default false,
  updated_at          timestamptz not null default now()
);
create trigger notification_preferences_updated_at before update on public.notification_preferences
  for each row execute function app_private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Funções internas
-- -----------------------------------------------------------------------------
create function app_private.when_sp(p_ts timestamptz) returns text
language sql immutable set search_path = '' as $$
  select to_char(p_ts at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI')
$$;

-- Dias antes do primeiro lembrete (configuração da organização; 0 desliga).
create function app_private.reminder_days(p_org uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case when jsonb_typeof(o.settings -> 'reminder_days') = 'number'
                 then least(greatest((o.settings ->> 'reminder_days')::int, 0), 30) end
     from public.organizations o where o.id = p_org),
    7)
$$;

-- Quem cuida da cirurgia: o médico responsável e as secretárias delegadas dele.
create function app_private.surgery_managers(p_surgery uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select s.responsible_doctor_id from public.surgeries s where s.id = p_surgery
  union
  select d.secretary_user_id
  from public.surgeries s
  join public.delegations d on d.organization_id = s.organization_id and d.doctor_user_id = s.responsible_doctor_id
  join public.memberships m on m.organization_id = d.organization_id and m.user_id = d.secretary_user_id and m.status = 'ativo'
  where s.id = p_surgery and d.revoked_at is null and d.starts_at <= now() and (d.ends_at is null or d.ends_at > now())
$$;

-- Equipe com conta no app, em aberto ou confirmada.
create function app_private.surgery_team_users(p_surgery uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct p.user_id
  from public.surgery_team t join public.professionals p on p.id = t.professional_id
  where t.surgery_id = p_surgery and t.status in ('pendente', 'aceito') and p.user_id is not null
$$;

-- Põe um aviso na fila (idempotente pela chave). Aviso no app já é entregue.
create function app_private.enqueue_notification(
  p_org uuid, p_surgery uuid, p_channel text, p_template text, p_recipient text, p_user uuid,
  p_payload jsonb, p_key text, p_scheduled timestamptz default now()
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_category text;
  v_id uuid;
begin
  select category into v_category from public.notification_templates where key = p_template and channel = p_channel;
  insert into public.notifications (organization_id, surgery_id, channel, recipient, recipient_user_id, template,
                                    idempotency_key, status, attempts, queued, category, payload, scheduled_for,
                                    sent_at, created_by)
  values (p_org, p_surgery, p_channel, coalesce(lower(btrim(p_recipient)), 'app'), p_user, p_template,
          left(p_key, 200), case when p_channel = 'interno' then 'enviado' else 'pendente' end, 0, true,
          coalesce(v_category, 'transacional'), coalesce(p_payload, '{}'::jsonb), p_scheduled,
          case when p_channel = 'interno' then now() end, auth.uid())
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  return v_id;
end $$;

-- Aviso no app para várias pessoas, sem avisar quem fez a ação.
create function app_private.notify_users(p_users uuid[], p_org uuid, p_surgery uuid, p_template text,
                                         p_payload jsonb, p_key text)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  u uuid;
  n int := 0;
begin
  foreach u in array coalesce(p_users, '{}') loop
    continue when u is null or u = auth.uid();
    if app_private.enqueue_notification(p_org, p_surgery, 'interno', p_template, null, u, p_payload,
                                        p_key || ':' || u::text) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Lembretes à equipe confirmada, quando chega a hora (rodado pelo pg_cron).
-- Janela de 1 dia: cirurgia agendada em cima da hora não recebe lembrete velho.
create function app_private.enqueue_reminders(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_payload jsonb;
  v_epoch text;
  n int := 0;
begin
  for r in
    select s.id as surgery_id, s.organization_id, s.code, s.scheduled_start, h.name as hospital,
           t.id as member_id, t.role, coalesce(t.email, p.email) as email, p.phone, p.user_id,
           k.template, k.due
    from public.surgeries s
    join public.hospitals h on h.id = s.hospital_id
    join public.surgery_team t on t.surgery_id = s.id and t.status = 'aceito'
    join public.professionals p on p.id = t.professional_id
    cross join lateral (
      select app_private.reminder_days(s.organization_id) as days,
             (s.scheduled_start at time zone 'America/Sao_Paulo')::date as day
    ) c
    cross join lateral (values
      ('lembrete_7d',  case when c.days > 1 then ((c.day - c.days) + time '08:00') at time zone 'America/Sao_Paulo' end),
      ('lembrete_1d',  ((c.day - 1) + time '08:00') at time zone 'America/Sao_Paulo'),
      ('lembrete_dia', (c.day + time '06:00') at time zone 'America/Sao_Paulo')
    ) k(template, due)
    where s.status = 'agendada' and s.scheduled_start > p_now
      and k.due is not null and k.due <= p_now and k.due > p_now - interval '1 day' and k.due < s.scheduled_start
  loop
    v_payload := jsonb_build_object('code', r.code, 'when', app_private.when_sp(r.scheduled_start),
                                    'hospital', r.hospital, 'role', r.role);
    v_epoch := extract(epoch from r.scheduled_start)::bigint::text;
    if r.email is not null and app_private.enqueue_notification(
         r.organization_id, r.surgery_id, 'email', r.template, r.email, r.user_id, v_payload,
         concat_ws(':', r.template, r.member_id, v_epoch, 'email')) is not null then
      n := n + 1;
    end if;
    if r.user_id is not null and app_private.enqueue_notification(
         r.organization_id, r.surgery_id, 'interno', r.template, null, r.user_id, v_payload,
         concat_ws(':', r.template, r.member_id, v_epoch, 'interno')) is not null then
      n := n + 1;
    end if;
    -- WhatsApp só com modelo aprovado e pedido da própria pessoa.
    if r.phone is not null and r.user_id is not null
       and exists (select 1 from public.notification_templates
                   where key = r.template and channel = 'whatsapp' and approved and active)
       and exists (select 1 from public.notification_preferences where user_id = r.user_id and whatsapp_reminders)
       and app_private.enqueue_notification(
         r.organization_id, r.surgery_id, 'whatsapp', r.template, r.phone, r.user_id, v_payload,
         concat_ws(':', r.template, r.member_id, v_epoch, 'whatsapp')) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Itens manuais do checklist vencendo amanhã ou vencidos: aviso no app ao
-- responsável (pessoa escolhida, ou o papel: médico da cirurgia / secretárias).
-- Uma vez por prazo. Os automáticos se resolvem sozinhos e não geram lembrete.
create function app_private.enqueue_checklist_reminders(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_users uuid[];
  n int := 0;
begin
  if extract(hour from p_now at time zone 'America/Sao_Paulo') < 7 then
    return 0;
  end if;
  for r in
    select i.id, i.title, i.responsible_role, i.responsible_user_id, s.id as surgery_id, s.organization_id,
           s.code, s.responsible_doctor_id,
           coalesce(i.due_on, (s.scheduled_start at time zone 'America/Sao_Paulo')::date - i.due_days_before) as due
    from public.surgery_checklist_items i
    join public.surgeries s on s.id = i.surgery_id
    where s.status = 'agendada' and s.scheduled_start > p_now
      and i.status = 'aberto' and i.check_kind = 'manual'
  loop
    continue when r.due is null or r.due > (p_now at time zone 'America/Sao_Paulo')::date + 1;
    if r.responsible_user_id is not null then
      v_users := array[r.responsible_user_id];
    elsif r.responsible_role = 'medico' then
      v_users := array[r.responsible_doctor_id];
    else
      select array_agg(u) into v_users from app_private.surgery_managers(r.surgery_id) u where u <> r.responsible_doctor_id;
      v_users := coalesce(v_users, array[r.responsible_doctor_id]);
    end if;
    n := n + app_private.notify_users(v_users, r.organization_id, r.surgery_id, 'checklist_prazo',
           jsonb_build_object('code', r.code, 'item', r.title, 'due', to_char(r.due, 'DD/MM/YYYY'),
                              'overdue', r.due < (p_now at time zone 'America/Sao_Paulo')::date),
           concat_ws(':', 'checklist', r.id, r.due::text));
  end loop;
  return n;
end $$;

-- Envia (no sandbox, simula) um aviso da fila. Confere modelo, opt-out e
-- tentativas: falha de provedor volta para a fila com espera crescente, até 3.
create function app_private.dispatch_notification(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v public.notifications;
  t public.notification_templates;
  v_missing text[];
begin
  select * into v from public.notifications where id = p_id for update skip locked;
  if v.id is null or not v.queued or v.status <> 'pendente' or v.channel = 'interno' then
    return null;
  end if;
  select * into t from public.notification_templates where key = v.template and channel = v.channel;
  if t.key is null or not t.active then
    update public.notifications set status = 'falhou', error = 'Modelo inválido: não existe para este canal',
           attempts = attempts + 1, last_attempt_at = now() where id = v.id;
    return 'falhou';
  end if;
  if not t.approved then
    update public.notifications set status = 'falhou', error = 'Modelo ainda não aprovado pelo provedor',
           attempts = attempts + 1, last_attempt_at = now() where id = v.id;
    return 'falhou';
  end if;
  select array_agg(f) into v_missing from unnest(t.required) f where not (v.payload ? f);
  if v_missing is not null then
    update public.notifications set status = 'falhou', error = left('Modelo inválido: faltam ' || array_to_string(v_missing, ', '), 300),
           attempts = attempts + 1, last_attempt_at = now() where id = v.id;
    return 'falhou';
  end if;
  -- Opt-out: lembretes respeitam a preferência; transacionais seguem.
  if v.category = 'acompanhamento' and v.recipient_user_id is not null and exists (
       select 1 from public.notification_preferences p where p.user_id = v.recipient_user_id
         and ((v.channel = 'email' and not p.email_reminders) or (v.channel = 'whatsapp' and not p.whatsapp_reminders))) then
    update public.notifications set status = 'bloqueado', error = 'A pessoa pediu para não receber lembretes neste canal',
           last_attempt_at = now() where id = v.id;
    return 'bloqueado';
  end if;
  -- Provedor em sandbox: nada sai. "falha.invalid" simula recusa do provedor.
  if v.recipient like '%@falha.invalid' then
    update public.notifications
       set attempts = attempts + 1, last_attempt_at = now(),
           error = 'Provedor recusou o envio (simulado no sandbox)',
           status = case when attempts + 1 >= 3 then 'falhou' else 'pendente' end,
           next_attempt_at = case when attempts + 1 >= 3 then null
                                  else now() + interval '5 minutes' * power(2, attempts) end
     where id = v.id;
    return case when v.attempts + 1 >= 3 then 'falhou' else 'pendente' end;
  end if;
  update public.notifications set status = 'sandbox', sent_at = now(), attempts = attempts + 1,
         last_attempt_at = now(), error = null, next_attempt_at = null where id = v.id;
  return 'sandbox';
end $$;

create function app_private.dispatch_notifications(p_limit int default 200) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  n int := 0;
begin
  for v_id in
    select id from public.notifications
    where queued and status = 'pendente' and channel <> 'interno'
      and scheduled_for <= now() and (next_attempt_at is null or next_attempt_at <= now())
    order by scheduled_for
    limit p_limit
  loop
    if app_private.dispatch_notification(v_id) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Um ciclo completo (pg_cron a cada 10 minutos).
create function app_private.communication_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rem int;
  v_chk int;
  v_sent int;
begin
  v_rem := app_private.enqueue_reminders();
  v_chk := app_private.enqueue_checklist_reminders();
  v_sent := app_private.dispatch_notifications(200);
  return jsonb_build_object('lembretes', v_rem, 'checklist', v_chk, 'despachados', v_sent);
end $$;

-- -----------------------------------------------------------------------------
-- Gatilhos de eventos
-- -----------------------------------------------------------------------------

-- Resposta da equipe: médico e secretária sabem; quem aceitou recebe a confirmação.
create function app_private.notify_team_response() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_hospital text;
  v_prof public.professionals;
  v_payload jsonb;
  v_users uuid[];
begin
  if not (old.status = 'pendente' and new.status in ('aceito', 'recusado'))
     or new.response_channel = 'automatico' then
    return null;
  end if;
  select * into v_s from public.surgeries where id = new.surgery_id;
  select name into v_hospital from public.hospitals where id = v_s.hospital_id;
  select * into v_prof from public.professionals where id = new.professional_id;
  v_payload := jsonb_build_object('code', v_s.code, 'when', coalesce(app_private.when_sp(v_s.scheduled_start), 'data a definir'),
                                  'hospital', coalesce(v_hospital, 'a definir'), 'role', new.role,
                                  'professional', v_prof.full_name, 'response', new.status);
  select array_agg(u) into v_users from app_private.surgery_managers(new.surgery_id) u;
  perform app_private.notify_users(v_users, new.organization_id, new.surgery_id, 'equipe_respondeu', v_payload,
                                   concat_ws(':', 'resposta', new.id, extract(epoch from new.responded_at)::bigint));
  if new.status = 'aceito' and coalesce(new.email, v_prof.email) is not null and v_s.scheduled_start is not null then
    perform app_private.enqueue_notification(new.organization_id, new.surgery_id, 'email', 'confirmacao_escala',
              coalesce(new.email, v_prof.email), v_prof.user_id, v_payload - 'professional' - 'response',
              concat_ws(':', 'confirmacao', new.id, extract(epoch from v_s.scheduled_start)::bigint));
  end if;
  return null;
end $$;
create trigger surgery_team_notify_response after update of status on public.surgery_team
  for each row execute function app_private.notify_team_response();

-- Cancelamento e reagendamento: equipe, médico e secretária, menos quem fez.
-- Os e-mails de cancelamento seguem pelo app (fatia E); aqui vai o aviso no app.
create function app_private.notify_surgery_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_users uuid[];
  v_template text;
  v_payload jsonb;
begin
  if new.status = 'cancelada' and old.status <> 'cancelada' then
    v_template := 'cirurgia_cancelada';
    v_payload := jsonb_build_object('code', new.code, 'when', coalesce(app_private.when_sp(old.scheduled_start), 'data a definir'),
                                    'expected_new_date', to_char(new.expected_new_date, 'DD/MM/YYYY'));
    -- Lembretes ainda na fila perdem o sentido.
    update public.notifications set status = 'cancelado', error = 'Cirurgia cancelada'
     where surgery_id = new.id and queued and status = 'pendente' and category = 'acompanhamento';
  elsif new.status = 'agendada' and old.status = 'agendada' and new.scheduled_start is distinct from old.scheduled_start then
    v_template := 'cirurgia_reagendada';
    v_payload := jsonb_build_object('code', new.code, 'when', app_private.when_sp(new.scheduled_start),
                                    'old_when', app_private.when_sp(old.scheduled_start));
    update public.notifications set status = 'cancelado', error = 'Cirurgia reagendada'
     where surgery_id = new.id and queued and status = 'pendente' and category = 'acompanhamento';
  else
    return null;
  end if;
  select array_agg(distinct u) into v_users
    from (select app_private.surgery_managers(new.id) u union select app_private.surgery_team_users(new.id)) x;
  perform app_private.notify_users(v_users, new.organization_id, new.id, v_template, v_payload,
                                   concat_ws(':', v_template, new.id, extract(epoch from now())::bigint));
  return null;
end $$;
create trigger surgeries_notify_change after update of status, scheduled_start on public.surgeries
  for each row execute function app_private.notify_surgery_change();

-- -----------------------------------------------------------------------------
-- Funções expostas
-- -----------------------------------------------------------------------------

-- Reenvio manual de um aviso que falhou (quem escreve na cirurgia).
create function public.retry_notification(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v public.notifications;
begin
  select * into v from public.notifications where id = p_id;
  if v.id is null or v.surgery_id is null or not app_private.can_access_surgery(v.surgery_id, true) then
    raise exception 'Aviso não encontrado' using errcode = 'P0002';
  end if;
  if not v.queued or v.channel = 'interno' or v.status <> 'falhou' then
    raise exception 'Só avisos da fila que falharam podem ser reenviados' using errcode = 'P0001';
  end if;
  update public.notifications set status = 'pendente', attempts = 0, error = null, next_attempt_at = null,
         scheduled_for = now() where id = v.id;
  return app_private.dispatch_notification(v.id);
end $$;

-- Cancela um aviso ainda na fila.
create function public.cancel_notification(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications n set status = 'cancelado', error = 'Cancelado à mão'
   where n.id = p_id and n.queued and n.status = 'pendente' and n.surgery_id is not null
     and app_private.can_access_surgery(n.surgery_id, true);
  if not found then
    raise exception 'Aviso não encontrado ou já processado' using errcode = 'P0002';
  end if;
  return true;
end $$;

-- Marca os avisos no app como lidos (todos, ou os indicados).
create function public.mark_notifications_read(p_ids uuid[] default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  update public.notifications set read_at = now()
   where recipient_user_id = auth.uid() and channel = 'interno' and read_at is null
     and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
drop policy notifications_select on public.notifications;
create policy notifications_select on public.notifications
  for select to authenticated
  using (recipient_user_id = (select auth.uid())
         or case when surgery_id is null then created_by = (select auth.uid())
                 else app_private.can_access_surgery(surgery_id, false) end);

alter table public.notification_templates enable row level security;
revoke all on public.notification_templates from anon, authenticated;
grant select on public.notification_templates to authenticated;
create policy notification_templates_select on public.notification_templates
  for select to authenticated using (true);

alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from anon, authenticated;
grant select, insert (user_id, email_reminders, whatsapp_reminders), update (email_reminders, whatsapp_reminders)
  on public.notification_preferences to authenticated;
create policy notification_preferences_select on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy notification_preferences_insert on public.notification_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy notification_preferences_update on public.notification_preferences
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on function app_private.when_sp(timestamptz), app_private.reminder_days(uuid),
                       app_private.surgery_managers(uuid), app_private.surgery_team_users(uuid),
                       app_private.enqueue_notification(uuid, uuid, text, text, text, uuid, jsonb, text, timestamptz),
                       app_private.notify_users(uuid[], uuid, uuid, text, jsonb, text),
                       app_private.enqueue_reminders(timestamptz), app_private.enqueue_checklist_reminders(timestamptz),
                       app_private.dispatch_notification(uuid), app_private.dispatch_notifications(int),
                       app_private.communication_tick(), app_private.notify_team_response(),
                       app_private.notify_surgery_change()
  from public, anon, authenticated;

revoke all on function public.retry_notification(uuid), public.cancel_notification(uuid),
                       public.mark_notifications_read(uuid[])
  from public, anon;
grant execute on function public.retry_notification(uuid), public.cancel_notification(uuid),
                          public.mark_notifications_read(uuid[])
  to authenticated;

-- -----------------------------------------------------------------------------
-- Agendamento: a cada 10 minutos, onde houver pg_cron (Supabase tem).
-- -----------------------------------------------------------------------------
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron';
    perform cron.schedule('app-cirurgico-comunicacao', '*/10 * * * *', 'select app_private.communication_tick()');
  end if;
end
$do$;

-- -----------------------------------------------------------------------------
-- Ajuste do checklist: itens de GO combinados em 25/11 que faltaram no modelo
-- (exames, risco cirúrgico, termo de consentimento e reserva de sangue).
-- Entram no modelo das organizações; cirurgias já agendadas recebem pelo botão
-- "Trazer itens novos do modelo".
-- -----------------------------------------------------------------------------
create or replace function app_private.seed_checklist_template(p_org uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.checklist_template_items (organization_id, check_kind, title, responsible_role, due_days_before, position)
  select p_org, v.kind::public.checklist_check, v.title, v.role, v.days, v.pos
  from (values
    ('tuss',        'Códigos TUSS definidos',                               'medico',     10, 10),
    ('manual',      'Sala e horário confirmados com o hospital',             'secretaria',  7, 20),
    ('autorizacao', 'Autorização do convênio aprovada',                      'secretaria',  5, 30),
    ('manual',      'Exames pré-operatórios prontos',                        'secretaria',  5, 35),
    ('manual',      'Risco cirúrgico avaliado',                              'medico',      5, 36),
    ('equipe',      'Equipe confirmada',                                     'secretaria',  3, 40),
    ('manual',      'Documentos reunidos (pedido, guia, laudos)',            'secretaria',  3, 50),
    ('manual',      'Termo de consentimento assinado',                       'medico',      2, 55),
    ('manual',      'Reserva de sangue (quando indicada)',                   'secretaria',  2, 56),
    ('manual',      'Orientações pré-operatórias enviadas à paciente',       'secretaria',  3, 60),
    ('manual',      'Paciente comunicada sobre data, horário e local',       'secretaria',  2, 70),
    ('manual',      'Pendências resolvidas',                                 'secretaria',  1, 80)
  ) as v(kind, title, role, days, pos)
  where not exists (select 1 from public.checklist_template_items t where t.organization_id = p_org)
$$;
revoke all on function app_private.seed_checklist_template(uuid) from public, anon, authenticated;

update public.checklist_template_items set title = 'Documentos reunidos (pedido, guia, laudos)'
 where title = 'Documentos e exames reunidos';

insert into public.checklist_template_items (organization_id, title, responsible_role, due_days_before, position)
select o.id, v.title, v.role, v.days, v.pos
from public.organizations o
cross join (values
  ('Exames pré-operatórios prontos',      'secretaria', 5, 35),
  ('Risco cirúrgico avaliado',            'medico',     5, 36),
  ('Termo de consentimento assinado',     'medico',     2, 55),
  ('Reserva de sangue (quando indicada)', 'secretaria', 2, 56)
) as v(title, role, days, pos)
where exists (select 1 from public.checklist_template_items t where t.organization_id = o.id)
  and not exists (select 1 from public.checklist_template_items t where t.organization_id = o.id and t.title = v.title);
