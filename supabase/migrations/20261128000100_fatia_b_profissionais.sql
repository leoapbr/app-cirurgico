-- =============================================================================
-- Fatia B — Profissionais
-- specialties, professionals, professional_specialties, professional_invitations
--
-- Decisões aplicadas (modelo de dados MVP 1 + matriz de permissões v0.5):
--   * Profissional é uma entrada no diretório de cada organização, ligada
--     opcionalmente a uma conta (user_id). A mesma pessoa em duas organizações
--     tem duas entradas com o mesmo user_id (P1 / S3).
--   * Cadastram e editam: médico, secretária com delegação ativa e admin com MFA.
--     Todos os membros ativos leem o diretório (S6).
--   * O vínculo com a conta só acontece pelo convite (mesmo e-mail confirmado)
--     ou quando o próprio membro se adiciona. Recusar não exige conta (S15).
--     Convite vale 7 dias e pode ser prorrogado (S14).
--   * Depois de vinculado, nome, registro no conselho e especialidades passam a
--     ser mantidos pelo próprio profissional e valem para todas as organizações
--     em que ele está (matriz: "perfil profissional é do usuário").
--   * Nada é apagado: cadastro é desativado; o vínculo pode ser desfeito pelo
--     próprio profissional.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
-- Mesmos valores usados em organizations.settings.required_team_roles; a
-- fatia E reaproveita este tipo em surgery_team.
create type public.team_role as enum (
  'cirurgiao_principal', 'auxiliar', 'anestesista', 'instrumentador', 'neonatologista', 'outra'
);
create type public.council_type as enum ('CRM', 'COREN', 'CRO', 'outro');
create type public.specialty_kind as enum ('especialidade', 'area_de_atuacao', 'outra');

-- -----------------------------------------------------------------------------
-- Tabelas
-- -----------------------------------------------------------------------------

