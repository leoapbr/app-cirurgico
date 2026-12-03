-- =============================================================================
-- Fatia I: financeiro (PRD módulos 12 e 13)
--
--   * Conta de faturamento por cirurgia realizada (nasce ao marcar realizada):
--     valor previsto, valor faturado, data, operadora, protocolo e notas.
--   * Recebimentos com data, valor e divergência.
--   * Glosas com motivo, valor e recurso (protocolo, datas, valor recuperado).
--   * Situação calculada: a faturar, faturado, em análise, pago parcialmente,
--     pago, glosado e em recurso.
--   * Regras de honorários: percentual ou valor fixo por profissional, função
--     ou procedimento, por médico responsável (equipe) ou para a organização,
--     com vigência. Valores previstos (sobre o faturado) e distribuíveis (sobre
--     o recebido), e registro do que foi pago a cada profissional.
--   * Nada de transferência bancária: só registro, com histórico e auditoria.
--
-- Quem mexe: as mesmas pessoas da cirurgia (médico e secretária "operar").
-- Regras: o médico para as próprias cirurgias; admin (com MFA) para todas.
-- Relatórios: números agregados; admin vê só números, sem pacientes.
--
-- Roda depois de 20261205000100 (fatia H).
-- =============================================================================

create type public.billing_status as enum ('a_faturar', 'faturado', 'em_analise', 'pago_parcial', 'pago', 'glosado', 'em_recurso');
create type public.glosa_status as enum ('aberta', 'em_recurso', 'revertida', 'aceita');

-- -----------------------------------------------------------------------------
-- Conta da cirurgia
-- -----------------------------------------------------------------------------
create table public.surgery_billings (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  surgery_id       uuid not null unique references public.surgeries (id) on delete cascade,
  payer_id         uuid references public.payers (id) on delete set null,
  -- "Operadora · Plano" no momento em que a conta nasceu, ou "Particular".
  payer_label      text not null,
  expected_amount  numeric(12, 2) check (expected_amount is null or expected_amount >= 0),
  billed_amount    numeric(12, 2) check (billed_amount is null or billed_amount >= 0),
  billed_on        date,
  protocol         text check (protocol is null or char_length(protocol) between 1 and 60),
  in_analysis      boolean not null default false,
  notes            text check (notes is null or char_length(notes) <= 1000),
  status           public.billing_status not null default 'a_faturar',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check ((billed_amount is null) = (billed_on is null))
);
create index surgery_billings_org_status_idx on public.surgery_billings (organization_id, status);
create index surgery_billings_payer_idx on public.surgery_billings (payer_id);
create trigger surgery_billings_updated_at before update on public.surgery_billings
  for each row execute function app_private.set_updated_at();

create table public.billing_payments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  billing_id       uuid not null references public.surgery_billings (id) on delete cascade,
  surgery_id       uuid not null references public.surgeries (id) on delete cascade,
  received_on      date not null,
  amount           numeric(12, 2) not null check (amount > 0),
  note             text check (note is null or char_length(note) <= 500),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now()
);
create index billing_payments_billing_idx on public.billing_payments (billing_id, received_on);
create index billing_payments_org_idx on public.billing_payments (organization_id);
create index billing_payments_surgery_idx on public.billing_payments (surgery_id);
create index billing_payments_created_by_idx on public.billing_payments (created_by);

create table public.billing_glosas (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  billing_id        uuid not null references public.surgery_billings (id) on delete cascade,
  surgery_id        uuid not null references public.surgeries (id) on delete cascade,
  amount            numeric(12, 2) not null check (amount > 0),
  reason            text not null check (char_length(btrim(reason)) between 3 and 300),
  status            public.glosa_status not null default 'aberta',
  appeal_protocol   text check (appeal_protocol is null or char_length(appeal_protocol) between 1 and 60),
  appealed_on       date,
  resolved_on       date,
  recovered_amount  numeric(12, 2) check (recovered_amount is null or recovered_amount >= 0),
  notes             text check (notes is null or char_length(notes) <= 500),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (status not in ('em_recurso', 'revertida') or appealed_on is not null),
  check (status not in ('revertida', 'aceita') or resolved_on is not null),
  check (status = 'revertida' or recovered_amount is null),
  check (recovered_amount is null or recovered_amount <= amount)
);
create index billing_glosas_billing_idx on public.billing_glosas (billing_id);
create index billing_glosas_org_idx on public.billing_glosas (organization_id, status);
create index billing_glosas_surgery_idx on public.billing_glosas (surgery_id);
create index billing_glosas_created_by_idx on public.billing_glosas (created_by);
create trigger billing_glosas_updated_at before update on public.billing_glosas
  for each row execute function app_private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Honorários
