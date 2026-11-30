-- =============================================================================
-- Fatia F — Convênios
-- Operadoras reais e planos da organização, autorização do convênio
-- (authorizations + authorization_items, com TUSS solicitado x autorizado),
-- documentos em bucket privado, importação da tabela TUSS da ANS e a
-- conferência dos códigos pela médica.
--
-- Decisões aplicadas (modelo de dados MVP 1 + matriz v0.4 + respostas de 30/11):
--   * Operadoras: Bradesco Saúde, Care Plus e Omint (registro ANS conferido
--     na lista pública da ANS) substituem as fictícias. As fictícias ficam
--     inativas: convênios já cadastrados com elas continuam como estão, mas
--     não entram em cadastros novos. A organização pode cadastrar os próprios
--     planos (e operadoras que faltarem), que só ela vê.
--   * Uma autorização ativa por cirurgia (S7). "Nova solicitação" arquiva a
--     anterior, que vira histórico. Os 8 estados do PRD módulo 06; o registro é
--     manual no MVP 1. "Parcialmente aprovado" é sugerido na tela quando algum
--     item tem quantidade autorizada menor que a solicitada, mas quem grava é a
--     pessoa.
--   * Itens da autorização apontam para os procedimentos da cirurgia, com
--     código e quantidade solicitados ao lado de código e quantidade
--     autorizados.
--   * Quem vê e mexe: as mesmas pessoas da cirurgia (médico responsável e
--     secretária delegada; escrever exige "operar"). A equipe convidada e o
--     admin não veem autorização nem documentos.
--   * Documentos: bucket privado "documentos", caminho
--     <organização>/<cirurgia>/<arquivo>. O acesso ao arquivo segue o acesso à
--     cirurgia, e o download é por URL assinada de curta duração. PDF, JPG ou
--     PNG, até 10 MB.
--   * TUSS: a tabela 22 (procedimentos e eventos em saúde) da ANS entra por
--     importação (app_private.apply_tuss_import). Código que sai da tabela
--     ganha fim de vigência, nunca é apagado. Só aparecem para escolha os
--     códigos vigentes.
--   * Conferência pela médica: o médico da organização marca os códigos TUSS
--     que usa (opcionalmente no lugar de um item da amostra sem código). Os
--     conferidos aparecem primeiro na escolha de procedimentos e o item de
--     amostra substituído sai da lista.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
create type public.authorization_state as enum (
  'nao_solicitado', 'solicitado', 'em_analise', 'pendente',
  'parcialmente_aprovado', 'aprovado', 'negado', 'cancelado'
);
create type public.document_kind as enum ('pedido_medico', 'laudo', 'guia', 'outro');

