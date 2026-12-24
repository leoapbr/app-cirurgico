-- =============================================================================
-- Pesquisa pós-alta: chave para ligar e desligar o envio, por organização.
--
--   * organizations.settings.survey_enabled (ausente = desligado). Começa
--     DESLIGADO em todas as organizações.
--   * Desligado: a alta continua sendo registrada, mas a pesquisa não é
--     agendada; as já agendadas são canceladas na próxima rodada do despachante;
--     "Enviar agora" é recusado. Pesquisas já enviadas seguem valendo e podem
--     ser respondidas.
--   * Quem liga e desliga: médico ou admin com verificação em duas etapas
--     (as mesmas pessoas que editam o questionário). Fica no histórico da auditoria.
--
-- Roda depois de 20261206000100 (fatia I).
-- =============================================================================

create function app_private.survey_enabled(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (o.settings ->> 'survey_enabled')::boolean from public.organizations o where o.id = p_org), false)
$$;

-- Leitura para a tela (membros da organização).
create function public.survey_sending_enabled(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_member(p_org) and app_private.survey_enabled(p_org)
$$;

create function public.set_survey_sending(p_org uuid, p_enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not (app_private.has_role(p_org, 'medico') or app_private.is_org_admin(p_org)) then
    raise exception 'Só médico ou administrador (com verificação em duas etapas) liga ou desliga o envio' using errcode = '42501';
  end if;
  update public.organizations
     set settings = jsonb_set(settings, '{survey_enabled}', to_jsonb(coalesce(p_enabled, false)), true)
   where id = p_org;
  return coalesce(p_enabled, false);
end $$;

create or replace function app_private.schedule_survey(p_surgery uuid, p_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
begin
  select organization_id into v_org from public.surgeries where id = p_surgery;
  -- Envio desligado na organização: não agenda (a alta continua registrada).
  if not app_private.survey_enabled(v_org) then
    return;
  end if;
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

create or replace function app_private.send_due_surveys(p_now timestamptz default now()) returns int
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
    if not app_private.survey_enabled(r.organization_id) then
      update public.patient_surveys set status = 'cancelada', status_note = 'Envio do questionário desativado na organização'
       where id = r.id;
      continue;
    end if;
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

create or replace function public.send_survey_now(p_surgery uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_sv public.patient_surveys;
begin
  if not app_private.can_access_surgery(p_surgery, true) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  if not app_private.survey_enabled((select organization_id from public.surgeries where id = p_surgery)) then
    raise exception 'O envio do questionário pós-alta está desativado. Ative em Pós-alta > Questionário.' using errcode = 'P0001';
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

-- Começa desligado em todas as organizações; as agendadas são canceladas já.
update public.organizations set settings = jsonb_set(settings, '{survey_enabled}', 'false'::jsonb, true);
update public.patient_surveys set status = 'cancelada', status_note = 'Envio do questionário desativado na organização'
 where status = 'agendada';

revoke all on function app_private.survey_enabled(uuid) from public, anon, authenticated;
revoke all on function public.survey_sending_enabled(uuid), public.set_survey_sending(uuid, boolean) from public, anon;
grant execute on function public.survey_sending_enabled(uuid), public.set_survey_sending(uuid, boolean) to authenticated;
