-- =============================================================================
-- Checklist pré-operatório (PRD módulo 07, último item do MVP 1)
--
-- Modelo por organização (configurado por médico ou admin, decisão S11), com
-- itens que podem valer só para uma especialidade ou um procedimento. Cada
-- cirurgia ganha a sua cópia ao ser agendada (ou antes, por pedido), com
-- responsável e prazo contado em dias antes da cirurgia.
--
-- Três itens se conferem sozinhos pelo que o sistema já sabe: equipe
-- confirmada (fatia E), autorização aprovada (fatia F) e códigos TUSS
-- definidos (todos os procedimentos com código). Os demais são marcados à mão.
-- O checklist só alerta: não bloqueia agendar nem realizar.
--
-- Roda depois de 20261201000100 (fatia F).
-- =============================================================================

create type public.checklist_check as enum ('manual', 'equipe', 'autorizacao', 'tuss');
create type public.checklist_item_status as enum ('aberto', 'feito', 'dispensado');

-- -----------------------------------------------------------------------------
-- Modelo da organização
-- -----------------------------------------------------------------------------
create table public.checklist_template_items (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  check_kind        public.checklist_check not null default 'manual',
  title             text not null check (char_length(btrim(title)) between 3 and 160),
  responsible_role  text not null default 'secretaria' check (responsible_role in ('medico', 'secretaria')),
  due_days_before   int not null default 3 check (due_days_before between 0 and 90),
  position          int not null default 0 check (position between 0 and 999),
  active            boolean not null default true,
  -- Vale só para cirurgias desta especialidade / com este procedimento.
  specialty_id      uuid references public.specialties (id) on delete set null,
  procedure_id      uuid references public.procedures (id) on delete set null,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index checklist_template_items_org_idx on public.checklist_template_items (organization_id, position);
create index checklist_template_items_specialty_idx on public.checklist_template_items (specialty_id);
create index checklist_template_items_procedure_idx on public.checklist_template_items (procedure_id);
create index checklist_template_items_created_by_idx on public.checklist_template_items (created_by);
-- Um item automático de cada tipo por organização.
create unique index checklist_template_items_one_auto
  on public.checklist_template_items (organization_id, check_kind) where check_kind <> 'manual';

create trigger checklist_template_items_updated_at before update on public.checklist_template_items
  for each row execute function app_private.set_updated_at();

create function app_private.guard_checklist_template_item() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.organization_id <> old.organization_id or new.check_kind <> old.check_kind
                           or new.created_by is distinct from old.created_by) then
    raise exception 'Item do modelo não pode mudar de organização ou de tipo' using errcode = 'P0001';
  end if;
  new.title := btrim(regexp_replace(new.title, '\s+', ' ', 'g'));
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  end if;
  if new.procedure_id is not null and (tg_op = 'INSERT' or new.procedure_id is distinct from old.procedure_id)
     and not exists (select 1 from public.procedures p
                     where p.id = new.procedure_id and p.active
                       and (p.organization_id is null or p.organization_id = new.organization_id)) then
    raise exception 'Procedimento não encontrado' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger checklist_template_items_guard before insert or update on public.checklist_template_items
  for each row execute function app_private.guard_checklist_template_item();
create trigger checklist_template_items_audit after insert or update or delete on public.checklist_template_items
  for each row execute function app_private.audit_row();

