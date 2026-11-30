-- =============================================================================
-- Ajustes de 2026-11-30 (decisões de negócio das fatias C e D)
--
--   1. Exclusão definitiva da paciente (LGPD): as cirurgias REALIZADAS deixam
--      de ser apagadas. Elas ficam anonimizadas: sem vínculo com a paciente,
--      sem convênio da paciente e sem as notas livres (observações e nota da
--      realização), que podem citar a paciente. Datas, hospital, médico,
--      procedimentos e histórico de situação ficam, para faturamento e
--      honorários. As cirurgias em rascunho, agendadas ou canceladas continuam
--      sendo apagadas junto com a paciente.
--   2. Catálogo de amostra: procedimentos por laparoscopia robótica.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Cirurgia anonimizada
-- -----------------------------------------------------------------------------
alter table public.surgeries alter column patient_id drop not null;
alter table public.surgeries add column anonymized_at timestamptz;
-- Operadora e plano no momento da anonimização (sem carteirinha), porque o
-- convênio da paciente é apagado junto com ela e o faturamento precisa saber.
alter table public.surgeries add column anonymized_insurance text;
alter table public.surgeries add constraint surgeries_patient_or_anonymized
  check ((patient_id is not null and anonymized_at is null)
      or (patient_id is null and anonymized_at is not null and status = 'realizada'));

-- guard_surgery abaixo parte da versão da fatia E (20261129000100) e só soma
-- o bloco de anonimização. Esta migração precisa rodar DEPOIS da fatia E.
--
-- A anonimização só acontece dentro de decide_patient_erasure: o gatilho de
-- guarda aceita a mudança quando há um pedido de exclusão desta paciente
-- executado nesta mesma transação (decided_at = now()).
create function app_private.erasure_running(p_patient uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_patient is not null and exists (
    select 1 from public.patient_erasure_requests r
    where r.patient_id = p_patient and r.status = 'executada' and r.decided_at = now()
  )
$$;
revoke all on function app_private.erasure_running(uuid) from public, anon, authenticated;

create or replace function app_private.guard_surgery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_patient public.patients;
  v_year int;
  v_number int;
begin
  -- Anonimização (exclusão definitiva da paciente): só estes campos mudam.
  if tg_op = 'UPDATE' and old.anonymized_at is null and new.anonymized_at is not null then
    if old.status <> 'realizada' or not app_private.erasure_running(old.patient_id)
       or (to_jsonb(new) - array['patient_id', 'patient_insurance_id', 'admin_notes', 'performed_note',
                                 'anonymized_at', 'anonymized_insurance', 'updated_at'])
          <> (to_jsonb(old) - array['patient_id', 'patient_insurance_id', 'admin_notes', 'performed_note',
                                    'anonymized_at', 'anonymized_insurance', 'updated_at']) then
      raise exception 'Não é permitido anonimizar esta cirurgia' using errcode = 'P0001';
    end if;
    new.patient_id := null;
    new.patient_insurance_id := null;
    new.admin_notes := null;
    new.performed_note := null;
    return new;
  end if;
  if tg_op = 'UPDATE' and (old.anonymized_at is not null or new.anonymized_at is not null
                           or new.anonymized_insurance is distinct from old.anonymized_insurance) then
    raise exception 'Cirurgia anonimizada não pode ser alterada' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    new.anonymized_at := null;
    new.anonymized_insurance := null;
  end if;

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
    if new.organization_id <> old.organization_id or new.code <> old.code
       or new.patient_id is distinct from old.patient_id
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

-- O histórico é só inserção, exceto na anonimização: aí as notas livres e os
-- valores de observações, nota da realização e convênio saem do histórico.
create function app_private.surgery_events_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and exists (select 1 from public.surgeries s where s.id = old.surgery_id and s.anonymized_at = now())
     and (to_jsonb(new) - 'changes' - 'note') = (to_jsonb(old) - 'changes' - 'note') then
    return new;
  end if;
  raise exception 'O histórico da cirurgia é somente inserção';
end $$;

drop trigger surgery_events_no_update on public.surgery_events;
create trigger surgery_events_no_update before update on public.surgery_events
  for each row execute function app_private.surgery_events_append_only();

-- Registro da anonimização no histórico (em vez do diff de campos).
create or replace function app_private.log_surgery_event() returns trigger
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
  if tg_op = 'UPDATE' and old.anonymized_at is null and new.anonymized_at is not null then
    update public.surgery_events e
       set note = null,
           changes = coalesce((
             select jsonb_agg(case when c ->> 'field' in ('admin_notes', 'performed_note', 'insurance')
                                   then jsonb_build_object('field', c ->> 'field', 'old', null, 'new', null)
                                   else c end
                              order by ord)
             from jsonb_array_elements(e.changes) with ordinality as x(c, ord)
           ), '[]'::jsonb)
     where e.surgery_id = new.id;
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
    values (new.organization_id, new.id, auth.uid(), 'anonimizada', '[]'::jsonb,
            'Paciente excluída a pedido da titular (LGPD). Dados da paciente removidos.');
    return null;
  end if;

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

-- Exclusão: apaga cirurgias não realizadas, anonimiza as realizadas e só
-- depois apaga a paciente e os convênios.
create or replace function public.decide_patient_erasure(p_request uuid, p_execute boolean, p_note text) returns boolean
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
    delete from public.surgeries where patient_id = v_req.patient_id and status <> 'realizada';
    update public.surgeries s
       set anonymized_at = now(),
           anonymized_insurance = app_private.insurance_label(s.patient_insurance_id)
     where s.patient_id = v_req.patient_id and s.status = 'realizada';
    delete from public.patients where id = v_req.patient_id;
  end if;
  return true;
end $$;

revoke all on function public.decide_patient_erasure(uuid, boolean, text) from public, anon;
grant execute on function public.decide_patient_erasure(uuid, boolean, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Laparoscopia robótica na amostra de Ginecologia (códigos a confirmar)
-- -----------------------------------------------------------------------------
insert into public.procedures (catalog_id, description, specialty_id)
select c.id, p.description, (select id from public.specialties where name = 'Ginecologia e Obstetrícia')
from public.procedure_catalogs c
cross join (values
  ('Histerectomia total por laparoscopia robótica'),
  ('Tratamento de endometriose por laparoscopia robótica')
) as p(description)
where c.source = 'amostra' and c.version = 'amostra-2026-11'
on conflict do nothing;