-- Catálogo global, somente leitura para os usuários.
create table public.specialties (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (char_length(btrim(name)) between 2 and 120),
  kind        public.specialty_kind not null default 'especialidade',
  cbo_code    text check (cbo_code is null or cbo_code ~ '^[0-9]{4}-?[0-9]{2}$'),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.professionals (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid references public.profiles (id) on delete set null,
  full_name        text not null check (char_length(btrim(full_name)) between 2 and 120),
  email            text check (email is null or (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone            text check (phone is null or phone ~ '^\+?[0-9 ()-]{8,20}$'),
  council_type     public.council_type,
  council_number   text check (council_number is null or council_number ~ '^[0-9A-Za-z.-]{1,20}$'),
  council_state    char(2) check (council_state is null or council_state ~ '^[A-Z]{2}$'),
  default_role     public.team_role not null default 'outra',
  notes            text check (notes is null or char_length(notes) <= 500),
  active           boolean not null default true,
  linked_at        timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- Registro no conselho: tipo e número andam juntos; UF obrigatória para CRM/COREN/CRO.
  check ((council_type is null) = (council_number is null)),
  check (council_type is null or council_type = 'outro' or council_state is not null)
);
create index professionals_org_idx on public.professionals (organization_id, active, full_name);
create index professionals_user_idx on public.professionals (user_id) where user_id is not null;
create index professionals_created_by_idx on public.professionals (created_by);
-- Uma conta liga-se a no máximo um cadastro por organização.
create unique index professionals_one_per_user_org
  on public.professionals (organization_id, user_id) where user_id is not null;
-- Sem duplicidade de e-mail ou de registro no conselho dentro da organização.
create unique index professionals_email_org
  on public.professionals (organization_id, email) where email is not null;
create unique index professionals_council_org
  on public.professionals (organization_id, council_type, upper(council_number), council_state)
  where council_number is not null;

create table public.professional_specialties (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  professional_id  uuid not null references public.professionals (id) on delete cascade,
  specialty_id     uuid not null references public.specialties (id),
  created_at       timestamptz not null default now(),
  unique (professional_id, specialty_id)
);
create index professional_specialties_org_idx on public.professional_specialties (organization_id);
create index professional_specialties_specialty_idx on public.professional_specialties (specialty_id);

create table public.professional_invitations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  professional_id  uuid not null references public.professionals (id) on delete cascade,
  email            text not null check (email = lower(email)),
  token_hash       text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at       timestamptz not null default (now() + interval '7 days'),
  extended_at      timestamptz,
  extended_by      uuid references auth.users (id) on delete set null,
  accepted_at      timestamptz,
  accepted_by      uuid references auth.users (id) on delete set null,
  declined_at      timestamptz,
  revoked_at       timestamptz,
  revoked_by       uuid references auth.users (id) on delete set null,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index professional_invitations_org_idx on public.professional_invitations (organization_id);
create index professional_invitations_prof_idx on public.professional_invitations (professional_id);
create index professional_invitations_email_idx on public.professional_invitations (email)
  where accepted_at is null and declined_at is null and revoked_at is null;
create unique index professional_invitations_one_open
  on public.professional_invitations (professional_id)
  where accepted_at is null and declined_at is null and revoked_at is null;

-- -----------------------------------------------------------------------------
-- Funções auxiliares
-- -----------------------------------------------------------------------------

-- Quem cadastra e edita profissionais: médico, secretária com delegação ativa
-- de algum médico da organização, ou admin com MFA (matriz, fatia B).
create function app_private.can_manage_professionals(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.has_role(p_org, 'medico')
      or app_private.is_org_admin(p_org)
      or (
        app_private.has_role(p_org, 'secretaria')
        and exists (
          select 1
          from public.delegations d
          join public.memberships md on md.organization_id = d.organization_id and md.user_id = d.doctor_user_id
          where d.organization_id = p_org
            and d.secretary_user_id = auth.uid()
            and d.revoked_at is null
            and d.starts_at <= now()
            and (d.ends_at is null or d.ends_at > now())
            and md.status = 'ativo'
            and 'medico' = any (md.roles)
        )
      )
$$;

revoke all on function app_private.can_manage_professionals(uuid) from public;
grant execute on function app_private.can_manage_professionals(uuid) to authenticated;

-- Copia nome, registro e especialidades de outro cadastro já vinculado à mesma
-- conta, para que o perfil profissional seja um só em todas as organizações.
create function app_private.sync_professional_from_user(p_professional uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_src public.professionals;
begin
  select * into v_src from public.professionals
  where user_id = p_user and id <> p_professional
  order by updated_at desc
  limit 1;
  if not found then
    return;
  end if;
  update public.professionals
     set full_name = v_src.full_name,
         council_type = v_src.council_type,
         council_number = v_src.council_number,
         council_state = v_src.council_state
   where id = p_professional;
  delete from public.professional_specialties where professional_id = p_professional;
  insert into public.professional_specialties (organization_id, professional_id, specialty_id)
  select p.organization_id, p.id, ps.specialty_id
  from public.professional_specialties ps
  cross join public.professionals p
  where ps.professional_id = v_src.id and p.id = p_professional;
end $$;

revoke all on function app_private.sync_professional_from_user(uuid, uuid) from public;

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------
create trigger professionals_updated_at before update on public.professionals
  for each row execute function app_private.set_updated_at();
create trigger professional_invitations_updated_at before update on public.professional_invitations
  for each row execute function app_private.set_updated_at();

create function app_private.guard_professional() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.email := nullif(lower(btrim(new.email)), '');
    new.full_name := btrim(new.full_name);
    new.council_number := nullif(upper(btrim(new.council_number)), '');
    return new;
  end if;

  new.email := nullif(lower(btrim(new.email)), '');
  new.full_name := btrim(new.full_name);
  new.council_number := nullif(upper(btrim(new.council_number)), '');
  if new.user_id is null then
    new.linked_at := null;
  end if;

  if new.organization_id <> old.organization_id or new.created_by is distinct from old.created_by then
    raise exception 'Não é permitido mover o cadastro para outra organização';
  end if;

  -- Vinculado a uma conta: nome, e-mail e registro são do próprio profissional.
  if old.user_id is not null and new.user_id is not distinct from old.user_id
     and auth.uid() is distinct from old.user_id
     and (new.full_name is distinct from old.full_name
          or new.email is distinct from old.email
          or new.council_type is distinct from old.council_type
          or new.council_number is distinct from old.council_number
          or new.council_state is distinct from old.council_state) then
    raise exception 'Nome, e-mail e registro deste profissional são mantidos por ele na própria conta';
  end if;
  return new;
end $$;

create trigger professionals_guard before insert or update on public.professionals
  for each row execute function app_private.guard_professional();

-- Mudou o e-mail, desativou ou vinculou: convites abertos deixam de valer.
create function app_private.close_professional_invitations() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email or (old.active and not new.active)
     or (old.user_id is null and new.user_id is not null) then
    update public.professional_invitations
       set revoked_at = now()
     where professional_id = new.id
       and accepted_at is null and declined_at is null and revoked_at is null;
  end if;
  return null;
end $$;

create trigger professionals_close_invitations after update on public.professionals
  for each row execute function app_private.close_professional_invitations();

-- Especialidade: organização sempre a do profissional; vinculado, só ele altera.
create function app_private.guard_professional_specialty() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_prof public.professionals;
begin
  select * into v_prof from public.professionals
  where id = case when tg_op = 'DELETE' then old.professional_id else new.professional_id end;
  if not found then
    -- Exclusão em cascata do próprio profissional.
    return case when tg_op = 'DELETE' then old else null end;
  end if;
  if not app_private.can_manage_professionals(v_prof.organization_id)
     and auth.uid() is distinct from v_prof.user_id then
    raise exception 'Profissional não encontrado' using errcode = '42501';
  end if;
  if v_prof.user_id is not null and auth.uid() is distinct from v_prof.user_id then
    raise exception 'Especialidades deste profissional são mantidas por ele na própria conta';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  new.organization_id := v_prof.organization_id;
  return new;
end $$;

create trigger professional_specialties_guard before insert or update or delete on public.professional_specialties
  for each row execute function app_private.guard_professional_specialty();

-- Convite de vínculo: e-mail vem do cadastro (nunca do navegador), profissional
-- precisa estar ativo, com e-mail e ainda sem conta vinculada.
create function app_private.stamp_professional_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_prof public.professionals;
begin
  if not app_private.can_manage_professionals(new.organization_id) then
    raise exception 'Você não tem permissão para esta ação' using errcode = '42501';
  end if;
  select * into v_prof from public.professionals where id = new.professional_id;
  if not found or v_prof.organization_id <> new.organization_id then
    raise exception 'Profissional não encontrado' using errcode = 'P0002';
  end if;
  if not v_prof.active then
    raise exception 'Profissional inativo' using errcode = 'P0001';
  end if;
  if v_prof.user_id is not null then
    raise exception 'Este profissional já está vinculado a uma conta' using errcode = 'P0001';
  end if;
  if v_prof.email is null then
    raise exception 'Cadastre o e-mail do profissional antes de convidar' using errcode = 'P0001';
  end if;
  if (select count(*) from public.professional_invitations
        where created_by = auth.uid() and created_at > now() - interval '1 day') >= 100 then
    raise exception 'Limite diário de convites atingido' using errcode = '54000';
  end if;
  new.email := v_prof.email;
  new.created_by := auth.uid();
  new.accepted_at := null; new.accepted_by := null;
  new.declined_at := null; new.revoked_at := null; new.revoked_by := null;
  new.extended_at := null; new.extended_by := null;
  return new;
end $$;

create trigger professional_invitations_stamp before insert on public.professional_invitations
  for each row execute function app_private.stamp_professional_invitation();

create function app_private.guard_professional_invitation_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.accepted_at is not null or old.declined_at is not null or old.revoked_at is not null then
    raise exception 'Convite já encerrado';
  end if;
  if new.organization_id <> old.organization_id or new.professional_id <> old.professional_id
     or new.email <> old.email or new.token_hash <> old.token_hash
     or new.created_by is distinct from old.created_by then
    raise exception 'Só é possível prorrogar ou cancelar o convite';
  end if;
  if new.expires_at <> old.expires_at then
    new.extended_at := now();
    new.extended_by := auth.uid();
  end if;
  if new.revoked_at is not null then
    new.revoked_by := auth.uid();
  end if;
  return new;
end $$;

create trigger professional_invitations_guard before update on public.professional_invitations
  for each row execute function app_private.guard_professional_invitation_update();

-- Auditoria (mesma função da fatia A; token_hash nunca vai para o log).
create trigger professionals_audit after insert or update or delete on public.professionals
  for each row execute function app_private.audit_row();
create trigger professional_specialties_audit after insert or update or delete on public.professional_specialties
  for each row execute function app_private.audit_row();
create trigger professional_invitations_audit after insert or update or delete on public.professional_invitations
  for each row execute function app_private.audit_row();

-- -----------------------------------------------------------------------------
-- RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.specialties              enable row level security;
alter table public.professionals            enable row level security;
alter table public.professional_specialties enable row level security;
alter table public.professional_invitations enable row level security;

revoke all on public.specialties, public.professionals, public.professional_specialties,
              public.professional_invitations
  from anon, authenticated;

grant select on public.specialties to authenticated;

-- user_id e linked_at ficam fora: vínculo só pelas funções de convite.
grant select on public.professionals to authenticated;
grant insert (organization_id, full_name, email, phone, council_type, council_number, council_state,
              default_role, notes)
  on public.professionals to authenticated;
grant update (full_name, email, phone, council_type, council_number, council_state, default_role, notes, active)
  on public.professionals to authenticated;

grant select on public.professional_specialties to authenticated;
grant insert (professional_id, specialty_id) on public.professional_specialties to authenticated;
grant delete on public.professional_specialties to authenticated;

grant select (id, organization_id, professional_id, email, expires_at, extended_at, extended_by,
              accepted_at, accepted_by, declined_at, revoked_at, revoked_by,
              created_by, created_at, updated_at)
  on public.professional_invitations to authenticated;
grant insert (organization_id, professional_id, token_hash, expires_at) on public.professional_invitations to authenticated;
grant update (expires_at, revoked_at) on public.professional_invitations to authenticated;

-- specialties: catálogo visível a qualquer usuário autenticado.
create policy specialties_select on public.specialties
  for select to authenticated using (true);

-- professionals: membros ativos leem; quem gere cadastra e edita; ninguém apaga.
create policy professionals_select_member on public.professionals
  for select to authenticated using (app_private.is_member(organization_id));
create policy professionals_insert on public.professionals
  for insert to authenticated
  with check (app_private.can_manage_professionals(organization_id));
create policy professionals_update on public.professionals
  for update to authenticated
  using (app_private.can_manage_professionals(organization_id))
  with check (app_private.can_manage_professionals(organization_id));

create policy professional_specialties_select on public.professional_specialties
  for select to authenticated using (app_private.is_member(organization_id));
create policy professional_specialties_insert on public.professional_specialties
  for insert to authenticated
  with check (app_private.can_manage_professionals(organization_id));
create policy professional_specialties_delete on public.professional_specialties
  for delete to authenticated
  using (app_private.can_manage_professionals(organization_id));

create policy professional_invitations_select on public.professional_invitations
  for select to authenticated using (app_private.can_manage_professionals(organization_id));
create policy professional_invitations_insert on public.professional_invitations
  for insert to authenticated
  with check (app_private.can_manage_professionals(organization_id)
              and expires_at > now() and expires_at <= now() + interval '30 days');
create policy professional_invitations_update on public.professional_invitations
  for update to authenticated
  using (app_private.can_manage_professionals(organization_id))
  with check (app_private.can_manage_professionals(organization_id)
              and expires_at <= now() + interval '30 days');

-- Histórico do admin passa a incluir o diretório de profissionais.
drop policy audit_logs_select_admin on public.audit_logs;
create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated
  using (
    organization_id is not null
    and app_private.is_org_admin(organization_id)
    and resource_type in ('organizations', 'memberships', 'org_invitations', 'delegations',
                          'professionals', 'professional_specialties', 'professional_invitations')
  );

-- -----------------------------------------------------------------------------
-- Funções expostas (RPC)
-- -----------------------------------------------------------------------------

create function app_private.professional_token_hash(p_token text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;
revoke all on function app_private.professional_token_hash(text) from public;

-- Prévia para /convite/profissional/[token]: só o que já estava no e-mail.
create function public.get_professional_invitation(p_token text)
returns table (organization_name text, professional_name text, email_hint text,
               expires_at timestamptz, status text)
language sql stable security definer set search_path = '' as $$
  select o.name,
         p.full_name,
         left(i.email, 2) || '***@' || split_part(i.email, '@', 2),
         i.expires_at,
         case
           when i.accepted_at is not null then 'aceito'
           when i.declined_at is not null then 'recusado'
           when i.revoked_at is not null then 'cancelado'
           when i.expires_at <= now() then 'expirado'
           else 'pendente'
         end
  from public.professional_invitations i
  join public.organizations o on o.id = i.organization_id
  join public.professionals p on p.id = i.professional_id
  where i.token_hash = app_private.professional_token_hash(p_token)
$$;

create function public.professional_invitation_is_for_me(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.professional_invitations i
    join auth.users u on u.id = auth.uid()
    where i.token_hash = app_private.professional_token_hash(p_token)
      and i.email = lower(u.email)
  )
$$;

-- Liga a conta da sessão ao cadastro do convite (mesmo e-mail, confirmado).
create function app_private.accept_professional_invitation_row(v_inv public.professional_invitations)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_confirmed timestamptz;
begin
  if v_inv.id is null or v_inv.accepted_at is not null or v_inv.declined_at is not null
     or v_inv.revoked_at is not null or v_inv.expires_at <= now() then
    raise exception 'Convite inválido ou expirado' using errcode = 'P0002';
  end if;

  select lower(email), email_confirmed_at into v_email, v_confirmed from auth.users where id = v_uid;
  if v_email is distinct from v_inv.email or v_confirmed is null then
    raise exception 'Este convite foi enviado para outro e-mail' using errcode = '42501';
  end if;

  if exists (select 1 from public.professionals
             where organization_id = v_inv.organization_id and user_id = v_uid) then
    raise exception 'Sua conta já está vinculada a outro cadastro nesta organização' using errcode = 'P0001';
  end if;

  update public.professional_invitations
     set accepted_at = now(), accepted_by = v_uid
   where id = v_inv.id;

  update public.professionals
     set user_id = v_uid, linked_at = now()
   where id = v_inv.professional_id and user_id is null and active;
  if not found then
    raise exception 'Convite inválido ou expirado' using errcode = 'P0002';
  end if;

  perform app_private.sync_professional_from_user(v_inv.professional_id, v_uid);
  return v_inv.professional_id;
end $$;
revoke all on function app_private.accept_professional_invitation_row(public.professional_invitations) from public;

create function public.accept_professional_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.professional_invitations;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para aceitar o convite' using errcode = '42501';
  end if;
  select * into v_inv from public.professional_invitations
  where token_hash = app_private.professional_token_hash(p_token)
  for update;
  return app_private.accept_professional_invitation_row(v_inv);
end $$;

-- Aceite pela tela Minha conta, sem o link: vale só para o e-mail confirmado da sessão.
create function public.accept_my_professional_invitation(p_invitation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.professional_invitations;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para aceitar o convite' using errcode = '42501';
  end if;
  select * into v_inv from public.professional_invitations where id = p_invitation for update;
  return app_private.accept_professional_invitation_row(v_inv);
end $$;

-- Recusa pelo link, sem conta (S15).
create function public.decline_professional_invitation(p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select id into v_id from public.professional_invitations
  where token_hash = app_private.professional_token_hash(p_token)
    and accepted_at is null and declined_at is null and revoked_at is null and expires_at > now()
  for update;
  if v_id is null then
    return false;
  end if;
  update public.professional_invitations set declined_at = now() where id = v_id;
  return true;
end $$;

-- Recusa pela tela Minha conta.
create function public.decline_my_professional_invitation(p_invitation uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select i.id into v_id
  from public.professional_invitations i
  join auth.users u on u.id = auth.uid() and lower(u.email) = i.email and u.email_confirmed_at is not null
  where i.id = p_invitation
    and i.accepted_at is null and i.declined_at is null and i.revoked_at is null and i.expires_at > now()
  for update of i;
  if v_id is null then
    return false;
  end if;
  update public.professional_invitations set declined_at = now() where id = v_id;
  return true;
end $$;

-- Convites pendentes para o e-mail confirmado da sessão.
create function public.my_professional_invitations()
returns table (id uuid, organization_name text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, o.name, i.expires_at
  from public.professional_invitations i
  join public.organizations o on o.id = i.organization_id and o.status = 'ativa'
  join auth.users u on u.id = auth.uid() and lower(u.email) = i.email and u.email_confirmed_at is not null
  where i.accepted_at is null and i.declined_at is null and i.revoked_at is null and i.expires_at > now()
  order by i.created_at desc
$$;

-- Organizações em que a pessoa está no diretório de profissionais, com os
-- dados do próprio cadastro (não mostra observações internas da organização).
create function public.my_professional_links()
returns table (professional_id uuid, organization_id uuid, organization_name text,
               full_name text, phone text, council_type public.council_type, council_number text,
               council_state text, default_role public.team_role, active boolean,
               linked_at timestamptz, specialty_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.organization_id, o.name, p.full_name, p.phone, p.council_type, p.council_number,
         p.council_state::text, p.default_role, p.active, p.linked_at,
         coalesce((select array_agg(ps.specialty_id order by ps.specialty_id)
                   from public.professional_specialties ps where ps.professional_id = p.id), '{}')
  from public.professionals p
  join public.organizations o on o.id = p.organization_id
  where p.user_id = auth.uid()
  order by o.name
$$;

-- O próprio profissional atualiza nome, registro, telefone e especialidades
-- de uma vez em todos os cadastros vinculados à sua conta.
create function public.update_my_professional_profile(
  p_full_name text,
  p_phone text,
  p_council_type public.council_type,
  p_council_number text,
  p_council_state text,
  p_specialty_ids uuid[]
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Não autenticado' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_specialty_ids), 0) > 10 then
    raise exception 'Escolha no máximo 10 especialidades' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(coalesce(p_specialty_ids, '{}')) s(id)
             where not exists (select 1 from public.specialties sp where sp.id = s.id and sp.active)) then
    raise exception 'Especialidade inválida' using errcode = 'P0001';
  end if;

  update public.professionals
     set full_name = p_full_name,
         phone = nullif(btrim(coalesce(p_phone, '')), ''),
         council_type = p_council_type,
         council_number = p_council_number,
         council_state = nullif(upper(btrim(coalesce(p_council_state, ''))), '')
   where user_id = v_uid;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'Sua conta não está vinculada a nenhum cadastro de profissional' using errcode = 'P0002';
  end if;

  delete from public.professional_specialties ps
  using public.professionals p
  where p.id = ps.professional_id and p.user_id = v_uid
    and not (ps.specialty_id = any (coalesce(p_specialty_ids, '{}')));

  insert into public.professional_specialties (organization_id, professional_id, specialty_id)
  select p.organization_id, p.id, s.id
  from public.professionals p
  cross join (select distinct unnest(coalesce(p_specialty_ids, '{}')) as id) s
  where p.user_id = v_uid
  on conflict (professional_id, specialty_id) do nothing;

  return v_count;
end $$;

-- O profissional desfaz o vínculo; o cadastro continua com a organização, sem conta.
create function public.unlink_my_professional(p_professional uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.professionals
     set user_id = null, linked_at = null
   where id = p_professional and user_id = auth.uid();
  return found;
end $$;

-- Membro ativo se adiciona ao diretório da organização, já vinculado à própria conta.
create function public.add_me_to_directory(p_org uuid, p_default_role public.team_role) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_id uuid;
begin
  if v_uid is null or not app_private.is_member(p_org) then
    raise exception 'Organização não encontrada' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.professionals where organization_id = p_org and user_id = v_uid) then
    raise exception 'Você já está no diretório desta organização' using errcode = 'P0001';
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  if exists (select 1 from public.professionals where organization_id = p_org and email = v_profile.email) then
    raise exception 'Já existe um cadastro com o seu e-mail. Peça a quem cadastrou para enviar o convite de vínculo'
      using errcode = 'P0001';
  end if;

  insert into public.professionals (organization_id, user_id, linked_at, full_name, email, phone, default_role)
  values (p_org, v_uid, now(), coalesce(v_profile.full_name, split_part(v_profile.email, '@', 1)),
          v_profile.email, v_profile.phone, coalesce(p_default_role, 'outra'))
  returning id into v_id;

  perform app_private.sync_professional_from_user(v_id, v_uid);
  return v_id;
end $$;

revoke all on function public.get_professional_invitation(text) from public;
revoke all on function public.professional_invitation_is_for_me(text) from public, anon;
revoke all on function public.accept_professional_invitation(text) from public, anon;
revoke all on function public.accept_my_professional_invitation(uuid) from public, anon;
revoke all on function public.decline_professional_invitation(text) from public;
revoke all on function public.decline_my_professional_invitation(uuid) from public, anon;
revoke all on function public.my_professional_invitations() from public, anon;
revoke all on function public.my_professional_links() from public, anon;
revoke all on function public.update_my_professional_profile(text, text, public.council_type, text, text, uuid[]) from public, anon;
revoke all on function public.unlink_my_professional(uuid) from public, anon;
revoke all on function public.add_me_to_directory(uuid, public.team_role) from public, anon;

grant execute on function public.get_professional_invitation(text) to anon, authenticated;
grant execute on function public.professional_invitation_is_for_me(text) to authenticated;
grant execute on function public.accept_professional_invitation(text) to authenticated;
grant execute on function public.accept_my_professional_invitation(uuid) to authenticated;
grant execute on function public.decline_professional_invitation(text) to anon, authenticated;
grant execute on function public.decline_my_professional_invitation(uuid) to authenticated;
grant execute on function public.my_professional_invitations() to authenticated;
grant execute on function public.my_professional_links() to authenticated;
grant execute on function public.update_my_professional_profile(text, text, public.council_type, text, text, uuid[]) to authenticated;
grant execute on function public.unlink_my_professional(uuid) to authenticated;
grant execute on function public.add_me_to_directory(uuid, public.team_role) to authenticated;

-- -----------------------------------------------------------------------------
-- Carga inicial do catálogo de especialidades (lista da Resolução CFM, recorte
-- útil para centro cirúrgico; ampliável sem migração de schema).
-- -----------------------------------------------------------------------------
insert into public.specialties (name, kind) values
  ('Anestesiologia', 'especialidade'),
  ('Cirurgia Cardiovascular', 'especialidade'),
  ('Cirurgia da Mão', 'especialidade'),
  ('Cirurgia de Cabeça e Pescoço', 'especialidade'),
  ('Cirurgia do Aparelho Digestivo', 'especialidade'),
  ('Cirurgia Geral', 'especialidade'),
  ('Cirurgia Oncológica', 'especialidade'),
  ('Cirurgia Pediátrica', 'especialidade'),
  ('Cirurgia Plástica', 'especialidade'),
  ('Cirurgia Torácica', 'especialidade'),
  ('Cirurgia Vascular', 'especialidade'),
  ('Clínica Médica', 'especialidade'),
  ('Coloproctologia', 'especialidade'),
  ('Endoscopia', 'especialidade'),
  ('Ginecologia e Obstetrícia', 'especialidade'),
  ('Mastologia', 'especialidade'),
  ('Neurocirurgia', 'especialidade'),
  ('Oftalmologia', 'especialidade'),
  ('Ortopedia e Traumatologia', 'especialidade'),
  ('Otorrinolaringologia', 'especialidade'),
  ('Pediatria', 'especialidade'),
  ('Urologia', 'especialidade'),
  ('Neonatologia', 'area_de_atuacao'),
  ('Endoscopia Ginecológica', 'area_de_atuacao'),
  ('Reprodução Assistida', 'area_de_atuacao'),
  ('Medicina Fetal', 'area_de_atuacao'),
  ('Enfermagem', 'outra'),
  ('Instrumentação Cirúrgica', 'outra')
on conflict (name) do nothing;