-- Modelo inicial (itens do PRD módulo 07). A organização ajusta depois.
create function app_private.seed_checklist_template(p_org uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.checklist_template_items (organization_id, check_kind, title, responsible_role, due_days_before, position)
  select p_org, v.kind::public.checklist_check, v.title, v.role, v.days, v.pos
  from (values
    ('tuss',        'Códigos TUSS definidos',                               'medico',     10, 10),
    ('manual',      'Sala e horário confirmados com o hospital',             'secretaria',  7, 20),
    ('autorizacao', 'Autorização do convênio aprovada',                      'secretaria',  5, 30),
    ('equipe',      'Equipe confirmada',                                     'secretaria',  3, 40),
    ('manual',      'Documentos e exames reunidos',                          'secretaria',  3, 50),
    ('manual',      'Orientações pré-operatórias enviadas à paciente',       'secretaria',  3, 60),
    ('manual',      'Paciente comunicada sobre data, horário e local',       'secretaria',  2, 70),
    ('manual',      'Pendências resolvidas',                                 'secretaria',  1, 80)
  ) as v(kind, title, role, days, pos)
  where not exists (select 1 from public.checklist_template_items t where t.organization_id = p_org)
$$;

create function app_private.seed_checklist_on_org() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.seed_checklist_template(new.id);
  return null;
end $$;
create trigger organizations_seed_checklist after insert on public.organizations
  for each row execute function app_private.seed_checklist_on_org();

-- -----------------------------------------------------------------------------
-- Itens de cada cirurgia
-- -----------------------------------------------------------------------------
create table public.surgery_checklist_items (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete cascade,
  surgery_id           uuid not null references public.surgeries (id) on delete cascade,
  template_item_id     uuid references public.checklist_template_items (id) on delete set null,
  check_kind           public.checklist_check not null default 'manual',
  title                text not null check (char_length(btrim(title)) between 3 and 160),
  responsible_role     text not null default 'secretaria' check (responsible_role in ('medico', 'secretaria')),
  responsible_user_id  uuid references public.profiles (id) on delete set null,
  due_days_before      int not null default 3 check (due_days_before between 0 and 90),
  -- Prazo escolhido à mão; sem ele, vale "dias antes" da data da cirurgia.
  due_on               date,
  position             int not null default 0,
  status               public.checklist_item_status not null default 'aberto',
  note                 text check (note is null or char_length(btrim(note)) between 1 and 500),
  done_at              timestamptz,
  done_by              uuid references auth.users (id) on delete set null,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (surgery_id, template_item_id),
  check (status = 'aberto' or done_at is not null),
  check (status <> 'dispensado' or note is not null)
);
create index surgery_checklist_items_surgery_idx on public.surgery_checklist_items (surgery_id, position);
create index surgery_checklist_items_org_idx on public.surgery_checklist_items (organization_id);
create index surgery_checklist_items_template_idx on public.surgery_checklist_items (template_item_id);
create index surgery_checklist_items_responsible_idx on public.surgery_checklist_items (responsible_user_id);
create index surgery_checklist_items_done_by_idx on public.surgery_checklist_items (done_by);
create index surgery_checklist_items_created_by_idx on public.surgery_checklist_items (created_by);

create trigger surgery_checklist_items_updated_at before update on public.surgery_checklist_items
  for each row execute function app_private.set_updated_at();

-- Cirurgia aberta (rascunho ou agendada) aceita mudanças no checklist.
create function app_private.surgery_is_open(p_surgery uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.surgeries where id = p_surgery and status in ('rascunho', 'agendada'))
$$;

create function app_private.guard_surgery_checklist_item() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
begin
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.surgery_id <> old.surgery_id
       or new.template_item_id is distinct from old.template_item_id or new.check_kind <> old.check_kind
       or new.created_by is distinct from old.created_by then
      raise exception 'Item do checklist não pode mudar de cirurgia ou de tipo' using errcode = 'P0001';
    end if;
    -- "set null" do modelo apagado não é mudança do checklist.
    if (to_jsonb(new) - 'template_item_id' - 'updated_at') = (to_jsonb(old) - 'template_item_id' - 'updated_at') then
      return new;
    end if;
  else
    select organization_id into v_org from public.surgeries where id = new.surgery_id;
    new.organization_id := v_org;
    new.created_by := coalesce(auth.uid(), new.created_by);
    if new.template_item_id is null then
      -- Item avulso desta cirurgia: sempre manual, no fim da lista.
      new.check_kind := 'manual';
      new.status := 'aberto';
      new.position := coalesce((select max(position) + 10 from public.surgery_checklist_items
                                where surgery_id = new.surgery_id), 10);
    end if;
  end if;
  if not app_private.surgery_is_open(new.surgery_id) then
    raise exception 'Cirurgia cancelada ou realizada: o checklist fica como estava' using errcode = 'P0001';
  end if;
  new.title := btrim(regexp_replace(new.title, '\s+', ' ', 'g'));
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  if new.check_kind <> 'manual' and new.status = 'feito' then
    raise exception 'Este item se confere sozinho pelo que está registrado na cirurgia' using errcode = 'P0001';
  end if;
  if new.status = 'dispensado' and new.note is null then
    raise exception 'Diga por que o item não se aplica' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'aberto' then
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
create trigger surgery_checklist_items_guard before insert or update on public.surgery_checklist_items
  for each row execute function app_private.guard_surgery_checklist_item();

create function app_private.person_label(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(p.full_name, p.email) from public.profiles p where p.id = p_user
$$;

create function app_private.log_checklist_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_changes jsonb := '[]'::jsonb;
begin
  -- Cópias do modelo (ao agendar) não poluem o histórico, só os avulsos.
  if tg_op = 'INSERT' then
    if new.template_item_id is null and auth.uid() is not null then
      insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
      values (new.organization_id, new.surgery_id, auth.uid(), 'checklist_item_adicionado', '[]'::jsonb, new.title);
    end if;
    return null;
  end if;
  if new.status is distinct from old.status then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'checklist_item_status', 'old', old.status, 'new', new.status));
  end if;
  if new.due_on is distinct from old.due_on then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'checklist_due_on', 'old', old.due_on, 'new', new.due_on));
  end if;
  if new.responsible_user_id is distinct from old.responsible_user_id then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'checklist_responsible',
      'old', app_private.person_label(old.responsible_user_id), 'new', app_private.person_label(new.responsible_user_id)));
  end if;
  if new.note is distinct from old.note and new.status = old.status then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'checklist_note', 'old', null, 'new', 'alterada'));
  end if;
  if jsonb_array_length(v_changes) > 0 then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
    values (new.organization_id, new.surgery_id, auth.uid(), 'checklist_item', v_changes,
            new.title || case when new.status <> 'aberto' and new.note is not null and new.status is distinct from old.status
                              then ' · ' || new.note else '' end);
  end if;
  return null;