-- -----------------------------------------------------------------------------
-- Busca sem acento (catálogo TUSS tem milhares de termos)
-- -----------------------------------------------------------------------------
create function app_private.fold(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select lower(translate(coalesce(p, ''),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
    'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'))
$$;
grant execute on function app_private.fold(text) to authenticated;

alter table public.procedures
  add column search_text text generated always as (app_private.fold(coalesce(code, '') || ' ' || description)) stored;

-- Descrições da TUSS passam de 300 caracteres em alguns termos.
alter table public.procedures drop constraint procedures_description_check;
alter table public.procedures add constraint procedures_description_check
  check (char_length(btrim(description)) between 3 and 600);
alter table public.surgery_procedures add constraint surgery_procedures_description_len
  check (char_length(description) <= 600);

-- -----------------------------------------------------------------------------
-- Operadoras e planos: catálogo global + itens da organização
-- -----------------------------------------------------------------------------
alter table public.payers add column organization_id uuid references public.organizations (id) on delete cascade;
alter table public.payers add column created_by uuid references auth.users (id) on delete set null;
alter table public.payers drop constraint payers_name_key;
create unique index payers_unique_name
  on public.payers (coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index payers_org_idx on public.payers (organization_id);
create index payers_created_by_idx on public.payers (created_by);

alter table public.payer_plans add column organization_id uuid references public.organizations (id) on delete cascade;
alter table public.payer_plans add column created_by uuid references auth.users (id) on delete set null;
alter table public.payer_plans drop constraint payer_plans_payer_id_name_key;
create unique index payer_plans_unique_name
  on public.payer_plans (payer_id, coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index payer_plans_org_idx on public.payer_plans (organization_id);
create index payer_plans_created_by_idx on public.payer_plans (created_by);

-- Operadora da organização: organização e autoria fixas; não é fictícia.
create function app_private.guard_payer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name := btrim(new.name);
  new.ans_code := nullif(btrim(coalesce(new.ans_code, '')), '');
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id or new.created_by is distinct from old.created_by
       or new.is_synthetic <> old.is_synthetic then
      raise exception 'Não é permitido mudar a organização da operadora' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if auth.uid() is not null then
    if new.organization_id is null then
      raise exception 'Operadoras do catálogo global só entram por migração' using errcode = '42501';
    end if;
    new.created_by := auth.uid();
    new.is_synthetic := false;
    new.active := true;
  end if;
  return new;
end $$;
create trigger payers_guard before insert or update on public.payers
  for each row execute function app_private.guard_payer();

-- Plano: de operadora global (qualquer organização) ou da própria organização.
create function app_private.guard_payer_plan() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_payer public.payers;
begin
  new.name := btrim(new.name);
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id or new.payer_id <> old.payer_id
       or new.created_by is distinct from old.created_by then
      raise exception 'Para mudar de operadora, cadastre outro plano' using errcode = 'P0001';
    end if;
    return new;
  end if;
  select * into v_payer from public.payers where id = new.payer_id;
  if v_payer.id is null or not v_payer.active
     or (v_payer.organization_id is not null and v_payer.organization_id is distinct from new.organization_id) then
    raise exception 'Operadora inválida' using errcode = 'P0001';
  end if;
  if auth.uid() is not null then
    if new.organization_id is null then
      raise exception 'Planos do catálogo global só entram por migração' using errcode = '42501';
    end if;
    new.created_by := auth.uid();
    new.active := true;
  end if;
  return new;
end $$;
create trigger payer_plans_guard before insert or update on public.payer_plans
  for each row execute function app_private.guard_payer_plan();

create trigger payers_audit after insert or update or delete on public.payers
  for each row execute function app_private.audit_row();
create trigger payer_plans_audit after insert or update or delete on public.payer_plans
  for each row execute function app_private.audit_row();

-- Convênio da paciente: plano ativo e visível para a organização dela.
create or replace function app_private.guard_patient_insurance() returns trigger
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
                 where pp.id = new.payer_plan_id and pp.active and py.active
                   and (pp.organization_id is null or pp.organization_id = v_org)
                   and (py.organization_id is null or py.organization_id = v_org)) then
    raise exception 'Plano inválido' using errcode = 'P0001';
  end if;
  new.organization_id := v_org;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.active := true;
  return new;
end $$;

-- Privilégios e políticas (substituem as de leitura geral da fatia C).
grant insert (organization_id, name, ans_code) on public.payers to authenticated;
grant update (name, ans_code, active) on public.payers to authenticated;
grant insert (organization_id, payer_id, name) on public.payer_plans to authenticated;
grant update (name, active) on public.payer_plans to authenticated;

drop policy payers_select on public.payers;
drop policy payer_plans_select on public.payer_plans;
create policy payers_select on public.payers
  for select to authenticated
  using (organization_id is null or app_private.is_member(organization_id));
create policy payers_insert on public.payers
  for insert to authenticated
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));
create policy payers_update on public.payers
  for update to authenticated
  using (organization_id is not null and app_private.can_manage_catalogs(organization_id))
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));
create policy payer_plans_select on public.payer_plans
  for select to authenticated
  using (organization_id is null or app_private.is_member(organization_id));
create policy payer_plans_insert on public.payer_plans
  for insert to authenticated
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));
create policy payer_plans_update on public.payer_plans
  for update to authenticated
  using (organization_id is not null and app_private.can_manage_catalogs(organization_id))
  with check (organization_id is not null and app_private.can_manage_catalogs(organization_id));