-- -----------------------------------------------------------------------------
create table public.honorarium_rules (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  -- Equipe de um médico responsável; nulo = vale para a organização toda.
  doctor_id        uuid references public.profiles (id) on delete cascade,
  role             public.team_role,
  professional_id  uuid references public.professionals (id) on delete cascade,
  procedure_id     uuid references public.procedures (id) on delete cascade,
  kind             text not null check (kind in ('percentual', 'fixo')),
  value            numeric(12, 2) not null check (value > 0),
  valid_from       date not null default current_date,
  valid_to         date,
  active           boolean not null default true,
  note             text check (note is null or char_length(note) <= 300),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (kind <> 'percentual' or value <= 100),
  check (valid_to is null or valid_to >= valid_from),
  check (role is not null or professional_id is not null)
);
create index honorarium_rules_org_idx on public.honorarium_rules (organization_id, active);
create index honorarium_rules_doctor_idx on public.honorarium_rules (doctor_id);
create index honorarium_rules_professional_idx on public.honorarium_rules (professional_id);
create index honorarium_rules_procedure_idx on public.honorarium_rules (procedure_id);
create index honorarium_rules_created_by_idx on public.honorarium_rules (created_by);
create trigger honorarium_rules_updated_at before update on public.honorarium_rules
  for each row execute function app_private.set_updated_at();

create table public.honorarium_payouts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  billing_id       uuid not null references public.surgery_billings (id) on delete cascade,
  surgery_id       uuid not null references public.surgeries (id) on delete cascade,
  professional_id  uuid not null references public.professionals (id) on delete cascade,
  paid_on          date not null,
  amount           numeric(12, 2) not null check (amount > 0),
  note             text check (note is null or char_length(note) <= 300),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now()
);
create index honorarium_payouts_billing_idx on public.honorarium_payouts (billing_id, professional_id);
create index honorarium_payouts_org_idx on public.honorarium_payouts (organization_id);
create index honorarium_payouts_surgery_idx on public.honorarium_payouts (surgery_id);
create index honorarium_payouts_professional_idx on public.honorarium_payouts (professional_id);
create index honorarium_payouts_created_by_idx on public.honorarium_payouts (created_by);

-- -----------------------------------------------------------------------------
-- Cálculos
-- -----------------------------------------------------------------------------

-- Totais da conta: recebido, glosa em aberto (aberta ou em recurso), glosa
-- perdida (aceita, ou a parte não recuperada da revertida), devido e pendente.
create function app_private.billing_totals(p_billing uuid)
returns table (received numeric, glosa_open numeric, glosa_lost numeric, owed numeric, pending numeric)
language sql stable security definer set search_path = '' as $$
  with b as (select * from public.surgery_billings where id = p_billing),
  pay as (select coalesce(sum(amount), 0) as v from public.billing_payments where billing_id = p_billing),
  g as (
    select coalesce(sum(amount) filter (where status in ('aberta', 'em_recurso')), 0) as open,
           coalesce(sum(case when status = 'aceita' then amount
                             when status = 'revertida' then amount - coalesce(recovered_amount, 0) else 0 end), 0) as lost
    from public.billing_glosas where billing_id = p_billing
  )
  select pay.v, g.open, g.lost,
         greatest(coalesce(b.billed_amount, 0) - g.lost, 0),
         greatest(coalesce(b.billed_amount, 0) - g.lost - pay.v, 0)
  from b, pay, g
$$;

-- Calculada com os valores novos da própria conta (no gatilho, antes de gravar).
create function app_private.compute_billing_status(p_b public.surgery_billings) returns public.billing_status
language plpgsql stable security definer set search_path = '' as $$
declare
  v_received numeric;
  v_lost numeric;
  v_appeal boolean;
  v_open boolean;
begin
  if p_b.billed_on is null then
    return 'a_faturar';
  end if;
  select coalesce(sum(amount), 0) into v_received from public.billing_payments where billing_id = p_b.id;
  select bool_or(status = 'em_recurso'), bool_or(status = 'aberta'),
         coalesce(sum(case when status = 'aceita' then amount
                           when status = 'revertida' then amount - coalesce(recovered_amount, 0) else 0 end), 0)
    into v_appeal, v_open, v_lost
    from public.billing_glosas where billing_id = p_b.id;
  if coalesce(v_appeal, false) then
    return 'em_recurso';
  end if;
  if coalesce(v_open, false) then
    return 'glosado';
  end if;
  if v_received > 0 and v_received >= greatest(p_b.billed_amount - coalesce(v_lost, 0), 0) then
    return 'pago';
  end if;
  if v_received > 0 then
    return 'pago_parcial';
  end if;
  return case when p_b.in_analysis then 'em_analise' else 'faturado' end;
