-- =====================================================================
--  Clube de Parceiros — migração 0001 (substitui o rascunho 001_init.sql)
--  Regras: docs/clube-parceiros/LEIA-PRIMEIRO.md (repositório privado do sistema).
--  Ensaiada em Postgres 16 local antes de rodar no Supabase.
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tipos
do $$ begin create type public.app_role as enum ('member', 'admin'); exception when duplicate_object then null; end $$;
do $$ begin create type public.account_status as enum ('active', 'blocked', 'anonymized'); exception when duplicate_object then null; end $$;
do $$ begin create type public.partner_status as enum ('active', 'paused', 'offline'); exception when duplicate_object then null; end $$;
do $$ begin create type public.partner_role as enum ('owner', 'staff'); exception when duplicate_object then null; end $$;
do $$ begin create type public.offer_kind as enum ('service', 'product', 'plan', 'coupon'); exception when duplicate_object then null; end $$;
do $$ begin create type public.event_kind as enum ('view', 'whatsapp', 'instagram', 'site', 'app', 'route', 'coupon', 'offer'); exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- configuração do clube
create table public.club_settings (
  id                   boolean primary key default true check (id),
  min_discount_pct     numeric(5,2) not null default 10,
  member_terms_version text not null default '2026-11-01',
  partner_terms_version text not null default '2026-11-01',
  controller_name      text not null default 'Rafael Mateus de Almeida Oliveira'
);
insert into public.club_settings default values;

-- ---------------------------------------------------------------- funções utilitárias
create or replace function public.is_safe_url(u text) returns boolean
language sql immutable as $$
  select u is null or (u ~* '^https://[a-z0-9.-]+\.[a-z]{2,}(/[^\s<>"''`]*)?$' and length(u) <= 500)
$$;

create or replace function public.min_discount() returns numeric
language sql stable security definer set search_path = public as $$
  select min_discount_pct from public.club_settings
$$;