end $$;
create trigger surgery_checklist_items_events after insert or update on public.surgery_checklist_items
  for each row execute function app_private.log_checklist_event();

-- Copia para a cirurgia os itens ativos do modelo que valem para ela e ainda
-- não estão lá (idempotente). Responsável do papel "médico" = médico da cirurgia.
create function app_private.fill_surgery_checklist(p_surgery uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_count int;
begin
  select * into v_s from public.surgeries where id = p_surgery;
  if v_s.id is null or v_s.status not in ('rascunho', 'agendada') then
    return 0;
  end if;
  insert into public.surgery_checklist_items (organization_id, surgery_id, template_item_id, check_kind, title,
                                              responsible_role, responsible_user_id, due_days_before, position)
  select v_s.organization_id, v_s.id, t.id, t.check_kind, t.title, t.responsible_role,
         case when t.responsible_role = 'medico' then v_s.responsible_doctor_id end,
         t.due_days_before, t.position
  from public.checklist_template_items t
  where t.organization_id = v_s.organization_id and t.active
    and (t.specialty_id is null or t.specialty_id = v_s.specialty_id)
    and (t.procedure_id is null
         or exists (select 1 from public.surgery_procedures sp where sp.surgery_id = v_s.id and sp.procedure_id = t.procedure_id))
  on conflict (surgery_id, template_item_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Ao agendar, a cirurgia ganha o checklist.
create function app_private.checklist_on_schedule() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'agendada' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    perform app_private.fill_surgery_checklist(new.id);
  end if;
  return null;
end $$;
create trigger surgeries_checklist_on_schedule after insert or update of status on public.surgeries
  for each row execute function app_private.checklist_on_schedule();

-- Procedimento incluído depois: itens do modelo ligados a ele entram também,
-- se a cirurgia já tem checklist.
create function app_private.checklist_on_procedure() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.surgery_checklist_items where surgery_id = new.surgery_id) then
    perform app_private.fill_surgery_checklist(new.surgery_id);
  end if;
  return null;
end $$;
create trigger surgery_procedures_checklist after insert on public.surgery_procedures
  for each row execute function app_private.checklist_on_procedure();

-- Cria o checklist antes de agendar, ou traz itens novos do modelo.
create function public.ensure_surgery_checklist(p_surgery uuid) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.can_access_surgery(p_surgery, true) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  if not app_private.surgery_is_open(p_surgery) then
    raise exception 'Cirurgia cancelada ou realizada não ganha checklist' using errcode = 'P0001';
  end if;
  return app_private.fill_surgery_checklist(p_surgery);
end $$;

-- Itens da cirurgia com o estado efetivo (automáticos calculados agora) e o prazo.
create function public.surgery_checklist(p_surgery uuid)
returns table (
  id uuid,
  check_kind public.checklist_check,
  title text,
  responsible_role text,
  responsible_user_id uuid,
  responsible_name text,
  due_on date,
  due_date date,
  status public.checklist_item_status,
  effective_status public.checklist_item_status,
  note text,
  done_at timestamptz,
  done_by_name text,
  is_custom boolean,
  item_position int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_team text;
  v_auth text;
  v_tuss boolean;
begin
  select * into v_s from public.surgeries s where s.id = p_surgery;
  if v_s.id is null or not app_private.can_access_surgery(v_s.id, false) then
    return;
  end if;
  v_team := public.team_status(v_s);
  v_auth := public.authorization_status(v_s);
  select count(*) > 0 and bool_and(sp.code is not null) into v_tuss
    from public.surgery_procedures sp where sp.surgery_id = v_s.id;
  return query
  select i.id, i.check_kind, i.title, i.responsible_role, i.responsible_user_id,
         app_private.person_label(i.responsible_user_id),
         i.due_on,
         coalesce(i.due_on, (v_s.scheduled_start at time zone 'America/Sao_Paulo')::date - i.due_days_before),
         i.status,
         case
           when i.status = 'dispensado' or i.check_kind = 'manual' then i.status
           when (i.check_kind = 'equipe' and v_team = 'completa')
             or (i.check_kind = 'autorizacao' and v_auth in ('aprovado', 'nao_se_aplica'))
             or (i.check_kind = 'tuss' and v_tuss) then 'feito'::public.checklist_item_status
           else 'aberto'::public.checklist_item_status
         end,
         i.note, i.done_at, app_private.person_label(i.done_by), i.template_item_id is null,
         i.position
  from public.surgery_checklist_items i
  where i.surgery_id = v_s.id
  order by i.position, i.created_at;
end $$;

-- Subestado do checklist (coluna calculada para a API): sem_checklist,
-- em_andamento, atrasado (item aberto com prazo vencido) ou concluido (pronta).
create function public.checklist_status(s public.surgeries) returns text
language sql stable security definer set search_path = '' as $$
  with items as (select * from public.surgery_checklist(s.id))
  select case
    when s.id is null or not app_private.can_access_surgery(s.id, false) then null
    when not exists (select 1 from items) then 'sem_checklist'
    when not exists (select 1 from items where effective_status = 'aberto') then 'concluido'
    when exists (select 1 from items where effective_status = 'aberto' and due_date < app_private.today_sp()) then 'atrasado'
    else 'em_andamento'
  end
$$;

-- Pendências do checklist nas cirurgias que a pessoa acompanha (painel inicial):
-- itens abertos vencidos ou que vencem nos próximos 3 dias.
create function public.checklist_pending(p_org uuid)
returns table (
  surgery_id uuid,
  surgery_code text,
  scheduled_start timestamptz,
  item_id uuid,
  title text,
  due_date date,
  overdue boolean,
  responsible_role text,
  responsible_name text,
  mine boolean
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.code, s.scheduled_start, c.id, c.title, c.due_date, c.due_date < app_private.today_sp(),
         c.responsible_role, c.responsible_name, c.responsible_user_id = auth.uid()
  from public.surgeries s
  cross join lateral public.surgery_checklist(s.id) c
  where s.organization_id = p_org
    and app_private.is_member(p_org)
    and s.status in ('rascunho', 'agendada')
    and app_private.can_access_surgery(s.id, false)
    and c.effective_status = 'aberto'
    and c.due_date <= app_private.today_sp() + 3
  order by c.due_date, s.scheduled_start, c.item_position
  limit 50
$$;

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.checklist_template_items enable row level security;
alter table public.surgery_checklist_items  enable row level security;
revoke all on public.checklist_template_items, public.surgery_checklist_items from anon, authenticated;

-- Modelo: membros leem; médico ou admin (com MFA) configuram (S11). Não se
-- apaga: desativa.
grant select on public.checklist_template_items to authenticated;
grant insert (organization_id, title, responsible_role, due_days_before, position, specialty_id, procedure_id)
  on public.checklist_template_items to authenticated;
grant update (title, responsible_role, due_days_before, position, active, specialty_id, procedure_id)
  on public.checklist_template_items to authenticated;
create policy checklist_template_items_select on public.checklist_template_items
  for select to authenticated using (app_private.is_member(organization_id));
create policy checklist_template_items_insert on public.checklist_template_items
  for insert to authenticated
  with check (app_private.has_role(organization_id, 'medico') or app_private.is_org_admin(organization_id));
create policy checklist_template_items_update on public.checklist_template_items
  for update to authenticated
  using (app_private.has_role(organization_id, 'medico') or app_private.is_org_admin(organization_id))
  with check (app_private.has_role(organization_id, 'medico') or app_private.is_org_admin(organization_id));

-- Itens da cirurgia: as mesmas pessoas da cirurgia (médico e secretária
-- delegada; mudar exige delegação "operar"). Não se apagam: "não se aplica".
grant select on public.surgery_checklist_items to authenticated;
grant insert (surgery_id, title, responsible_role, responsible_user_id, due_days_before, due_on)
  on public.surgery_checklist_items to authenticated;
grant update (status, note, responsible_user_id, due_on) on public.surgery_checklist_items to authenticated;
create policy surgery_checklist_items_select on public.surgery_checklist_items
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy surgery_checklist_items_insert on public.surgery_checklist_items
  for insert to authenticated with check (app_private.can_access_surgery(surgery_id, true));
create policy surgery_checklist_items_update on public.surgery_checklist_items
  for update to authenticated
  using (app_private.can_access_surgery(surgery_id, true))
  with check (app_private.can_access_surgery(surgery_id, true));

revoke all on function app_private.guard_checklist_template_item(), app_private.seed_checklist_template(uuid),
                       app_private.seed_checklist_on_org(), app_private.guard_surgery_checklist_item(),
                       app_private.log_checklist_event(), app_private.fill_surgery_checklist(uuid),
                       app_private.checklist_on_schedule(), app_private.checklist_on_procedure(),
                       app_private.surgery_is_open(uuid), app_private.person_label(uuid)
  from public, anon, authenticated;

revoke all on function public.ensure_surgery_checklist(uuid), public.surgery_checklist(uuid),
                       public.checklist_status(public.surgeries), public.checklist_pending(uuid)
  from public, anon;
grant execute on function public.ensure_surgery_checklist(uuid), public.surgery_checklist(uuid),
                          public.checklist_status(public.surgeries), public.checklist_pending(uuid)
  to authenticated;

-- -----------------------------------------------------------------------------
-- Carga: modelo para as organizações existentes e checklist das agendadas
-- -----------------------------------------------------------------------------
select app_private.seed_checklist_template(o.id) from public.organizations o;
select app_private.fill_surgery_checklist(s.id) from public.surgeries s where s.status = 'agendada';