end $$;

-- Regra que vale para um membro da equipe: a mais específica (profissional >
-- procedimento > função > médico), depois a de vigência mais recente.
create function app_private.honorarium_rule_for(p_s public.surgeries, p_professional uuid, p_role public.team_role)
returns public.honorarium_rules
language sql stable security definer set search_path = '' as $$
  select r.*
  from public.honorarium_rules r
  where r.organization_id = p_s.organization_id and r.active
    and (r.doctor_id is null or r.doctor_id = p_s.responsible_doctor_id)
    and (r.professional_id is null or r.professional_id = p_professional)
    and (r.role is null or r.role = p_role)
    and (r.procedure_id is null
         or exists (select 1 from public.surgery_procedures sp where sp.surgery_id = p_s.id and sp.procedure_id = r.procedure_id))
    and r.valid_from <= (coalesce(p_s.performed_at, now()) at time zone 'America/Sao_Paulo')::date
    and (r.valid_to is null or r.valid_to >= (coalesce(p_s.performed_at, now()) at time zone 'America/Sao_Paulo')::date)
  order by (r.professional_id is not null)::int * 8 + (r.procedure_id is not null)::int * 4
         + (r.role is not null)::int * 2 + (r.doctor_id is not null)::int desc,
           r.valid_from desc, r.created_at desc
  limit 1
$$;

-- Honorários da cirurgia por profissional da equipe confirmada (sem checar acesso).
create function app_private.honorarium_rows(p_surgery uuid)
returns table (professional_id uuid, professional_name text, role public.team_role, rule_id uuid, kind text, value numeric,
               expected numeric, distributable numeric, paid numeric, pending numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_b public.surgery_billings;
  v_t record;
  m record;
  r public.honorarium_rules;
  v_base numeric;
  v_exp numeric;
  v_dist numeric;
  v_paid numeric;
begin
  select * into v_s from public.surgeries where id = p_surgery;
  select * into v_b from public.surgery_billings where surgery_id = p_surgery;
  if v_b.id is null then
    return;
  end if;
  select * into v_t from app_private.billing_totals(v_b.id);
  v_base := coalesce(v_b.billed_amount, v_b.expected_amount, 0);
  for m in
    select t.professional_id, p.full_name, t.role
    from public.surgery_team t join public.professionals p on p.id = t.professional_id
    where t.surgery_id = p_surgery and t.status = 'aceito'
    union
    -- Quem já recebeu, mesmo que tenha saído da equipe.
    select o.professional_id, p.full_name, null::public.team_role
    from public.honorarium_payouts o join public.professionals p on p.id = o.professional_id
    where o.billing_id = v_b.id
      and not exists (select 1 from public.surgery_team t where t.surgery_id = p_surgery and t.status = 'aceito'
                      and t.professional_id = o.professional_id)
    order by 3 nulls last, 2
  loop
    r := case when m.role is null then null else app_private.honorarium_rule_for(v_s, m.professional_id, m.role) end;
    if r.id is null then
      v_exp := 0;
      v_dist := 0;
    elsif r.kind = 'percentual' then
      v_exp := round(v_base * r.value / 100, 2);
      v_dist := round(coalesce(v_t.received, 0) * r.value / 100, 2);
    else
      v_exp := r.value;
      v_dist := case when coalesce(v_t.owed, 0) > 0 then round(r.value * least(1, v_t.received / v_t.owed), 2) else 0 end;
    end if;
    select coalesce(sum(o.amount), 0) into v_paid from public.honorarium_payouts o
     where o.billing_id = v_b.id and o.professional_id = m.professional_id;
    professional_id := m.professional_id;
    professional_name := m.full_name;
    role := m.role;
    rule_id := r.id;
    kind := r.kind;
    value := r.value;
    expected := round(v_exp, 2);
    distributable := round(v_dist, 2);
    paid := round(v_paid, 2);
    pending := round(greatest(v_dist - v_paid, 0), 2);
    return next;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Guardas e histórico
-- -----------------------------------------------------------------------------
create function app_private.guard_billing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.organization_id <> old.organization_id or new.surgery_id <> old.surgery_id
                           or new.payer_id is distinct from old.payer_id and auth.uid() is not null
                           or new.payer_label <> old.payer_label and auth.uid() is not null) then
    raise exception 'A conta não pode mudar de cirurgia nem de convênio' using errcode = 'P0001';
  end if;
  new.protocol := nullif(btrim(coalesce(new.protocol, '')), '');
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');
  if new.billed_on is not null and new.billed_on > app_private.today_sp() then
    raise exception 'A data do faturamento não pode estar no futuro' using errcode = 'P0001';
  end if;
  if (new.billed_amount is null) <> (new.billed_on is null) then
    raise exception 'Informe o valor faturado e a data do faturamento juntos' using errcode = 'P0001';
  end if;
  if new.billed_on is null then
    new.in_analysis := false;
  end if;
  new.status := app_private.compute_billing_status(new);
  return new;