-- -----------------------------------------------------------------------------
-- Autorização do convênio
-- -----------------------------------------------------------------------------
create table public.authorizations (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete cascade,
  surgery_id            uuid not null references public.surgeries (id) on delete cascade,
  patient_insurance_id  uuid references public.patient_insurances (id) on delete set null,
  -- "Operadora · Plano" no momento da solicitação (sem carteirinha).
  payer_label           text not null,
  status                public.authorization_state not null default 'nao_solicitado',
  protocol              text check (protocol is null or char_length(protocol) between 1 and 60),
  password              text check (password is null or char_length(password) between 1 and 60),
  requested_on          date,
  responded_on          date,
  valid_until           date,
  notes                 text check (notes is null or char_length(notes) <= 1000),
  active                boolean not null default true,
  closed_at             timestamptz,
  created_by            uuid references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (responded_on is null or requested_on is null or responded_on >= requested_on),
  check (active or closed_at is not null)
);
create unique index authorizations_one_active on public.authorizations (surgery_id) where active;
create index authorizations_surgery_idx on public.authorizations (surgery_id, created_at desc);
create index authorizations_org_status_idx on public.authorizations (organization_id, status) where active;
create index authorizations_insurance_idx on public.authorizations (patient_insurance_id);
create index authorizations_created_by_idx on public.authorizations (created_by);

create table public.authorization_items (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete cascade,
  surgery_id            uuid not null references public.surgeries (id) on delete cascade,
  authorization_id      uuid not null references public.authorizations (id) on delete cascade,
  surgery_procedure_id  uuid references public.surgery_procedures (id) on delete set null,
  -- Solicitado (cópia do procedimento da cirurgia).
  code                  text,
  description           text not null,
  requested_quantity    int not null check (requested_quantity between 1 and 99),
  -- Autorizado (registrado à mão no MVP 1). Código diferente quando a
  -- operadora troca o código; quantidade 0 = item negado.
  authorized_code       text check (authorized_code is null or authorized_code ~ '^[0-9A-Za-z.-]{2,20}$'),
  authorized_quantity   int check (authorized_quantity between 0 and 99),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (authorization_id, surgery_procedure_id)
);
create index authorization_items_auth_idx on public.authorization_items (authorization_id);
create index authorization_items_surgery_idx on public.authorization_items (surgery_id);
create index authorization_items_org_idx on public.authorization_items (organization_id);
create index authorization_items_procedure_idx on public.authorization_items (surgery_procedure_id);

create trigger authorizations_updated_at before update on public.authorizations
  for each row execute function app_private.set_updated_at();
create trigger authorization_items_updated_at before update on public.authorization_items
  for each row execute function app_private.set_updated_at();

-- Data de hoje em São Paulo (datas de solicitação e retorno).
create function app_private.today_sp() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Sao_Paulo')::date
$$;

-- Cirurgia sendo anonimizada nesta transação (exclusão LGPD, migração 20261130000100).
create function app_private.surgery_anonymizing(p_surgery uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.surgeries where id = p_surgery and anonymized_at = now())
$$;

-- Autorização: só a ativa se edita; datas preenchidas quando o status pede.
create function app_private.guard_authorization() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.surgery_id <> old.surgery_id
       or new.created_by is distinct from old.created_by then
      raise exception 'Autorização não pode mudar de cirurgia' using errcode = 'P0001';
    end if;
    -- Exclusão da paciente: o convênio sai (set null) e a anonimização limpa
    -- senha e observações, mesmo no histórico.
    if app_private.surgery_anonymizing(new.surgery_id)
       or (to_jsonb(new) - 'patient_insurance_id' - 'updated_at') = (to_jsonb(old) - 'patient_insurance_id' - 'updated_at') then
      return new;
    end if;
    -- Arquivar (feito por start_authorization) é a única mudança numa inativa.
    if not old.active then
      raise exception 'Esta autorização é histórico e não pode ser alterada' using errcode = 'P0001';
    end if;
  end if;
  new.protocol := nullif(btrim(coalesce(new.protocol, '')), '');
  new.password := nullif(btrim(coalesce(new.password, '')), '');
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');
  if new.status <> 'nao_solicitado' and new.requested_on is null then
    new.requested_on := app_private.today_sp();
  end if;
  if new.status in ('parcialmente_aprovado', 'aprovado', 'negado') and new.responded_on is null then
    new.responded_on := greatest(app_private.today_sp(), new.requested_on);
  end if;
  if new.requested_on > app_private.today_sp() or new.responded_on > app_private.today_sp() then
    raise exception 'Datas de solicitação e retorno não podem estar no futuro' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger authorizations_guard before insert or update on public.authorizations
  for each row execute function app_private.guard_authorization();