-- ---------------------------------------------------------------- cidades
create table public.cities (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  name       text not null,
  state      char(2) not null,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- parceiros
create table public.partners (
  id                   uuid primary key default gen_random_uuid(),
  city_id              uuid not null references public.cities(id),
  slug                 text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  name                 text not null check (length(name) between 2 and 80),
  doc_type             text not null check (doc_type in ('cpf', 'cnpj')),
  doc                  text not null unique check (doc ~ '^[0-9A-Z]{11,14}$'),
  category             text not null check (length(category) between 2 and 40),
  is_health            boolean not null default false,    -- odontologia: sem % anunciado, uso sem procedimento
  health_registry      text,                               -- ex.: "CRO-MT EPAO 0000 · RT Fulano CRO-MT 0000"
  tagline              text check (length(tagline) <= 140),
  logo_path            text check (logo_path is null or logo_path ~ '^[a-zA-Z0-9/_.-]{1,200}$'),
  brand_color          text check (brand_color is null or brand_color ~ '^#[0-9a-fA-F]{6}$'),
  whatsapp             text check (whatsapp is null or whatsapp ~ '^55[0-9]{10,11}$'),
  instagram            text check (instagram is null or instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  website              text check (public.is_safe_url(website)),
  booking_url          text check (public.is_safe_url(booking_url)),
  maps_url             text check (public.is_safe_url(maps_url)),
  address              text check (length(address) <= 160),
  phone                text check (phone is null or phone ~ '^[0-9]{10,13}$'),
  default_discount_pct numeric(5,2) not null default 10 check (default_discount_pct <= 90),
  status               public.partner_status not null default 'active',
  featured             boolean not null default false,
  sort_order           integer not null default 100,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- cobrança futura: tabela só do admin (desligada; nunca ativar com titular CPF)
create table public.partner_billing (
  partner_id     uuid primary key references public.partners(id) on delete cascade,
  plan_tier      text not null default 'founder' check (plan_tier in ('founder', 'free', 'paid')),
  monthly_fee    numeric(10,2) not null default 0,
  billing_active boolean not null default false,
  notes          text,
  updated_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------- perfis (membros e admin)
create table public.profiles (
  id                  uuid primary key,          -- = auth.users.id; sem FK para o perfil sobreviver à anonimização
  member_no           bigint generated by default as identity (start with 1001) unique,
  full_name           text not null default '',
  email               text,
  phone               text,
  city_id             uuid references public.cities(id),
  role                public.app_role not null default 'member',
  status              public.account_status not null default 'active',
  blocked_reason      text,
  origin_partner_id   uuid references public.partners(id),
  qr_secret           text not null default encode(extensions.gen_random_bytes(20), 'hex'),
  adult_declared      boolean not null default false,
  terms_version       text,
  terms_accepted_at   timestamptz,
  marketing_opt_in    boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  anonymized_at       timestamptz
);
create unique index profiles_email_uq on public.profiles (lower(email)) where email is not null;
create unique index profiles_phone_uq on public.profiles (phone) where phone is not null;
create index profiles_city_idx on public.profiles (city_id);

-- vínculo pessoa × empresa (uma pessoa pode cuidar de várias)
create table public.partner_users (
  partner_id uuid not null references public.partners(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       public.partner_role not null default 'owner',
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (partner_id, user_id)
);
create index partner_users_user_idx on public.partner_users (user_id);

-- convites de primeiro acesso / reacesso (gerados só pelo admin)
create table public.partner_invites (
  id          uuid primary key default gen_random_uuid(),
  partner_id  uuid not null references public.partners(id) on delete cascade,
  token_hash  text not null unique,
  role        public.partner_role not null default 'owner',
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- ofertas (serviço, produto, plano, cupom)
create table public.offers (
  id                uuid primary key default gen_random_uuid(),
  partner_id        uuid not null references public.partners(id) on delete cascade,
  kind              public.offer_kind not null default 'service',
  name              text not null check (length(name) between 2 and 80),
  description       text check (length(description) <= 200),
  price             numeric(10,2) check (price is null or price >= 0),
  discount_pct      numeric(5,2) check (discount_pct is null or discount_pct <= 90),
  external_url      text check (public.is_safe_url(external_url)),
  cta_label         text check (length(cta_label) <= 30),
  starts_at         timestamptz not null default now(),
  ends_at           timestamptz not null,
  max_redemptions   integer check (max_redemptions is null or max_redemptions > 0),
  redemptions_count integer not null default 0,
  active            boolean not null default true,
  sort_order        integer not null default 100,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index offers_partner_idx on public.offers (partner_id);

-- ---------------------------------------------------------------- usos validados no balcão (com foto da oferta)
create table public.redemptions (
  id               uuid primary key default gen_random_uuid(),
  member_id        uuid references public.profiles(id) on delete set null,
  partner_id       uuid not null references public.partners(id),
  offer_id         uuid references public.offers(id) on delete set null,
  offer_name       text,          -- foto do dia (nula em parceiro de saúde)
  offer_price      numeric(10,2),
  discount_pct     numeric(5,2),
  final_price      numeric(10,2),
  amount           numeric(10,2),
  code             text not null unique default upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 6)),
  confirmed_by     uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now()
);
create index redemptions_partner_idx on public.redemptions (partner_id, created_at desc);
create index redemptions_member_idx on public.redemptions (member_id, created_at desc);

-- ---------------------------------------------------------------- medição (1 por pessoa/dia/tipo/alvo)
create table public.events (
  id         bigint generated always as identity primary key,
  partner_id uuid not null references public.partners(id) on delete cascade,
  offer_id   uuid references public.offers(id) on delete set null,
  kind       public.event_kind not null,
  member_id  uuid references public.profiles(id) on delete set null,
  actor_key  text not null,            -- id do membro ou id anônimo do aparelho
  day        date not null default (now() at time zone 'America/Cuiaba')::date,
  created_at timestamptz not null default now()
);
create unique index events_dedupe_uq on public.events (partner_id, coalesce(offer_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, actor_key, day);
create index events_partner_day_idx on public.events (partner_id, day);

-- ---------------------------------------------------------------- denúncias, pesquisas, termos, atividade, bloqueios
create table public.reports (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid references public.profiles(id) on delete set null,
  partner_id uuid not null references public.partners(id) on delete cascade,
  message    text check (length(message) <= 500),
  status     text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now()
);

create table public.surveys (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid references public.profiles(id) on delete set null,
  partner_id uuid not null references public.partners(id) on delete cascade,
  answer     text not null check (answer in ('yes', 'no', 'not_yet')),
  created_at timestamptz not null default now()
);

create table public.partner_term_acceptances (
  id          uuid primary key default gen_random_uuid(),
  partner_id  uuid not null references public.partners(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete set null,
  version     text not null,
  doc         text not null,
  accepted_at timestamptz not null default now(),
  unique (partner_id, user_id, version)
);

create table public.activity_log (
  id         bigint generated always as identity primary key,
  actor      uuid,
  actor_kind text not null,           -- partner | admin | system
  partner_id uuid,
  table_name text not null,
  row_id     uuid,
  action     text not null,           -- insert | update | delete
  before     jsonb,
  after      jsonb,
  undone_at  timestamptz,
  created_at timestamptz not null default now()
);
create index activity_partner_idx on public.activity_log (partner_id, created_at desc);

create table public.blocklist (
  id         uuid primary key default gen_random_uuid(),
  email_hash text unique,
  phone_hash text unique,
  reason     text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- funções de identidade
-- serviço = chave secreta (Sistema Grupo Extreme) ou acesso direto ao banco sem JWT (SQL Editor/migração)
create or replace function public.is_service() returns boolean
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role', '') = 'service_role'
      or (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '') = ''
          and session_user in ('postgres', 'supabase_admin'))
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active')
$$;

create or replace function public.my_partner_ids(p_owner_only boolean default false) returns setof uuid
language sql stable security definer set search_path = public as $$
  select pu.partner_id from public.partner_users pu
  join public.partners p on p.id = pu.partner_id
  where pu.user_id = auth.uid() and pu.active and p.status <> 'offline'
    and (not p_owner_only or pu.role = 'owner')
$$;

create or replace function public.is_partner_of(p_partner uuid, p_owner_only boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_partner in (select public.my_partner_ids(p_owner_only)), false)
$$;

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger partners_touch before update on public.partners for each row execute function public.touch_updated_at();
create trigger offers_touch before update on public.offers for each row execute function public.touch_updated_at();
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- travas de campo
-- parceiro nunca mexe em: status, destaque, ordem, cidade, documento, slug, saúde; desconto >= piso
create or replace function public.guard_partner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.default_discount_pct < public.min_discount() then
    raise exception '%', format('Desconto mínimo do clube é %s%%.', trim(to_char(public.min_discount(), 'FM990'))) using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and not (public.is_admin() or public.is_service()) then
    if new.status is distinct from old.status or new.featured is distinct from old.featured
       or new.sort_order is distinct from old.sort_order or new.city_id is distinct from old.city_id
       or new.doc is distinct from old.doc or new.doc_type is distinct from old.doc_type
       or new.slug is distinct from old.slug or new.is_health is distinct from old.is_health then
      raise exception 'Campo reservado ao administrador.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger partners_guard before insert or update on public.partners for each row execute function public.guard_partner();

create or replace function public.guard_offer() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_pct numeric;
begin
  select coalesce(new.discount_pct, p.default_discount_pct) into v_pct from public.partners p where p.id = new.partner_id;
  if v_pct < public.min_discount() then
    raise exception '%', format('Desconto mínimo do clube é %s%%.', trim(to_char(public.min_discount(), 'FM990'))) using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and not (public.is_admin() or public.is_service() or current_setting('clube.system', true) = 'on') then
    if new.redemptions_count is distinct from old.redemptions_count or new.partner_id is distinct from old.partner_id then
      raise exception 'Campo reservado ao sistema.' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'INSERT' and not (public.is_admin() or public.is_service()) then
    new.redemptions_count := 0;
  end if;
  return new;
end $$;
create trigger offers_guard before insert or update on public.offers for each row execute function public.guard_offer();

-- membro nunca mexe em papel, status, número, segredo do QR
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service() and not public.is_admin() then
    if new.role is distinct from old.role or new.status is distinct from old.status
       or new.member_no is distinct from old.member_no or new.qr_secret is distinct from old.qr_secret
       or new.blocked_reason is distinct from old.blocked_reason or new.anonymized_at is distinct from old.anonymized_at
       or new.email is distinct from old.email or new.origin_partner_id is distinct from old.origin_partner_id then
      raise exception 'Campo protegido.' using errcode = '42501';
    end if;
  end if;
  -- admin só nasce/sai pelo serviço (Sistema Grupo Extreme), nunca pelo app
  if new.role is distinct from old.role and not public.is_service() then
    raise exception 'Papel de administrador só pelo sistema do grupo.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function public.guard_profile();

-- ---------------------------------------------------------------- trilha de atividade (parceiros e ofertas)
create or replace function public.log_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  j jsonb := to_jsonb(coalesce(new, old));
  v_partner uuid := case when tg_table_name = 'partners' then (j ->> 'id')::uuid else (j ->> 'partner_id')::uuid end;
  v_kind text := case when public.is_service() then 'system' when public.is_admin() then 'admin' else 'partner' end;
begin
  insert into public.activity_log (actor, actor_kind, partner_id, table_name, row_id, action, before, after)
  values (auth.uid(), v_kind, v_partner, tg_table_name, (j ->> 'id')::uuid, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create trigger partners_activity after insert or update or delete on public.partners for each row execute function public.log_activity();
create trigger offers_activity after insert or update or delete on public.offers for each row execute function public.log_activity();

-- ---------------------------------------------------------------- cadastro do membro
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m      jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_phone text := nullif(regexp_replace(coalesce(m ->> 'phone', ''), '\D', '', 'g'), '');
  v_city  uuid := nullif(m ->> 'city_id', '')::uuid;
  v_orig  uuid := nullif(m ->> 'origin_partner_id', '')::uuid;
begin
  if v_phone is not null and length(v_phone) in (10, 11) then v_phone := '55' || v_phone; end if;
  if exists (select 1 from public.blocklist b
             where b.email_hash = encode(extensions.digest(lower(new.email), 'sha256'), 'hex')
                or (v_phone is not null and b.phone_hash = encode(extensions.digest(v_phone, 'sha256'), 'hex'))) then
    raise exception 'Cadastro não permitido.' using errcode = 'P0001';
  end if;
  -- conta criada para parceiro (convite) não precisa dos dados de membro
  if coalesce(m ->> 'kind', 'member') = 'member' then
    if coalesce((m ->> 'adult')::boolean, false) is not true then
      raise exception 'Cadastro permitido só para maiores de 18 anos.' using errcode = 'P0001';
    end if;
    if coalesce((m ->> 'terms_accepted')::boolean, false) is not true then
      raise exception 'É preciso aceitar os termos.' using errcode = 'P0001';
    end if;
    if v_phone is null or v_phone !~ '^55[0-9]{10,11}$' then
      raise exception 'WhatsApp inválido.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.profiles where phone = v_phone) then
      raise exception 'Este WhatsApp já tem cadastro.' using errcode = 'P0001';
    end if;
  end if;
  insert into public.profiles (id, email, full_name, phone, city_id, origin_partner_id, adult_declared,
                               terms_version, terms_accepted_at, marketing_opt_in)
  values (new.id, lower(new.email), left(coalesce(m ->> 'full_name', ''), 100),
          case when coalesce(m ->> 'kind', 'member') = 'member' then v_phone end,
          v_city, v_orig, coalesce((m ->> 'adult')::boolean, false),
          case when (m ->> 'terms_accepted')::boolean then (select member_terms_version from public.club_settings) end,
          case when (m ->> 'terms_accepted')::boolean then now() end,
          coalesce((m ->> 'marketing_opt_in')::boolean, false));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- QR rotativo (gerado no celular, sem internet)
-- código = 8 primeiros hex de HMAC-SHA256(qr_secret, janela de 30 s); aceita ±2 janelas
create or replace function public.qr_code_at(p_secret text, p_window bigint) returns text
language sql immutable as $$
  select substr(encode(extensions.hmac(p_window::text, p_secret, 'sha256'), 'hex'), 1, 8)
$$;

create or replace function public.my_qr_secret() returns text
language sql stable security definer set search_path = public as $$
  select qr_secret from public.profiles where id = auth.uid() and status = 'active'
$$;

create or replace function public.check_member(p_member_no bigint, p_code text)
returns public.profiles
language plpgsql stable security definer set search_path = public as $$
declare p public.profiles; w bigint := floor(extract(epoch from now()) / 30); i int;
begin
  select * into p from public.profiles where member_no = p_member_no and status <> 'anonymized';
  if p.id is null then return null; end if;
  for i in -2..2 loop
    if public.qr_code_at(p.qr_secret, w + i) = lower(p_code) then return p; end if;
  end loop;
  return null;
end $$;

-- validação pública: mostra só o mínimo, só no instante
create or replace function public.verify_member(p_member_no bigint, p_code text)
returns table (valid boolean, active boolean, first_name text, member_no bigint)
language plpgsql stable security definer set search_path = public as $$
declare p public.profiles := public.check_member(p_member_no, p_code);
begin
  if p.id is null then return query select false, false, null::text, p_member_no; return; end if;
  return query select true, p.status = 'active', split_part(p.full_name, ' ', 1), p.member_no;
end $$;

-- ---------------------------------------------------------------- registrar uso (parceiro no balcão)
create or replace function public.register_redemption(p_partner uuid, p_member_no bigint, p_code text,
                                                      p_offer uuid default null, p_amount numeric default null)
returns table (code text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  m public.profiles; o public.offers; pa public.partners; v_pct numeric; r public.redemptions;
begin
  if not (coalesce(public.is_partner_of(p_partner), false) or public.is_admin()) then
    raise exception 'Sem acesso a esta empresa.' using errcode = '42501';
  end if;
  select * into pa from public.partners where id = p_partner and status = 'active';
  if pa.id is null then raise exception 'Empresa fora do ar.' using errcode = 'P0001'; end if;
  m := public.check_member(p_member_no, p_code);
  if m.id is null then raise exception 'Carteirinha inválida ou código vencido. Peça para abrir de novo.' using errcode = 'P0001'; end if;
  if m.status <> 'active' then raise exception 'Membro bloqueado.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.redemptions x where x.member_id = m.id and x.partner_id = p_partner
             and x.created_at > now() - interval '5 minutes') then
    raise exception 'Uso já registrado há poucos minutos.' using errcode = 'P0001';
  end if;
  if p_offer is not null then
    select * into o from public.offers where id = p_offer and partner_id = p_partner for update;
    if o.id is null then raise exception 'Oferta não pertence a esta empresa.' using errcode = 'P0001'; end if;
    if not o.active or o.starts_at > now() or o.ends_at < now()
       or (o.max_redemptions is not null and o.redemptions_count >= o.max_redemptions) then
      raise exception 'Promoção encerrada.' using errcode = 'P0001';
    end if;
    perform set_config('clube.system', 'on', true);
    update public.offers set redemptions_count = redemptions_count + 1 where id = o.id;
    perform set_config('clube.system', 'off', true);
  end if;
  v_pct := coalesce(o.discount_pct, pa.default_discount_pct);
  insert into public.redemptions (member_id, partner_id, offer_id, offer_name, offer_price, discount_pct, final_price, amount, confirmed_by)
  values (m.id, p_partner,
          case when pa.is_health then null else o.id end,
          case when pa.is_health then null else o.name end,
          case when pa.is_health then null else o.price end,
          case when pa.is_health then null else v_pct end,
          case when pa.is_health or o.price is null then null else round(o.price * (1 - v_pct / 100), 2) end,
          case when pa.is_health then null else p_amount end,
          auth.uid())
  returning * into r;
  return query select r.code, r.created_at;
end $$;

-- ---------------------------------------------------------------- medição de cliques/visualizações
create or replace function public.track_event(p_partner uuid, p_kind public.event_kind, p_offer uuid default null, p_anon text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_actor text;
begin
  -- não conta o próprio parceiro nem o admin
  if public.is_admin() or public.is_partner_of(p_partner) then return; end if;
  v_actor := coalesce(auth.uid()::text, 'anon:' || left(regexp_replace(coalesce(p_anon, ''), '[^a-zA-Z0-9-]', '', 'g'), 40));
  if v_actor = 'anon:' then return; end if;
  insert into public.events (partner_id, offer_id, kind, member_id, actor_key)
  values (p_partner, p_offer, p_kind, auth.uid(), v_actor)
  on conflict do nothing;
end $$;

-- números agregados do parceiro (sem dado pessoal)
create or replace function public.partner_stats(p_partner uuid, p_days int default 30)
returns table (day date, views bigint, clicks bigint, redemptions bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(public.is_partner_of(p_partner), false) or public.is_admin()) then
    raise exception 'Sem acesso.' using errcode = '42501';
  end if;
  return query
  with d as (select generate_series((now() at time zone 'America/Cuiaba')::date - (least(p_days, 366) - 1), (now() at time zone 'America/Cuiaba')::date, '1 day')::date as day)
  select d.day,
         (select count(*) from public.events e where e.partner_id = p_partner and e.day = d.day and e.kind = 'view'),
         (select count(*) from public.events e where e.partner_id = p_partner and e.day = d.day and e.kind <> 'view'),
         (select count(*) from public.redemptions r where r.partner_id = p_partner and (r.created_at at time zone 'America/Cuiaba')::date = d.day)
  from d order by d.day;
end $$;

create or replace function public.partner_totals(p_partner uuid)
returns table (views bigint, clicks bigint, redemptions bigint, members_brought bigint, active_offers bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(public.is_partner_of(p_partner), false) or public.is_admin()) then
    raise exception 'Sem acesso.' using errcode = '42501';
  end if;
  return query select
    (select count(*) from public.events where partner_id = p_partner and kind = 'view'),
    (select count(*) from public.events where partner_id = p_partner and kind <> 'view'),
    (select count(*) from public.redemptions where partner_id = p_partner),
    (select count(*) from public.profiles where origin_partner_id = p_partner),
    (select count(*) from public.offers where partner_id = p_partner and active and ends_at > now());
end $$;

-- ---------------------------------------------------------------- convites de parceiro
-- criado só pelo admin; devolve o token em texto uma única vez (guardamos só o hash)
create or replace function public.create_partner_invite(p_partner uuid, p_role public.partner_role default 'owner', p_hours int default 72)
returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not (public.is_admin() or public.is_service()) then raise exception 'Somente administrador.' using errcode = '42501'; end if;
  update public.partner_invites set expires_at = now() where partner_id = p_partner and used_at is null and expires_at > now();
  insert into public.partner_invites (partner_id, token_hash, role, expires_at)
  values (p_partner, encode(extensions.digest(v_token, 'sha256'), 'hex'), p_role, now() + make_interval(hours => least(greatest(p_hours, 1), 168)));
  return v_token;
end $$;

-- o dono, já logado com a conta que criou no link, consome o convite e aceita o termo
create or replace function public.claim_partner_invite(p_token text, p_accept_terms boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare i public.partner_invites; pa public.partners;
begin
  if auth.uid() is null then raise exception 'Entre primeiro.' using errcode = '42501'; end if;
  if p_accept_terms is not true then raise exception 'É preciso aceitar o termo de adesão.' using errcode = 'P0001'; end if;
  select * into i from public.partner_invites
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') for update;
  if i.id is null or i.used_at is not null or i.expires_at < now() then
    raise exception 'Convite inválido, vencido ou já usado. Peça um novo ao clube.' using errcode = 'P0001';
  end if;
  select * into pa from public.partners where id = i.partner_id;
  update public.partner_invites set used_at = now(), used_by = auth.uid() where id = i.id;
  insert into public.partner_users (partner_id, user_id, role) values (i.partner_id, auth.uid(), i.role)
  on conflict (partner_id, user_id) do update set role = excluded.role, active = true;
  insert into public.partner_term_acceptances (partner_id, user_id, version, doc)
  values (i.partner_id, auth.uid(), (select partner_terms_version from public.club_settings), pa.doc)
  on conflict do nothing;
  insert into public.activity_log (actor, actor_kind, partner_id, table_name, row_id, action, after)
  values (auth.uid(), 'partner', i.partner_id, 'partner_invites', i.id, 'claim', jsonb_build_object('role', i.role));
  return i.partner_id;
end $$;

-- novo aceite quando a versão do termo muda
create or replace function public.accept_partner_terms(p_partner uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_partner_of(p_partner) then raise exception 'Sem acesso.' using errcode = '42501'; end if;
  insert into public.partner_term_acceptances (partner_id, user_id, version, doc)
  select p_partner, auth.uid(), s.partner_terms_version, p.doc from public.club_settings s, public.partners p where p.id = p_partner
  on conflict do nothing;
end $$;

-- empresas do usuário logado, com indicação de termo pendente
create or replace function public.my_partners()
returns table (partner_id uuid, slug text, name text, role public.partner_role, terms_ok boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.slug, p.name, pu.role,
         exists (select 1 from public.partner_term_acceptances a where a.partner_id = p.id and a.user_id = auth.uid()
                 and a.version = (select partner_terms_version from public.club_settings))
  from public.partner_users pu join public.partners p on p.id = pu.partner_id
  where pu.user_id = auth.uid() and pu.active and p.status <> 'offline'
  order by p.name
$$;

-- ---------------------------------------------------------------- membro: denúncia e pesquisa
create or replace function public.report_partner(p_partner uuid, p_message text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Entre primeiro.' using errcode = '42501'; end if;
  if (select count(*) from public.reports where member_id = auth.uid() and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Limite diário de avisos atingido.' using errcode = 'P0001';
  end if;
  insert into public.reports (member_id, partner_id, message) values (auth.uid(), p_partner, left(p_message, 500));
end $$;

create or replace function public.answer_survey(p_partner uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Entre primeiro.' using errcode = '42501'; end if;
  insert into public.surveys (member_id, partner_id, answer) values (auth.uid(), p_partner, p_answer);
end $$;

-- ---------------------------------------------------------------- administração (chamada pelo Sistema Grupo Extreme)
create or replace function public.admin_set_member_status(p_user uuid, p_status public.account_status, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_service()) then raise exception 'Somente administrador.' using errcode = '42501'; end if;
  if p_status = 'anonymized' then raise exception 'Use admin_anonymize_member.' using errcode = 'P0001'; end if;
  update public.profiles set status = p_status, blocked_reason = case when p_status = 'blocked' then left(p_reason, 200) end where id = p_user;
  insert into public.activity_log (actor, actor_kind, table_name, row_id, action, after)
  values (auth.uid(), 'admin', 'profiles', p_user, 'set_status', jsonb_build_object('status', p_status));
end $$;

-- excluir = anonimizar; opcionalmente banir (guarda só hash)
create or replace function public.admin_anonymize_member(p_user uuid, p_ban boolean default false, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if not (public.is_admin() or public.is_service()) then raise exception 'Somente administrador.' using errcode = '42501'; end if;
  select * into p from public.profiles where id = p_user;
  if p.id is null then raise exception 'Membro não encontrado.' using errcode = 'P0001'; end if;
  if p.role = 'admin' then raise exception 'Não é possível anonimizar um administrador.' using errcode = 'P0001'; end if;
  if p_ban then
    insert into public.blocklist (email_hash, phone_hash, reason)
    values (case when p.email is not null then encode(extensions.digest(lower(p.email), 'sha256'), 'hex') end,
            case when p.phone is not null then encode(extensions.digest(p.phone, 'sha256'), 'hex') end,
            left(p_reason, 200))
    on conflict do nothing;
  end if;
  update public.profiles set full_name = '', email = null, phone = null, marketing_opt_in = false,
         status = 'anonymized', anonymized_at = now(), qr_secret = encode(extensions.gen_random_bytes(20), 'hex')
   where id = p_user;
  update public.events set actor_key = 'anon:' || md5(actor_key) where member_id = p_user;
  insert into public.activity_log (actor, actor_kind, table_name, row_id, action, after)
  values (auth.uid(), 'admin', 'profiles', p_user, 'anonymize', jsonb_build_object('banned', p_ban));
  delete from auth.users where id = p_user;   -- perfil fica (sem dados), usos ficam
end $$;

create or replace function public.admin_set_partner_status(p_partner uuid, p_status public.partner_status)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_service()) then raise exception 'Somente administrador.' using errcode = '42501'; end if;
  update public.partners set status = p_status where id = p_partner;
  if p_status = 'offline' then update public.partner_users set active = false where partner_id = p_partner; end if;
end $$;

create or replace function public.admin_set_partner_user(p_partner uuid, p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_service()) then raise exception 'Somente administrador.' using errcode = '42501'; end if;
  update public.partner_users set active = p_active where partner_id = p_partner and user_id = p_user;
end $$;

-- desfazer uma alteração de parceiro/oferta
create or replace function public.admin_undo_activity(p_activity bigint) returns void
language plpgsql security definer set search_path = public as $$
declare a public.activity_log;
begin
  if not (public.is_admin() or public.is_service()) then raise exception 'Somente administrador.' using errcode = '42501'; end if;
  select * into a from public.activity_log where id = p_activity for update;
  if a.id is null or a.undone_at is not null then raise exception 'Nada a desfazer.' using errcode = 'P0001'; end if;
  if a.table_name not in ('partners', 'offers') then raise exception 'Este registro não pode ser desfeito.' using errcode = 'P0001'; end if;
  if a.action = 'insert' then
    execute format('delete from public.%I where id = $1', a.table_name) using a.row_id;
  elsif a.action = 'update' then
    if a.table_name = 'partners' then
      update public.partners t set (name, tagline, logo_path, brand_color, whatsapp, instagram, website, booking_url, maps_url, address, phone, default_discount_pct, health_registry)
        = (select r.name, r.tagline, r.logo_path, r.brand_color, r.whatsapp, r.instagram, r.website, r.booking_url, r.maps_url, r.address, r.phone, r.default_discount_pct, r.health_registry
           from jsonb_populate_record(null::public.partners, a.before) r) where t.id = a.row_id;
    else
      update public.offers t set (kind, name, description, price, discount_pct, external_url, cta_label, starts_at, ends_at, max_redemptions, active, sort_order)
        = (select r.kind, r.name, r.description, r.price, r.discount_pct, r.external_url, r.cta_label, r.starts_at, r.ends_at, r.max_redemptions, r.active, r.sort_order
           from jsonb_populate_record(null::public.offers, a.before) r) where t.id = a.row_id;
    end if;
  elsif a.action = 'delete' then
    if a.table_name = 'offers' then
      insert into public.offers select * from jsonb_populate_record(null::public.offers, a.before);
    else
      raise exception 'Empresa excluída não volta por aqui; restaure do backup.' using errcode = 'P0001';
    end if;
  end if;
  update public.activity_log set undone_at = now() where id = a.id;
end $$;

-- ---------------------------------------------------------------- catálogo público (sem cobrança)
create or replace view public.v_public_partners with (security_invoker = false) as
  select id, city_id, slug, name, category, is_health, health_registry, tagline, logo_path, brand_color,
         whatsapp, instagram, website, booking_url, maps_url, address, phone,
         greatest(default_discount_pct, public.min_discount()) as discount_pct, featured, sort_order
  from public.partners where status = 'active';

create or replace view public.v_public_offers with (security_invoker = false) as
  select o.id, o.partner_id, o.kind, o.name, o.description,
         case when p.is_health then null else o.price end as price,
         case when p.is_health then null else greatest(coalesce(o.discount_pct, p.default_discount_pct), public.min_discount()) end as discount_pct,
         o.external_url, o.cta_label, o.ends_at,
         case when o.max_redemptions is null then null else greatest(o.max_redemptions - o.redemptions_count, 0) end as remaining,
         o.sort_order
  from public.offers o join public.partners p on p.id = o.partner_id
  where p.status = 'active' and o.active and o.starts_at <= now() and o.ends_at > now()
    and (o.max_redemptions is null or o.redemptions_count < o.max_redemptions);

-- ---------------------------------------------------------------- RLS
alter table public.club_settings enable row level security;
alter table public.cities enable row level security;
alter table public.partners enable row level security;
alter table public.partner_billing enable row level security;
alter table public.profiles enable row level security;
alter table public.partner_users enable row level security;
alter table public.partner_invites enable row level security;
alter table public.offers enable row level security;
alter table public.redemptions enable row level security;
alter table public.events enable row level security;
alter table public.reports enable row level security;
alter table public.surveys enable row level security;
alter table public.partner_term_acceptances enable row level security;
alter table public.activity_log enable row level security;
alter table public.blocklist enable row level security;

create policy settings_read on public.club_settings for select using (true);
create policy cities_read on public.cities for select using (active or public.is_admin());
create policy cities_admin on public.cities for all using (public.is_admin()) with check (public.is_admin());

-- parceiro lê e edita só as próprias empresas (dono); admin tudo. Público usa a view.
create policy partners_own_read on public.partners for select using (public.is_partner_of(id) or public.is_admin());
create policy partners_own_update on public.partners for update using (public.is_partner_of(id, true)) with check (public.is_partner_of(id, true));
create policy partners_admin on public.partners for all using (public.is_admin()) with check (public.is_admin());
create policy billing_admin on public.partner_billing for all using (public.is_admin()) with check (public.is_admin());

create policy profiles_self on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy profiles_self_update on public.profiles for update using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

create policy partner_users_read on public.partner_users for select using (user_id = auth.uid() or public.is_admin());
create policy partner_users_admin on public.partner_users for all using (public.is_admin()) with check (public.is_admin());
create policy invites_admin on public.partner_invites for select using (public.is_admin());

create policy offers_own on public.offers for all using (public.is_partner_of(partner_id, true)) with check (public.is_partner_of(partner_id, true));
create policy offers_staff_read on public.offers for select using (public.is_partner_of(partner_id));
create policy offers_admin on public.offers for all using (public.is_admin()) with check (public.is_admin());

-- membro vê os próprios usos; parceiro NÃO lê a tabela (só números agregados); admin tudo
create policy redemptions_self on public.redemptions for select using (member_id = auth.uid() or public.is_admin());
create policy events_admin on public.events for select using (public.is_admin());
create policy reports_admin on public.reports for all using (public.is_admin()) with check (public.is_admin());
create policy surveys_admin on public.surveys for select using (public.is_admin());
create policy terms_read on public.partner_term_acceptances for select using (user_id = auth.uid() or public.is_admin());
create policy activity_read on public.activity_log for select using (public.is_admin() or (partner_id is not null and public.is_partner_of(partner_id, true) and table_name in ('partners', 'offers')));
create policy blocklist_admin on public.blocklist for all using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------- permissões
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon, public;
grant select on public.v_public_partners, public.v_public_offers, public.cities, public.club_settings to anon, authenticated;
grant execute on function public.verify_member(bigint, text), public.track_event(uuid, public.event_kind, uuid, text),
                         public.is_safe_url(text), public.min_discount() to anon, authenticated;
grant execute on function public.my_qr_secret(), public.register_redemption(uuid, bigint, text, uuid, numeric),
                         public.partner_stats(uuid, int), public.partner_totals(uuid), public.claim_partner_invite(text, boolean),
                         public.accept_partner_terms(uuid), public.my_partners(), public.report_partner(uuid, text),
                         public.answer_survey(uuid, text), public.create_partner_invite(uuid, public.partner_role, int),
                         public.admin_set_member_status(uuid, public.account_status, text), public.admin_anonymize_member(uuid, boolean, text),
                         public.admin_set_partner_status(uuid, public.partner_status), public.admin_set_partner_user(uuid, uuid, boolean),
                         public.admin_undo_activity(bigint), public.is_admin(), public.is_partner_of(uuid, boolean), public.my_partner_ids(boolean)
  to authenticated;
-- funções internas: ninguém de fora chama
revoke execute on function public.check_member(bigint, text), public.qr_code_at(text, bigint),
                          public.handle_new_user(), public.log_activity(), public.guard_partner(), public.guard_offer(), public.guard_profile()
  from anon, authenticated, public;
grant select, update on public.partners to authenticated;
grant select, insert, update, delete on public.offers to authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.partner_users, public.partner_invites, public.redemptions, public.events, public.reports,
                public.surveys, public.partner_term_acceptances, public.activity_log, public.blocklist, public.partner_billing to authenticated;
grant insert, update, delete on public.cities, public.partner_users, public.reports, public.blocklist, public.partner_billing to authenticated;
-- parceiro: só colunas editáveis (a trava de linha fica na policy, a de campo no trigger)
revoke update on public.profiles from authenticated;
grant update (full_name, phone, city_id, marketing_opt_in) on public.profiles to authenticated;

-- ---------------------------------------------------------------- dados iniciais
insert into public.cities (slug, name, state) values ('sinop-mt', 'Sinop', 'MT');

insert into public.partners (city_id, slug, name, doc_type, doc, category, is_health, tagline, logo_path, brand_color,
                             whatsapp, instagram, website, booking_url, maps_url, address, phone, default_discount_pct, featured, sort_order)
select c.id, v.* from public.cities c, (values
  ('altezza', 'Altezza Barbearia', 'cpf', 'PENDENTE00001', 'barbearia', false, 'Ambiente de alto padrão, com conforto e tranquilidade no atendimento.', 'assets/altezza.jpg', '#d9b35b',
   '5566992185033', 'altezzabarbearia', null, 'https://altezza.barbeiro.app',
   'https://www.google.com/maps/search/?api=1&query=Rua%20dos%20Cedros%2C%20478%20-%20Sala%2002%2C%20Jardim%20Bot%C3%A2nico%2C%20Sinop%20-%20MT',
   'Rua dos Cedros, 478 - Sala 02, Jardim Botânico, Sinop - MT', null, 10.00, true, 10),
  ('sparta-gym', 'Sparta Gym', 'cpf', 'PENDENTE00002', 'academia', false, 'Musculação e cardio, com equipe pronta para o seu objetivo.', 'assets/sparta.png', '#f0892b',
   '556699052583', null, null, 'https://apps.apple.com/br/app/next-fit/id1360859531', null, null, null, 10.00, false, 20),
  ('extreme-odontologia', 'Extreme Odontologia', 'cpf', 'PENDENTE00003', 'odontologia', true, 'Clínica odontológica em Sinop.', 'assets/odonto.png', '#d4b25e',
   '5566996641307', 'extreme_odontologia', null, null, null, null, null, 10.00, false, 30),
  ('giro', 'Giro Peças e Serviços', 'cpf', 'PENDENTE00004', 'autopeças', false, 'Especializada em caminhões linha pesada.', 'assets/giro.png', '#e22b33',
   null, 'giropecasoficina', null, null,
   'https://www.google.com/maps/search/?api=1&query=Rua%20Colonizador%20Enio%20Pepino%2C%2010075%2C%20Sinop%20-%20MT',
   'Rua Colonizador Enio Pepino, 10075, Sinop - MT', '6635327811', 10.00, false, 40),
  ('extreme-truck', 'Extreme Truck', 'cpf', 'PENDENTE00005', 'rádios', false, 'Rádios PX e acessórios para caminhão.', 'assets/extreme-truck.png', '#ff6b1a',
   '5566997262555', 'extreme_truck', 'https://www.extremetruck.com.br', 'https://www.extremetruck.com.br', null, null, null, 10.00, false, 50),
  ('titan-ferramentas', 'Titan Ferramentas', 'cpf', 'PENDENTE00006', 'ferramentas', false, 'A ferramenta certa para cada desafio.', 'assets/titan.jpg', '#f2b632',
   '5566999073812', null, null, null,
   'https://www.google.com/maps/search/?api=1&query=Av.%20Joaquim%20Socreppa%2C%20564%2C%20Sinop%20-%20MT',
   'Av. Joaquim Socreppa, 564, Sinop - MT', null, 15.00, false, 60)
) as v(slug, name, doc_type, doc, category, is_health, tagline, logo_path, brand_color, whatsapp, instagram, website, booking_url, maps_url, address, phone, default_discount_pct, featured, sort_order)
where c.slug = 'sinop-mt';

insert into public.partner_billing (partner_id) select id from public.partners;

-- ofertas iniciais (validade inicial de 90 dias; o parceiro renova)
insert into public.offers (partner_id, kind, name, description, price, external_url, cta_label, ends_at, sort_order)
select p.id, v.kind::public.offer_kind, v.name, v.description, v.price, v.url, v.cta, now() + interval '90 days', v.ord
from public.partners p join (values
  ('altezza', 'service', 'Corte Social', '35 min', 70.00, 'https://altezza.barbeiro.app/services/corte-2307', 'Agendar', 10),
  ('altezza', 'service', 'Máquina Geral', '15 min', 50.00, 'https://altezza.barbeiro.app/services/maquina-geral-2308', 'Agendar', 20),
  ('altezza', 'service', 'Low Fade – Degradê Baixo', '45 min', 90.00, 'https://altezza.barbeiro.app/services/low-fade-degrade-baixo-2733', 'Agendar', 30),
  ('altezza', 'service', 'Barba', '35 min', 80.00, 'https://altezza.barbeiro.app/services/barba-2310', 'Agendar', 40),
  ('altezza', 'service', 'Corte Mirim (até 12 anos)', '30 min · pela carteirinha do responsável', 50.00, 'https://altezza.barbeiro.app/services/corte-mirim-ate-12-anos-5813', 'Agendar', 50),
  ('altezza', 'plan', 'Corte', 'Quantidade de cortes por mês definida no plano.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 60),
  ('altezza', 'plan', 'Corte + Barba', 'Corte e barba no mesmo plano.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 70),
  ('altezza', 'plan', 'Corte + Barba Ilimitado', 'Sem limite de atendimentos no mês.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 80),
  ('altezza', 'plan', 'Família Ilimitado', 'Ilimitado, com adicional de filho até 12 anos.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 90),
  ('extreme-odontologia', 'service', 'Avaliação', 'Agendamento pelo WhatsApp', null, null, 'Agendar no WhatsApp', 10),
  ('extreme-odontologia', 'service', 'Limpeza', 'Agendamento pelo WhatsApp', null, null, 'Agendar no WhatsApp', 20),
  ('extreme-odontologia', 'service', 'Clareamento', 'Agendamento pelo WhatsApp', null, null, 'Agendar no WhatsApp', 30),
  ('titan-ferramentas', 'coupon', 'Cupom 15% em qualquer produto', 'Toque e fale com a Titan no WhatsApp', null, null, 'Usar cupom', 5),
  ('titan-ferramentas', 'product', 'Parafusadeira Black+Decker', 'Parafusadeira/furadeira a bateria', null, null, 'Pedir no WhatsApp', 10),
  ('titan-ferramentas', 'product', 'Martelo de unha', 'Cabo emborrachado, aço forjado', null, null, 'Pedir no WhatsApp', 20),
  ('titan-ferramentas', 'product', 'Silicone', 'Vedação e acabamento', null, null, 'Pedir no WhatsApp', 30)
) as v(slug, kind, name, description, price, url, cta, ord) on v.slug = p.slug;

-- a carga inicial não entra na trilha de atividade como ação de parceiro
update public.activity_log set actor_kind = 'system';