end $$;
create trigger surgery_billings_guard before insert or update on public.surgery_billings
  for each row execute function app_private.guard_billing();
create trigger surgery_billings_audit after insert or update or delete on public.surgery_billings
  for each row execute function app_private.audit_row();

create function app_private.log_billing() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_changes jsonb := '[]'::jsonb;
  f text;
begin
  if tg_op = 'INSERT' then
    return null;
  end if;
  foreach f in array array['expected_amount', 'billed_amount', 'billed_on', 'protocol', 'in_analysis', 'status'] loop
    if (to_jsonb(new) -> f) is distinct from (to_jsonb(old) -> f) then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'billing_' || f, 'old', to_jsonb(old) -> f, 'new', to_jsonb(new) -> f));
    end if;
  end loop;
  if jsonb_array_length(v_changes) > 0 then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes)
    values (new.organization_id, new.surgery_id, auth.uid(), 'faturamento', v_changes);
  end if;
  return null;
end $$;
create trigger surgery_billings_events after update on public.surgery_billings
  for each row execute function app_private.log_billing();

-- Filhos (recebimento, glosa, pagamento de honorário): organização e cirurgia
-- vêm da conta; datas no passado; quem registrou.
create function app_private.guard_billing_child() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_b public.surgery_billings;
begin
  select * into v_b from public.surgery_billings where id = new.billing_id;
  if v_b.id is null then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.billing_id <> old.billing_id or new.surgery_id <> old.surgery_id
       or new.created_by is distinct from old.created_by then
      raise exception 'O registro não pode mudar de conta' using errcode = 'P0001';
    end if;
  else
    new.organization_id := v_b.organization_id;
    new.surgery_id := v_b.surgery_id;
    new.created_by := coalesce(auth.uid(), new.created_by);
  end if;
  if tg_table_name = 'billing_payments' then
    new.note := nullif(btrim(coalesce(new.note, '')), '');
    if new.received_on > app_private.today_sp() then
      raise exception 'A data do recebimento não pode estar no futuro' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'honorarium_payouts' then
    new.note := nullif(btrim(coalesce(new.note, '')), '');
    if new.paid_on > app_private.today_sp() then
      raise exception 'A data do pagamento não pode estar no futuro' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.surgery_team t where t.surgery_id = new.surgery_id and t.professional_id = new.professional_id
                   and t.status = 'aceito') then
      raise exception 'O profissional não está na equipe confirmada desta cirurgia' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger billing_payments_guard before insert or update on public.billing_payments
  for each row execute function app_private.guard_billing_child();
create trigger honorarium_payouts_guard before insert or update on public.honorarium_payouts
  for each row execute function app_private.guard_billing_child();

create function app_private.guard_glosa() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_b public.surgery_billings;
begin
  select * into v_b from public.surgery_billings where id = new.billing_id;
  if v_b.id is null then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.billing_id <> old.billing_id or new.surgery_id <> old.surgery_id
       or new.created_by is distinct from old.created_by or new.amount <> old.amount then
      raise exception 'Glosa não pode mudar de conta nem de valor: registre outra' using errcode = 'P0001';
    end if;
    if new.status <> old.status and not (
         (old.status = 'aberta' and new.status in ('em_recurso', 'aceita'))
      or (old.status = 'em_recurso' and new.status in ('revertida', 'aceita'))
    ) then
      raise exception 'Mudança de situação da glosa inválida' using errcode = 'P0001';
    end if;
  else
    if v_b.billed_on is null then
      raise exception 'Registre o faturamento antes da glosa' using errcode = 'P0001';
    end if;
    new.organization_id := v_b.organization_id;
    new.surgery_id := v_b.surgery_id;
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.status := 'aberta';
    if new.amount > v_b.billed_amount then
      raise exception 'A glosa não pode passar do valor faturado' using errcode = 'P0001';
    end if;
  end if;
  new.reason := btrim(regexp_replace(new.reason, '\s+', ' ', 'g'));
  new.appeal_protocol := nullif(btrim(coalesce(new.appeal_protocol, '')), '');
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');
  if new.status = 'em_recurso' and new.appealed_on is null then
    raise exception 'Informe a data do recurso' using errcode = 'P0001';
  end if;
  if new.status in ('revertida', 'aceita') and new.resolved_on is null then
    new.resolved_on := app_private.today_sp();
  end if;
  if new.status = 'revertida' then
    new.recovered_amount := coalesce(new.recovered_amount, new.amount);
  else
    new.recovered_amount := null;
  end if;
  if greatest(new.appealed_on, new.resolved_on) > app_private.today_sp() then
    raise exception 'As datas da glosa não podem estar no futuro' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger billing_glosas_guard before insert or update on public.billing_glosas
  for each row execute function app_private.guard_glosa();