create function app_private.log_authorization_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_changes jsonb := '[]'::jsonb;
  f text;
  v_old jsonb;
  v_new jsonb;
begin
  if app_private.surgery_anonymizing(new.surgery_id) then
    return null;
  end if;
  if tg_op = 'INSERT' then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
    values (new.organization_id, new.surgery_id, auth.uid(), 'autorizacao_iniciada', '[]'::jsonb, new.payer_label);
    return null;
  end if;
  if old.active and not new.active then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
    values (new.organization_id, new.surgery_id, auth.uid(), 'autorizacao_arquivada',
            jsonb_build_array(jsonb_build_object('field', 'authorization_status', 'old', old.status, 'new', null)),
            new.protocol);
    return null;
  end if;
  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  foreach f in array array['status', 'protocol', 'requested_on', 'responded_on', 'valid_until'] loop
    if v_new -> f is distinct from v_old -> f then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'field', case f when 'status' then 'authorization_status' when 'protocol' then 'authorization_protocol'
                        when 'requested_on' then 'authorization_requested_on' when 'responded_on' then 'authorization_responded_on'
                        else 'authorization_valid_until' end,
        'old', v_old -> f, 'new', v_new -> f));
    end if;
  end loop;
  -- Senha e observações: registra só que mudaram, sem o conteúdo.
  if new.password is distinct from old.password then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'authorization_password', 'old', null, 'new', 'alterada'));
  end if;
  if new.notes is distinct from old.notes then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'authorization_notes', 'old', null, 'new', 'alteradas'));
  end if;
  if jsonb_array_length(v_changes) > 0 then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
    values (new.organization_id, new.surgery_id, auth.uid(), 'autorizacao_atualizada', v_changes, null);
  end if;
  return null;
end $$;
create trigger authorizations_events after insert or update on public.authorizations
  for each row execute function app_private.log_authorization_event();

-- Item: só o lado "autorizado" se edita, e só na autorização ativa.
create function app_private.guard_authorization_item() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_active boolean;
begin
  new.authorized_code := nullif(upper(btrim(coalesce(new.authorized_code, ''))), '');
  if tg_op = 'UPDATE' then
    if new.authorization_id <> old.authorization_id or new.surgery_id <> old.surgery_id
       or new.organization_id <> old.organization_id then
      raise exception 'Item não pode mudar de autorização' using errcode = 'P0001';
    end if;
    select active into v_active from public.authorizations where id = new.authorization_id;
    if not coalesce(v_active, false)
       and (new.authorized_code is distinct from old.authorized_code
            or new.authorized_quantity is distinct from old.authorized_quantity) then
      raise exception 'Esta autorização é histórico e não pode ser alterada' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger authorization_items_guard before insert or update on public.authorization_items
  for each row execute function app_private.guard_authorization_item();

create function app_private.log_authorization_item_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_changes jsonb := '[]'::jsonb;
begin
  if new.authorized_quantity is distinct from old.authorized_quantity then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'authorized_quantity', 'old', old.authorized_quantity, 'new', new.authorized_quantity));
  end if;
  if new.authorized_code is distinct from old.authorized_code then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'authorized_code', 'old', old.authorized_code, 'new', new.authorized_code));
  end if;
  if jsonb_array_length(v_changes) > 0 then
    insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
    values (new.organization_id, new.surgery_id, auth.uid(), 'autorizacao_item',
            v_changes, coalesce(new.code || ' · ', '') || new.description);
  end if;
  return null;
end $$;
create trigger authorization_items_events after update on public.authorization_items
  for each row execute function app_private.log_authorization_item_event();

-- Procedimentos da cirurgia acompanham a autorização ativa enquanto ela não
-- foi solicitada. Depois de solicitada, incluir um procedimento acrescenta o
-- item (para a nova solicitação) e removê-lo mantém o item com a cópia do
-- código, para o histórico do que foi pedido.
create function app_private.sync_authorization_items() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_auth public.authorizations;
begin
  select * into v_auth from public.authorizations
   where surgery_id = coalesce(new.surgery_id, old.surgery_id) and active;
  if v_auth.id is null then
    return old;  -- no DELETE (gatilho "before") precisa devolver a linha; nos outros é ignorado
  end if;
  if tg_op = 'INSERT' then
    insert into public.authorization_items (organization_id, surgery_id, authorization_id, surgery_procedure_id,
                                            code, description, requested_quantity)
    values (new.organization_id, new.surgery_id, v_auth.id, new.id, new.code, new.description, new.quantity)
    on conflict do nothing;
  elsif tg_op = 'UPDATE' then
    if v_auth.status = 'nao_solicitado' and new.quantity <> old.quantity then
      update public.authorization_items set requested_quantity = new.quantity
       where authorization_id = v_auth.id and surgery_procedure_id = new.id;
    end if;
  elsif v_auth.status = 'nao_solicitado' then
    delete from public.authorization_items where authorization_id = v_auth.id and surgery_procedure_id = old.id;
  end if;
  return old;
end $$;
create trigger surgery_procedures_sync_authorization_ins after insert on public.surgery_procedures
  for each row execute function app_private.sync_authorization_items();
create trigger surgery_procedures_sync_authorization_upd after update of quantity on public.surgery_procedures
  for each row execute function app_private.sync_authorization_items();
-- Antes do "set null" da chave estrangeira, para ainda achar o item.
create trigger surgery_procedures_sync_authorization_del before delete on public.surgery_procedures
  for each row execute function app_private.sync_authorization_items();