-- Mudou recebimento ou glosa: recalcula a situação da conta e registra.
create function app_private.after_billing_child() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
  v_kind text;
  v_note text;
begin
  v_row := case when tg_op = 'DELETE' then old else new end;
  update public.surgery_billings set updated_at = now() where id = v_row.billing_id;
  if tg_table_name = 'billing_payments' then
    v_kind := case tg_op when 'INSERT' then 'recebimento_registrado' else 'recebimento_removido' end;
    v_note := 'R$ ' || to_char(v_row.amount, 'FM999G999G990D00') || ' em ' || to_char(v_row.received_on, 'DD/MM/YYYY');
  elsif tg_table_name = 'billing_glosas' then
    if tg_op = 'UPDATE' and new.status = old.status then
      return null;
    end if;
    v_kind := case tg_op when 'INSERT' then 'glosa_registrada' else 'glosa_atualizada' end;
    v_note := 'R$ ' || to_char(v_row.amount, 'FM999G999G990D00') || ' · ' || v_row.reason
              || case when tg_op = 'UPDATE' then ' · ' || new.status::text else '' end;
  else
    v_kind := case tg_op when 'INSERT' then 'honorario_pago' else 'honorario_removido' end;
    v_note := (select full_name from public.professionals where id = v_row.professional_id)
              || ' · R$ ' || to_char(v_row.amount, 'FM999G999G990D00');
  end if;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, note)
  values (v_row.organization_id, v_row.surgery_id, auth.uid(), v_kind, left(v_note, 500));
  return null;
end $$;
create trigger billing_payments_after after insert or delete on public.billing_payments
  for each row execute function app_private.after_billing_child();
create trigger billing_glosas_after after insert or update on public.billing_glosas
  for each row execute function app_private.after_billing_child();
create trigger honorarium_payouts_after after insert or delete on public.honorarium_payouts
  for each row execute function app_private.after_billing_child();
create trigger billing_payments_audit after insert or update or delete on public.billing_payments
  for each row execute function app_private.audit_row();
create trigger billing_glosas_audit after insert or update or delete on public.billing_glosas
  for each row execute function app_private.audit_row();
create trigger honorarium_payouts_audit after insert or update or delete on public.honorarium_payouts
  for each row execute function app_private.audit_row();

create function app_private.guard_honorarium_rule() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.organization_id <> old.organization_id or new.created_by is distinct from old.created_by) then
    raise exception 'Regra não pode mudar de organização' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  end if;
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  if new.doctor_id is not null and not exists (
       select 1 from public.memberships m where m.organization_id = new.organization_id and m.user_id = new.doctor_id
         and 'medico' = any (m.roles)) then
    raise exception 'O médico precisa ser da organização' using errcode = 'P0001';
  end if;
  if new.professional_id is not null and not exists (
       select 1 from public.professionals p where p.id = new.professional_id and p.organization_id = new.organization_id) then
    raise exception 'Profissional não encontrado' using errcode = 'P0001';
  end if;
  if new.procedure_id is not null and not exists (
       select 1 from public.procedures p where p.id = new.procedure_id
         and (p.organization_id is null or p.organization_id = new.organization_id)) then
    raise exception 'Procedimento não encontrado' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger honorarium_rules_guard before insert or update on public.honorarium_rules
  for each row execute function app_private.guard_honorarium_rule();
create trigger honorarium_rules_audit after insert or update or delete on public.honorarium_rules
  for each row execute function app_private.audit_row();