-- Inicia a autorização (ou uma nova solicitação, arquivando a anterior).
create function public.start_authorization(p_surgery uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.surgeries;
  v_label text;
  v_id uuid;
begin
  select * into v_s from public.surgeries where id = p_surgery for update;
  if v_s.id is null or not app_private.can_access_surgery(v_s.id, true) then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  if v_s.status = 'cancelada' then
    raise exception 'Cirurgia cancelada não pede autorização' using errcode = 'P0001';
  end if;
  if v_s.patient_insurance_id is null then
    raise exception 'Escolha o convênio da cirurgia antes de pedir autorização' using errcode = 'P0001';
  end if;
  select concat_ws(' · ', py.name, pp.name) into v_label
    from public.patient_insurances pi
    join public.payer_plans pp on pp.id = pi.payer_plan_id
    join public.payers py on py.id = pp.payer_id
   where pi.id = v_s.patient_insurance_id;

  update public.authorizations set active = false, closed_at = now()
   where surgery_id = v_s.id and active;

  insert into public.authorizations (organization_id, surgery_id, patient_insurance_id, payer_label, created_by)
  values (v_s.organization_id, v_s.id, v_s.patient_insurance_id, coalesce(v_label, 'Convênio'), auth.uid())
  returning id into v_id;

  insert into public.authorization_items (organization_id, surgery_id, authorization_id, surgery_procedure_id,
                                          code, description, requested_quantity)
  select sp.organization_id, sp.surgery_id, v_id, sp.id, sp.code, sp.description, sp.quantity
    from public.surgery_procedures sp
   where sp.surgery_id = v_s.id
   order by sp.is_primary desc, sp.created_at;
  return v_id;
end $$;

-- Subestado de autorização da cirurgia (coluna calculada para a API).
create function public.authorization_status(s public.surgeries) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when s.id is null or not app_private.can_access_surgery(s.id, false) then null
    else coalesce(
      (select a.status::text from public.authorizations a where a.surgery_id = s.id and a.active),
      case when s.patient_insurance_id is null then 'nao_se_aplica' else 'nao_solicitado' end)
  end
$$;

-- -----------------------------------------------------------------------------
-- Documentos (metadados; o arquivo fica no Storage privado)
-- -----------------------------------------------------------------------------
create table public.documents (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  surgery_id        uuid not null references public.surgeries (id) on delete cascade,
  authorization_id  uuid references public.authorizations (id) on delete set null,
  kind              public.document_kind not null,
  name              text not null check (char_length(btrim(name)) between 1 and 200),
  mime_type         text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes        int not null check (size_bytes between 1 and 10485760),
  storage_key       text not null unique,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now()
);
create index documents_surgery_idx on public.documents (surgery_id, created_at desc);
create index documents_org_idx on public.documents (organization_id);
create index documents_authorization_idx on public.documents (authorization_id);
create index documents_created_by_idx on public.documents (created_by);

create function app_private.guard_document() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'Documento não se edita: remova e envie de novo' using errcode = 'P0001';
  end if;
  select organization_id into v_org from public.surgeries where id = new.surgery_id;
  if v_org is null then
    raise exception 'Cirurgia não encontrada' using errcode = 'P0002';
  end if;
  new.organization_id := v_org;
  new.name := btrim(new.name);
  if new.storage_key !~ ('^' || v_org::text || '/' || new.surgery_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$') then
    raise exception 'Caminho do arquivo inválido' using errcode = 'P0001';
  end if;
  if new.authorization_id is not null
     and not exists (select 1 from public.authorizations where id = new.authorization_id and surgery_id = new.surgery_id) then
    raise exception 'Autorização de outra cirurgia' using errcode = 'P0001';
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  return new;
end $$;
create trigger documents_guard before insert or update on public.documents
  for each row execute function app_private.guard_document();

-- Arquivos a apagar do Storage por um processo da plataforma (sem acesso pelo app).
create table app_private.storage_purge_queue (
  bucket_id    text not null,
  storage_key  text not null,
  queued_at    timestamptz not null default now(),
  primary key (bucket_id, storage_key)
);
revoke all on app_private.storage_purge_queue from public, anon, authenticated;

create function app_private.log_document_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.documents := case when tg_op = 'DELETE' then old else new end;
begin
  if tg_op = 'DELETE' then
    -- O arquivo sai do Storage pela API (o app apaga ao remover). Para a
    -- exclusão em cascata (rascunho descartado, paciente excluída), o caminho
    -- fica na fila de limpeza da plataforma.
    insert into app_private.storage_purge_queue (bucket_id, storage_key)
    values ('documentos', old.storage_key) on conflict do nothing;
  end if;
  if not exists (select 1 from public.surgeries where id = v_row.surgery_id)
     or app_private.surgery_anonymizing(v_row.surgery_id) then
    return null;  -- cirurgia sendo apagada ou anonimizada
  end if;
  insert into public.surgery_events (organization_id, surgery_id, actor_id, kind, changes, note)
  values (v_row.organization_id, v_row.surgery_id, auth.uid(),
          case tg_op when 'INSERT' then 'documento_incluido' else 'documento_removido' end,
          jsonb_build_array(jsonb_build_object('field', 'document_kind', 'old', null, 'new', v_row.kind)),
          v_row.name);
  return null;
end $$;
create trigger documents_events after insert or delete on public.documents
  for each row execute function app_private.log_document_event();

-- Anonimização da cirurgia realizada (exclusão LGPD): documentos podem trazer
-- dados da paciente e saem; da autorização ficam operadora, protocolo, datas,
-- status e itens (faturamento), sem senha nem observações.
create function app_private.scrub_anonymized_surgery() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.documents where surgery_id = new.id;
  update public.authorizations set password = null, notes = null
   where surgery_id = new.id and (password is not null or notes is not null);
  return null;
end $$;
create trigger surgeries_scrub_anonymized after update of anonymized_at on public.surgeries
  for each row when (old.anonymized_at is null and new.anonymized_at is not null)
  execute function app_private.scrub_anonymized_surgery();

-- Caminho no Storage: <organização>/<cirurgia>/<arquivo>.
create function app_private.can_access_document_path(p_name text, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$'
     and exists (
       select 1 from public.surgeries s
       where s.id = split_part(p_name, '/', 2)::uuid
         and s.organization_id = split_part(p_name, '/', 1)::uuid
         and app_private.can_access_surgery(s.id, p_write)
     )
$$;
revoke all on function app_private.can_access_document_path(text, boolean) from public, anon;
grant execute on function app_private.can_access_document_path(text, boolean) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documentos', 'documentos', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy documentos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'documentos' and app_private.can_access_document_path(name, false));
create policy documentos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'documentos' and app_private.can_access_document_path(name, true));
create policy documentos_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'documentos' and app_private.can_access_document_path(name, true));

-- -----------------------------------------------------------------------------
-- TUSS: importação da tabela 22 da ANS e conferência pela médica
-- -----------------------------------------------------------------------------

-- O arquivo gerado por scripts/tuss-para-sql.py preenche a tabela temporária
-- pg_temp.tuss_import (code, description, valid_from, valid_to) e chama esta
-- função na mesma transação. Atualiza por código; quem saiu da tabela ganha
-- fim de vigência. Nunca apaga, porque cirurgias guardam cópia e vínculo.
create function app_private.apply_tuss_import(p_version text, p_published_on date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_catalog uuid;
  v_new int;
  v_updated int;
  v_closed int;
begin
  if auth.uid() is not null then
    raise exception 'A importação da TUSS é feita pela plataforma' using errcode = '42501';
  end if;
  select id into v_catalog from public.procedure_catalogs where source = 'tuss_ans' and organization_id is null;
  if v_catalog is null then
    insert into public.procedure_catalogs (source, name, version, published_on)
    values ('tuss_ans', 'TUSS · Procedimentos e eventos em saúde (ANS)', p_version, p_published_on)
    returning id into v_catalog;
  else
    update public.procedure_catalogs
       set version = p_version, published_on = p_published_on, imported_at = now()
     where id = v_catalog;
  end if;

  with src as (
    select distinct on (upper(btrim(t.code)))
           upper(btrim(t.code)) as code, left(btrim(t.description), 600) as description, t.valid_from, t.valid_to
      from pg_temp.tuss_import t
     where t.code ~ '^[0-9]{8}$' and char_length(btrim(t.description)) >= 3
     order by upper(btrim(t.code)), t.valid_from desc nulls last
  ), ins as (
    insert into public.procedures (catalog_id, code, description, valid_from, valid_to, active)
    select v_catalog, s.code, s.description, s.valid_from, s.valid_to, true from src s
    on conflict (catalog_id, code) where code is not null do update
      set description = excluded.description, valid_from = excluded.valid_from,
          valid_to = excluded.valid_to, active = true
      where (public.procedures.description, public.procedures.valid_from, public.procedures.valid_to, public.procedures.active)
            is distinct from (excluded.description, excluded.valid_from, excluded.valid_to, true)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into v_new, v_updated from ins;

  update public.procedures p
     set valid_to = coalesce(p_published_on, app_private.today_sp()) - 1
   where p.catalog_id = v_catalog and p.valid_to is null
     and not exists (select 1 from pg_temp.tuss_import t where upper(btrim(t.code)) = p.code);
  get diagnostics v_closed = row_count;

  return jsonb_build_object('catalogo', v_catalog, 'novos', v_new, 'atualizados', v_updated, 'encerrados', v_closed);
end $$;
revoke all on function app_private.apply_tuss_import(text, date) from public, anon, authenticated;

-- Códigos conferidos pela médica, por organização.
create table public.procedure_reviews (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations (id) on delete cascade,
  procedure_id           uuid not null references public.procedures (id) on delete cascade,
  -- Item da amostra (sem código) que este código substitui, se houver.
  replaces_procedure_id  uuid references public.procedures (id) on delete set null,
  note                   text check (note is null or char_length(btrim(note)) between 1 and 300),
  reviewed_by            uuid references auth.users (id) on delete set null,
  reviewed_at            timestamptz not null default now(),
  unique (organization_id, procedure_id)
);
create unique index procedure_reviews_one_replacement
  on public.procedure_reviews (organization_id, replaces_procedure_id) where replaces_procedure_id is not null;
create index procedure_reviews_procedure_idx on public.procedure_reviews (procedure_id);
create index procedure_reviews_replaces_idx on public.procedure_reviews (replaces_procedure_id);
create index procedure_reviews_reviewed_by_idx on public.procedure_reviews (reviewed_by);

create function app_private.guard_procedure_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Conferência não se edita: desfaça e confira de novo' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.procedures p join public.procedure_catalogs c on c.id = p.catalog_id
                 where p.id = new.procedure_id and c.source = 'tuss_ans' and p.active) then
    raise exception 'Escolha um código da tabela TUSS' using errcode = 'P0001';
  end if;
  if new.replaces_procedure_id is not null
     and not exists (select 1 from public.procedures p join public.procedure_catalogs c on c.id = p.catalog_id
                     where p.id = new.replaces_procedure_id and c.source = 'amostra') then
    raise exception 'Só itens da amostra podem ser substituídos' using errcode = 'P0001';
  end if;
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
  new.reviewed_at := now();
  return new;
end $$;
create trigger procedure_reviews_guard before insert or update on public.procedure_reviews
  for each row execute function app_private.guard_procedure_review();
create trigger procedure_reviews_audit after insert or delete on public.procedure_reviews
  for each row execute function app_private.audit_row();

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.authorizations       enable row level security;
alter table public.authorization_items  enable row level security;
alter table public.documents            enable row level security;
alter table public.procedure_reviews    enable row level security;

revoke all on public.authorizations, public.authorization_items, public.documents, public.procedure_reviews
  from anon, authenticated;

-- Autorização: criada só por start_authorization; editável pelo lado de quem
-- escreve na cirurgia. Nunca se apaga (histórico).
grant select on public.authorizations to authenticated;
grant update (status, protocol, password, requested_on, responded_on, valid_until, notes)
  on public.authorizations to authenticated;
create policy authorizations_select on public.authorizations
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy authorizations_update on public.authorizations
  for update to authenticated
  using (app_private.can_access_surgery(surgery_id, true))
  with check (app_private.can_access_surgery(surgery_id, true));

grant select on public.authorization_items to authenticated;
grant update (authorized_code, authorized_quantity) on public.authorization_items to authenticated;
create policy authorization_items_select on public.authorization_items
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy authorization_items_update on public.authorization_items
  for update to authenticated
  using (app_private.can_access_surgery(surgery_id, true))
  with check (app_private.can_access_surgery(surgery_id, true));

grant select, delete on public.documents to authenticated;
grant insert (surgery_id, authorization_id, kind, name, mime_type, size_bytes, storage_key)
  on public.documents to authenticated;
create policy documents_select on public.documents
  for select to authenticated using (app_private.can_access_surgery(surgery_id, false));
create policy documents_insert on public.documents
  for insert to authenticated with check (app_private.can_access_surgery(surgery_id, true));
create policy documents_delete on public.documents
  for delete to authenticated using (app_private.can_access_surgery(surgery_id, true));

-- Conferência: membros leem; só médico da organização confere ou desfaz.
grant select, delete on public.procedure_reviews to authenticated;
grant insert (organization_id, procedure_id, replaces_procedure_id, note) on public.procedure_reviews to authenticated;
create policy procedure_reviews_select on public.procedure_reviews
  for select to authenticated using (app_private.is_member(organization_id));
create policy procedure_reviews_insert on public.procedure_reviews
  for insert to authenticated with check (app_private.has_role(organization_id, 'medico'));
create policy procedure_reviews_delete on public.procedure_reviews
  for delete to authenticated using (app_private.has_role(organization_id, 'medico'));

revoke all on function app_private.guard_payer(), app_private.guard_payer_plan(),
                       app_private.guard_authorization(), app_private.log_authorization_event(),
                       app_private.guard_authorization_item(), app_private.log_authorization_item_event(),
                       app_private.sync_authorization_items(), app_private.guard_document(),
                       app_private.log_document_event(), app_private.guard_procedure_review(),
                       app_private.scrub_anonymized_surgery(), app_private.surgery_anonymizing(uuid)
  from public, anon, authenticated;
revoke all on function app_private.today_sp() from public, anon;
grant execute on function app_private.today_sp() to authenticated;

revoke all on function public.start_authorization(uuid), public.authorization_status(public.surgeries) from public, anon;
grant execute on function public.start_authorization(uuid), public.authorization_status(public.surgeries) to authenticated;

-- -----------------------------------------------------------------------------
-- Carga: operadoras prioritárias (decisão de 30/11) no lugar das fictícias
-- -----------------------------------------------------------------------------
insert into public.payers (name, ans_code, is_synthetic) values
  ('Bradesco Saúde', '005711', false),
  ('Care Plus', '379956', false),
  ('Omint', '359661', false)
on conflict do nothing;

-- Um plano genérico por operadora, para já poder cadastrar o convênio. Os
-- planos exatos (ex.: o nome comercial na carteirinha) a organização cadastra.
insert into public.payer_plans (payer_id, name)
select py.id, 'Plano não especificado'
from public.payers py
where py.organization_id is null and py.ans_code in ('005711', '379956', '359661')
on conflict do nothing;

update public.payers set active = false where organization_id is null and is_synthetic;