-- Quem configura regra: admin (com MFA) qualquer uma; médico só a da própria equipe.
create function app_private.can_manage_honorarium_rule(p_org uuid, p_doctor uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_org_admin(p_org)
      or (p_doctor = auth.uid() and app_private.has_role(p_org, 'medico'))
$$;

-- Quem lê: membros veem as regras da organização toda; as de uma equipe, só
-- o médico, as secretárias delegadas dele e o admin.
create function app_private.can_read_honorarium_rule(p_org uuid, p_doctor uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_member(p_org)
     and (p_doctor is null or p_doctor = auth.uid() or app_private.is_org_admin(p_org)
          or app_private.has_delegation(p_org, p_doctor))
$$;

-- -----------------------------------------------------------------------------
-- A conta nasce quando a cirurgia é realizada
-- -----------------------------------------------------------------------------
create function app_private.open_billing(p_surgery uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_payer uuid;
  v_label text;
  v_id uuid;
begin
  select * into v_s from public.surgeries where id = p_surgery;
  if v_s.id is null or v_s.status <> 'realizada' then
    return null;
  end if;
  select py.id, py.name || ' · ' || pp.name into v_payer, v_label
  from public.patient_insurances i
  join public.payer_plans pp on pp.id = i.payer_plan_id
  join public.payers py on py.id = pp.payer_id
  where i.id = v_s.patient_insurance_id;
  insert into public.surgery_billings (organization_id, surgery_id, payer_id, payer_label)
  values (v_s.organization_id, v_s.id, v_payer, coalesce(v_label, v_s.anonymized_insurance, 'Particular'))
  on conflict (surgery_id) do nothing
  returning id into v_id;
  return v_id;
end $$;

create function app_private.billing_on_performed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'realizada' and old.status is distinct from new.status then
    perform app_private.open_billing(new.id);
  end if;
  return null;
end $$;
create trigger surgeries_billing_on_performed after update of status on public.surgeries
  for each row execute function app_private.billing_on_performed();

-- -----------------------------------------------------------------------------
-- Funções públicas
-- -----------------------------------------------------------------------------

-- Conta da cirurgia com os totais (aba Faturamento).
create function public.surgery_billing(p_surgery uuid)
returns table (id uuid, payer_label text, expected_amount numeric, billed_amount numeric, billed_on date, protocol text,
               in_analysis boolean, notes text, status public.billing_status,
               received numeric, glosa_open numeric, glosa_lost numeric, owed numeric, pending numeric)
language sql stable security definer set search_path = '' as $$
  select b.id, b.payer_label, b.expected_amount, b.billed_amount, b.billed_on, b.protocol, b.in_analysis, b.notes, b.status,
         t.received, t.glosa_open, t.glosa_lost, t.owed, t.pending
  from public.surgery_billings b
  cross join lateral app_private.billing_totals(b.id) t
  where b.surgery_id = p_surgery and app_private.can_access_surgery(p_surgery, false)
$$;

create function public.surgery_honorariums(p_surgery uuid)
returns table (professional_id uuid, professional_name text, role public.team_role, rule_id uuid, kind text, value numeric,
               expected numeric, distributable numeric, paid numeric, pending numeric)
language sql stable security definer set search_path = '' as $$
  select h.* from app_private.honorarium_rows(p_surgery) h
  where app_private.can_access_surgery(p_surgery, false)
$$;

-- Cirurgias do relatório: da organização, realizadas no período, que a pessoa
-- acompanha (admin com MFA: todas, só números).
create function app_private.finance_scope(p_org uuid, p_from date, p_to date, p_doctor uuid, p_payer uuid)
returns table (surgery_id uuid, billing_id uuid, doctor_id uuid, payer_id uuid, payer_label text, performed_on date)
language sql stable security definer set search_path = '' as $$
  select s.id, b.id, s.responsible_doctor_id, b.payer_id, b.payer_label,
         (s.performed_at at time zone 'America/Sao_Paulo')::date
  from public.surgeries s
  join public.surgery_billings b on b.surgery_id = s.id
  where s.organization_id = p_org and s.status = 'realizada'
    and app_private.is_member(p_org)
    and (app_private.is_org_admin(p_org) or app_private.can_access_surgery(s.id, false))
    and (p_doctor is null or s.responsible_doctor_id = p_doctor)
    and (p_payer is null or b.payer_id = p_payer)
    and (p_from is null or (s.performed_at at time zone 'America/Sao_Paulo')::date >= p_from)
    and (p_to is null or (s.performed_at at time zone 'America/Sao_Paulo')::date <= p_to)
$$;

-- Painel financeiro: totais do período.
create function public.finance_summary(p_org uuid, p_from date default null, p_to date default null,
                                       p_doctor uuid default null, p_payer uuid default null)
returns table (
  contas int,
  a_faturar int, a_faturar_previsto numeric,
  faturado numeric, recebido numeric, pendente numeric,
  glosado numeric, em_recurso numeric, glosa_perdida numeric, recuperado numeric,
  honorarios_previstos numeric, honorarios_distribuiveis numeric, honorarios_pagos numeric
)
language sql stable security definer set search_path = '' as $$
  with sc as (select * from app_private.finance_scope(p_org, p_from, p_to, p_doctor, p_payer)),
  b as (select bl.*, t.* from sc join public.surgery_billings bl on bl.id = sc.billing_id
        cross join lateral app_private.billing_totals(bl.id) t),
  h as (select hr.* from sc cross join lateral app_private.honorarium_rows(sc.surgery_id) hr)
  select
    (select count(*) from b)::int,
    (select count(*) from b where status = 'a_faturar')::int,
    (select coalesce(sum(expected_amount), 0) from b where status = 'a_faturar'),
    (select coalesce(sum(billed_amount), 0) from b),
    (select coalesce(sum(received), 0) from b),
    (select coalesce(sum(pending), 0) from b),
    (select coalesce(sum(g.amount), 0) from public.billing_glosas g join sc on sc.billing_id = g.billing_id where g.status = 'aberta'),
    (select coalesce(sum(g.amount), 0) from public.billing_glosas g join sc on sc.billing_id = g.billing_id where g.status = 'em_recurso'),
    (select coalesce(sum(glosa_lost), 0) from b),
    (select coalesce(sum(g.recovered_amount), 0) from public.billing_glosas g join sc on sc.billing_id = g.billing_id where g.status = 'revertida'),
    (select coalesce(sum(expected), 0) from h),
    (select coalesce(sum(distributable), 0) from h),
    (select coalesce(sum(paid), 0) from h)
  where app_private.is_member(p_org)
$$;

-- Relatório agrupado por convênio, médico responsável ou mês.
create function public.finance_breakdown(p_org uuid, p_group text, p_from date default null, p_to date default null,
                                         p_doctor uuid default null, p_payer uuid default null)
returns table (group_key text, group_label text, contas int, faturado numeric, recebido numeric, glosado numeric, pendente numeric)
language sql stable security definer set search_path = '' as $$
  with sc as (select * from app_private.finance_scope(p_org, p_from, p_to, p_doctor, p_payer)),
  b as (
    select sc.*, bl.billed_amount, t.received, t.glosa_open, t.pending
    from sc join public.surgery_billings bl on bl.id = sc.billing_id
    cross join lateral app_private.billing_totals(bl.id) t
  )
  select k.key, k.label, count(*)::int, coalesce(sum(b.billed_amount), 0), coalesce(sum(b.received), 0),
         coalesce(sum(b.glosa_open), 0), coalesce(sum(b.pending), 0)
  from b
  cross join lateral (
    select case p_group
             when 'convenio' then coalesce(b.payer_id::text, 'particular')
             when 'medico' then b.doctor_id::text
             else to_char(b.performed_on, 'YYYY-MM') end as key,
           case p_group
             when 'convenio' then case when b.payer_id is null then 'Particular' else split_part(b.payer_label, ' · ', 1) end
             when 'medico' then coalesce((select full_name from public.profiles where id = b.doctor_id), 'Médico')
             else to_char(b.performed_on, 'MM/YYYY') end as label
  ) k
  where p_group in ('convenio', 'medico', 'mes')
  group by k.key, k.label
  order by case when p_group = 'mes' then k.key end desc, sum(b.billed_amount) desc nulls last, k.label
$$;

-- Honorários por profissional no período.
create function public.honorarium_report(p_org uuid, p_from date default null, p_to date default null,
                                         p_doctor uuid default null, p_payer uuid default null)
returns table (professional_id uuid, professional_name text, cirurgias int, previsto numeric, distribuivel numeric,
               pago numeric, pendente numeric, sem_regra int)
language sql stable security definer set search_path = '' as $$
  with sc as (select * from app_private.finance_scope(p_org, p_from, p_to, p_doctor, p_payer)),
  h as (select hr.* from sc cross join lateral app_private.honorarium_rows(sc.surgery_id) hr)
  select professional_id, min(professional_name), count(*)::int, sum(expected), sum(distributable), sum(paid), sum(pending),
         (count(*) filter (where rule_id is null and role is not null))::int
  from h
  group by professional_id
  order by sum(pending) desc, min(professional_name)
$$;

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.surgery_billings   enable row level security;
alter table public.billing_payments   enable row level security;
alter table public.billing_glosas     enable row level security;
alter table public.honorarium_rules   enable row level security;
alter table public.honorarium_payouts enable row level security;
revoke all on public.surgery_billings, public.billing_payments, public.billing_glosas,
              public.honorarium_rules, public.honorarium_payouts from anon, authenticated;

-- Conta: quem acompanha lê; quem opera atualiza. Nasce sozinha e não se apaga.
grant select on public.surgery_billings to authenticated;
grant update (expected_amount, billed_amount, billed_on, protocol, in_analysis, notes) on public.surgery_billings to authenticated;
create policy surgery_billings_select on public.surgery_billings
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy surgery_billings_update on public.surgery_billings
  for update to authenticated
  using (app_private.can_access_surgery(surgery_id, true))
  with check (app_private.can_access_surgery(surgery_id, true));

-- Recebimentos e pagamentos de honorário: lançar e apagar lançamento errado
-- (a auditoria guarda). Glosas: lançar e acompanhar o recurso.
grant select, delete on public.billing_payments, public.honorarium_payouts to authenticated;
grant insert (billing_id, received_on, amount, note) on public.billing_payments to authenticated;
grant insert (billing_id, professional_id, paid_on, amount, note) on public.honorarium_payouts to authenticated;
grant select on public.billing_glosas to authenticated;
grant insert (billing_id, amount, reason, notes) on public.billing_glosas to authenticated;
grant update (status, appeal_protocol, appealed_on, resolved_on, recovered_amount, notes) on public.billing_glosas to authenticated;

create policy billing_payments_select on public.billing_payments
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy billing_payments_insert on public.billing_payments
  for insert to authenticated
  with check (exists (select 1 from public.surgery_billings b where b.id = billing_id and app_private.can_access_surgery(b.surgery_id, true)));
create policy billing_payments_delete on public.billing_payments
  for delete to authenticated using (app_private.can_access_surgery(surgery_id, true));

create policy honorarium_payouts_select on public.honorarium_payouts
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy honorarium_payouts_insert on public.honorarium_payouts
  for insert to authenticated
  with check (exists (select 1 from public.surgery_billings b where b.id = billing_id and app_private.can_access_surgery(b.surgery_id, true)));
create policy honorarium_payouts_delete on public.honorarium_payouts
  for delete to authenticated using (app_private.can_access_surgery(surgery_id, true));

create policy billing_glosas_select on public.billing_glosas
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy billing_glosas_insert on public.billing_glosas
  for insert to authenticated
  with check (exists (select 1 from public.surgery_billings b where b.id = billing_id and app_private.can_access_surgery(b.surgery_id, true)));
create policy billing_glosas_update on public.billing_glosas
  for update to authenticated
  using (app_private.can_access_surgery(surgery_id, true))
  with check (app_private.can_access_surgery(surgery_id, true));

-- Regras de honorários: não se apagam, desativam.
grant select on public.honorarium_rules to authenticated;
grant insert (organization_id, doctor_id, role, professional_id, procedure_id, kind, value, valid_from, valid_to, note)
  on public.honorarium_rules to authenticated;
grant update (role, professional_id, procedure_id, kind, value, valid_from, valid_to, active, note)
  on public.honorarium_rules to authenticated;
create policy honorarium_rules_select on public.honorarium_rules
  for select to authenticated using (app_private.can_read_honorarium_rule(organization_id, doctor_id));
create policy honorarium_rules_insert on public.honorarium_rules
  for insert to authenticated with check (app_private.can_manage_honorarium_rule(organization_id, doctor_id));
create policy honorarium_rules_update on public.honorarium_rules
  for update to authenticated
  using (app_private.can_manage_honorarium_rule(organization_id, doctor_id))
  with check (app_private.can_manage_honorarium_rule(organization_id, doctor_id));

revoke all on function app_private.billing_totals(uuid), app_private.compute_billing_status(public.surgery_billings),
                       app_private.honorarium_rule_for(public.surgeries, uuid, public.team_role),
                       app_private.honorarium_rows(uuid), app_private.guard_billing(), app_private.log_billing(),
                       app_private.guard_billing_child(), app_private.guard_glosa(), app_private.after_billing_child(),
                       app_private.guard_honorarium_rule(), app_private.open_billing(uuid),
                       app_private.billing_on_performed(), app_private.finance_scope(uuid, date, date, uuid, uuid)
  from public, anon, authenticated;
-- Usadas pelas políticas: precisam valer para quem está logado.
revoke all on function app_private.can_manage_honorarium_rule(uuid, uuid), app_private.can_read_honorarium_rule(uuid, uuid)
  from public, anon;
grant execute on function app_private.can_manage_honorarium_rule(uuid, uuid), app_private.can_read_honorarium_rule(uuid, uuid)
  to authenticated;

revoke all on function public.surgery_billing(uuid), public.surgery_honorariums(uuid),
                       public.finance_summary(uuid, date, date, uuid, uuid),
                       public.finance_breakdown(uuid, text, date, date, uuid, uuid),
                       public.honorarium_report(uuid, date, date, uuid, uuid)
  from public, anon;
grant execute on function public.surgery_billing(uuid), public.surgery_honorariums(uuid),
                          public.finance_summary(uuid, date, date, uuid, uuid),
                          public.finance_breakdown(uuid, text, date, date, uuid, uuid),
                          public.honorarium_report(uuid, date, date, uuid, uuid)
  to authenticated;

-- -----------------------------------------------------------------------------
-- Carga: conta para as cirurgias já realizadas
-- -----------------------------------------------------------------------------
select app_private.open_billing(s.id) from public.surgeries s where s.status = 'realizada';
