-- =====================================================================
--  Clube de Parceiros — estrutura inicial (Supabase / Postgres)
--  Rodar uma vez no SQL Editor do projeto. Pode ser rodado de novo
--  sem estragar nada (idempotente onde o Postgres permite).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
do $$ begin
  create type public.app_role as enum ('admin', 'partner', 'member');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.account_status as enum ('active', 'blocked');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.offer_kind as enum ('service', 'product', 'plan');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.redemption_status as enum ('pending', 'confirmed', 'rejected');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- Cidades (Sinop é a primeira; abrir outra cidade é cadastro, não código)
-- ---------------------------------------------------------------------
create table if not exists public.cities (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  name       text not null,
  state      char(2) not null,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Parceiros (empresas)
-- ---------------------------------------------------------------------
create table if not exists public.partners (
  id                   uuid primary key default gen_random_uuid(),
  city_id              uuid not null references public.cities(id),
  slug                 text not null unique,
  name                 text not null,
  category             text not null,              -- barbearia, academia, odontologia, autopecas, radios...
  tagline              text,
  logo_path            text,                       -- arquivo em assets/ do site
  brand_color          text,                       -- cor de destaque da página do parceiro
  whatsapp             text,                       -- só dígitos, com 55
  instagram            text,                       -- sem @
  website              text,
  booking_url          text,                       -- app/site onde o cliente assina ou agenda sozinho
  address              text,
  phone                text,
  maps_url             text,
  default_discount_pct numeric(5,2) not null default 10,
  status               text not null default 'active' check (status in ('active', 'paused', 'pending')),
  featured             boolean not null default false,
  sort_order           integer not null default 100,
  -- Receita futura: desenhado, desligado. Nada cobra enquanto billing_active = false.
  plan_tier            text not null default 'founder' check (plan_tier in ('founder', 'free', 'paid')),
  monthly_fee          numeric(10,2) not null default 0,
  billing_active       boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Ofertas (serviço, produto ou plano) com validade e contagem de uso
-- ---------------------------------------------------------------------
create table if not exists public.offers (
  id                uuid primary key default gen_random_uuid(),
  partner_id        uuid not null references public.partners(id) on delete cascade,
  kind              public.offer_kind not null default 'service',
  name              text not null,
  description       text,
  price             numeric(10,2),                -- null = "valor no app / WhatsApp"
  discount_pct      numeric(5,2),                 -- null = usa o padrão do parceiro
  external_url      text,                         -- abre o item no app/site do parceiro
  cta_label         text,
  starts_at         timestamptz,                  -- promoção com data de início
  ends_at           timestamptz,                  -- e de fim (null = sem prazo)
  max_redemptions   integer,                      -- null = ilimitado
  redemptions_count integer not null default 0,
  active            boolean not null default true,
  sort_order        integer not null default 100,
  created_at        timestamptz not null default now()
);
create index if not exists offers_partner_idx on public.offers(partner_id);

-- ---------------------------------------------------------------------
-- E-mails que entram como administrador ao se cadastrar
-- ---------------------------------------------------------------------
create table if not exists public.admin_emails (
  email      text primary key,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Lista de bloqueio: impede o retorno de quem foi excluído
-- ---------------------------------------------------------------------
create table if not exists public.blocklist (
  id         uuid primary key default gen_random_uuid(),
  email      text,
  phone      text,
  reason     text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists blocklist_email_idx on public.blocklist (lower(email)) where email is not null;
create unique index if not exists blocklist_phone_idx on public.blocklist (phone) where phone is not null;

-- ---------------------------------------------------------------------
-- Perfis (1 por usuário do auth) — membro, parceiro ou admin
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  member_no           bigint generated by default as identity (start with 1001) unique,
  card_token          text not null unique default encode(gen_random_bytes(6), 'hex'),
  full_name           text not null default '',
  email               text not null,
  phone               text not null default '',
  city_id             uuid references public.cities(id),
  role                public.app_role not null default 'member',
  partner_id          uuid references public.partners(id),   -- quando role = partner
  status              public.account_status not null default 'active',
  blocked_reason      text,
  origin_partner_id   uuid references public.partners(id),   -- por onde a pessoa entrou no clube
  referral_code       text unique,
  terms_accepted_at   timestamptz,
  privacy_accepted_at timestamptz,
  marketing_opt_in    boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists profiles_role_idx on public.profiles(role);
create index if not exists profiles_city_idx on public.profiles(city_id);

-- ---------------------------------------------------------------------
-- Usos do desconto (o parceiro valida o membro no balcão)
-- ---------------------------------------------------------------------
create table if not exists public.redemptions (
  id           uuid primary key default gen_random_uuid(),
  member_id    uuid not null references public.profiles(id) on delete cascade,
  partner_id   uuid not null references public.partners(id),
  offer_id     uuid references public.offers(id) on delete set null,
  code         text not null unique default upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6)),
  status       public.redemption_status not null default 'confirmed',
  amount       numeric(10,2),
  confirmed_by uuid,
  confirmed_at timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists redemptions_partner_idx on public.redemptions(partner_id, created_at desc);
create index if not exists redemptions_member_idx on public.redemptions(member_id, created_at desc);

-- ---------------------------------------------------------------------
-- Trilha de auditoria (quem fez o quê)
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid,
  action     text not null,
  target     text,
  details    jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Funções de apoio (security definer: leem perfis sem cair na RLS)
-- ---------------------------------------------------------------------
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' and status = 'active' from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.my_partner_id() returns uuid
language sql stable security definer set search_path = public as $$
  select partner_id from public.profiles where id = auth.uid() and role in ('partner', 'admin') and status = 'active'
$$;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists partners_updated_at on public.partners;
create trigger partners_updated_at before update on public.partners
  for each row execute function public.set_updated_at();

drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Cadastro: cria o perfil a partir do auth, barra bloqueados, promove admins
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_name   text := coalesce(new.raw_user_meta_data ->> 'full_name', '');
  v_phone  text := regexp_replace(coalesce(new.raw_user_meta_data ->> 'phone', ''), '\D', '', 'g');
  v_city   uuid := nullif(new.raw_user_meta_data ->> 'city_id', '')::uuid;
  v_origin uuid := nullif(new.raw_user_meta_data ->> 'origin_partner_id', '')::uuid;
  v_terms  boolean := coalesce((new.raw_user_meta_data ->> 'terms_accepted')::boolean, false);
  v_mkt    boolean := coalesce((new.raw_user_meta_data ->> 'marketing_opt_in')::boolean, false);
  v_role   public.app_role := 'member';
begin
  if exists (
    select 1 from public.blocklist b
    where (b.email is not null and lower(b.email) = lower(new.email))
       or (b.phone is not null and v_phone <> '' and b.phone = v_phone)
  ) then
    raise exception 'Cadastro não permitido.' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.admin_emails a where lower(a.email) = lower(new.email)) then
    v_role := 'admin';
  end if;

  insert into public.profiles (id, email, full_name, phone, city_id, origin_partner_id, role,
                               terms_accepted_at, privacy_accepted_at, marketing_opt_in)
  values (new.id, new.email, v_name, v_phone, v_city, v_origin, v_role,
          case when v_terms then now() end,
          case when v_terms then now() end,
          v_mkt)
  on conflict (id) do nothing;

  insert into public.audit_log (actor, action, target, details)
  values (new.id, 'signup', new.id::text, jsonb_build_object('role', v_role, 'origin', v_origin));

  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Membro não altera o próprio papel, status, número ou token
create or replace function public.protect_profile_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    if new.role is distinct from old.role
       or new.status is distinct from old.status
       or new.member_no is distinct from old.member_no
       or new.card_token is distinct from old.card_token
       or new.partner_id is distinct from old.partner_id
       or new.blocked_reason is distinct from old.blocked_reason then
      raise exception 'Campo protegido.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists profiles_protect on public.profiles;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- ---------------------------------------------------------------------
-- Carteirinha: validação pública pelo QR (número + token, sem enumeração)
-- ---------------------------------------------------------------------
create or replace function public.verify_member(p_member_no bigint, p_token text)
returns table (member_no bigint, first_name text, status public.account_status, member_since date, city text)
language sql stable security definer set search_path = public as $$
  select p.member_no,
         split_part(p.full_name, ' ', 1),
         p.status,
         p.created_at::date,
         c.name
  from public.profiles p
  left join public.cities c on c.id = p.city_id
  where p.member_no = p_member_no and p.card_token = p_token and p.role <> 'partner'
$$;

-- Parceiro registra o uso do desconto após validar o QR
create or replace function public.register_redemption(p_member_no bigint, p_token text, p_offer_id uuid default null, p_amount numeric default null, p_partner_id uuid default null)
returns public.redemptions
language plpgsql security definer set search_path = public as $$
declare
  v_partner uuid := case when public.is_admin() and p_partner_id is not null then p_partner_id else public.my_partner_id() end;
  v_member  public.profiles;
  v_offer   public.offers;
  v_row     public.redemptions;
begin
  if v_partner is null then
    raise exception 'Apenas parceiros registram uso.' using errcode = '42501';
  end if;

  select * into v_member from public.profiles
   where member_no = p_member_no and card_token = p_token;
  if v_member.id is null then
    raise exception 'Carteirinha inválida.' using errcode = 'P0001';
  end if;
  if v_member.status <> 'active' then
    raise exception 'Membro bloqueado.' using errcode = 'P0001';
  end if;

  if p_offer_id is not null then
    select * into v_offer from public.offers where id = p_offer_id and partner_id = v_partner;
    if v_offer.id is null then
      raise exception 'Oferta não pertence a este parceiro.' using errcode = 'P0001';
    end if;
    if not v_offer.active
       or (v_offer.starts_at is not null and v_offer.starts_at > now())
       or (v_offer.ends_at is not null and v_offer.ends_at < now())
       or (v_offer.max_redemptions is not null and v_offer.redemptions_count >= v_offer.max_redemptions) then
      raise exception 'Oferta encerrada.' using errcode = 'P0001';
    end if;
    update public.offers set redemptions_count = redemptions_count + 1 where id = p_offer_id;
  end if;

  insert into public.redemptions (member_id, partner_id, offer_id, status, amount, confirmed_by, confirmed_at)
  values (v_member.id, v_partner, p_offer_id, 'confirmed', p_amount, auth.uid(), now())
  returning * into v_row;

  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), 'redemption', v_row.id::text,
          jsonb_build_object('member_no', p_member_no, 'partner_id', v_partner, 'offer_id', p_offer_id));

  return v_row;
end $$;

-- ---------------------------------------------------------------------
-- Administração: bloquear/desbloquear, excluir (com ou sem banir), papéis
-- ---------------------------------------------------------------------
create or replace function public.admin_set_status(p_user uuid, p_status public.account_status, p_reason text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Somente administrador.' using errcode = '42501';
  end if;
  update public.profiles set status = p_status, blocked_reason = case when p_status = 'blocked' then p_reason end
   where id = p_user;
  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), 'set_status', p_user::text, jsonb_build_object('status', p_status, 'reason', p_reason));
end $$;

create or replace function public.admin_delete_member(p_user uuid, p_block boolean default false, p_reason text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_profile public.profiles;
begin
  if not public.is_admin() then
    raise exception 'Somente administrador.' using errcode = '42501';
  end if;
  if p_user = auth.uid() then
    raise exception 'Você não pode excluir a própria conta por aqui.' using errcode = 'P0001';
  end if;
  select * into v_profile from public.profiles where id = p_user;
  if v_profile.id is null then
    raise exception 'Membro não encontrado.' using errcode = 'P0001';
  end if;

  if p_block then
    insert into public.blocklist (email, phone, reason, created_by)
    values (v_profile.email, nullif(v_profile.phone, ''), p_reason, auth.uid())
    on conflict do nothing;
  end if;

  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), 'delete_member', p_user::text,
          jsonb_build_object('email', v_profile.email, 'member_no', v_profile.member_no, 'blocked', p_block, 'reason', p_reason));

  delete from auth.users where id = p_user;   -- apaga perfil em cascata
end $$;

create or replace function public.admin_set_role(p_user uuid, p_role public.app_role, p_partner_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Somente administrador.' using errcode = '42501';
  end if;
  if p_role = 'partner' and p_partner_id is null then
    raise exception 'Informe o parceiro.' using errcode = 'P0001';
  end if;
  update public.profiles set role = p_role, partner_id = case when p_role = 'partner' then p_partner_id end
   where id = p_user;
  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), 'set_role', p_user::text, jsonb_build_object('role', p_role, 'partner_id', p_partner_id));
end $$;

-- ---------------------------------------------------------------------
-- Visões para os painéis
-- ---------------------------------------------------------------------
create or replace view public.v_partner_redemptions as
  select r.id, r.partner_id, r.offer_id, o.name as offer_name, r.code, r.status, r.amount, r.created_at,
         p.member_no, split_part(p.full_name, ' ', 1) as member_first_name
  from public.redemptions r
  join public.profiles p on p.id = r.member_id
  left join public.offers o on o.id = r.offer_id
  where r.partner_id = public.my_partner_id() or public.is_admin();

create or replace view public.v_admin_members as
  select p.id, p.member_no, p.full_name, p.email, p.phone, p.role, p.status, p.blocked_reason, p.partner_id,
         p.created_at, p.terms_accepted_at, p.marketing_opt_in,
         c.name as city, op.name as origin_partner, pp.name as partner_name,
         (select count(*) from public.redemptions r where r.member_id = p.id) as redemptions
  from public.profiles p
  left join public.cities c on c.id = p.city_id
  left join public.partners op on op.id = p.origin_partner_id
  left join public.partners pp on pp.id = p.partner_id
  where public.is_admin();

create or replace view public.v_admin_partner_stats as
  select pa.id, pa.name, pa.slug, pa.status, pa.city_id,
         (select count(*) from public.redemptions r where r.partner_id = pa.id) as redemptions,
         (select count(distinct r.member_id) from public.redemptions r where r.partner_id = pa.id) as unique_members,
         (select count(*) from public.profiles p where p.origin_partner_id = pa.id) as members_brought,
         (select count(*) from public.offers o where o.partner_id = pa.id and o.active) as active_offers
  from public.partners pa
  where public.is_admin() or pa.id = public.my_partner_id();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.cities       enable row level security;
alter table public.partners     enable row level security;
alter table public.offers       enable row level security;
alter table public.admin_emails enable row level security;
alter table public.blocklist    enable row level security;
alter table public.profiles     enable row level security;
alter table public.redemptions  enable row level security;
alter table public.audit_log    enable row level security;

-- cidades: todo mundo lê; admin escreve
drop policy if exists cities_read on public.cities;
create policy cities_read on public.cities for select using (true);
drop policy if exists cities_admin on public.cities;
create policy cities_admin on public.cities for all using (public.is_admin()) with check (public.is_admin());

-- parceiros: catálogo público lê os ativos; parceiro vê e edita o próprio; admin tudo
drop policy if exists partners_read on public.partners;
create policy partners_read on public.partners for select
  using (status = 'active' or public.is_admin() or id = public.my_partner_id());
drop policy if exists partners_admin on public.partners;
create policy partners_admin on public.partners for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists partners_self_update on public.partners;
create policy partners_self_update on public.partners for update
  using (id = public.my_partner_id()) with check (id = public.my_partner_id());

-- ofertas: público lê as ativas de parceiros ativos; parceiro gerencia as próprias; admin tudo
drop policy if exists offers_read on public.offers;
create policy offers_read on public.offers for select
  using (
    public.is_admin()
    or partner_id = public.my_partner_id()
    or (active and exists (select 1 from public.partners pa where pa.id = offers.partner_id and pa.status = 'active'))
  );
drop policy if exists offers_admin on public.offers;
create policy offers_admin on public.offers for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists offers_partner on public.offers;
create policy offers_partner on public.offers for all
  using (partner_id = public.my_partner_id()) with check (partner_id = public.my_partner_id());

-- admin_emails, blocklist, audit: só admin
drop policy if exists admin_emails_admin on public.admin_emails;
create policy admin_emails_admin on public.admin_emails for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists blocklist_admin on public.blocklist;
create policy blocklist_admin on public.blocklist for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists audit_admin on public.audit_log;
create policy audit_admin on public.audit_log for select using (public.is_admin());

-- perfis: cada um vê e edita o seu; admin vê e edita todos (campos sensíveis protegidos por trigger)
drop policy if exists profiles_self_read on public.profiles;
create policy profiles_self_read on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles for update
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

-- usos: membro vê os seus; parceiro vê os do seu balcão; admin tudo. Escrita só via função.
drop policy if exists redemptions_read on public.redemptions;
create policy redemptions_read on public.redemptions for select
  using (member_id = auth.uid() or partner_id = public.my_partner_id() or public.is_admin());
drop policy if exists redemptions_admin on public.redemptions;
create policy redemptions_admin on public.redemptions for all using (public.is_admin()) with check (public.is_admin());

-- Permissões das funções
revoke execute on function public.register_redemption(bigint, text, uuid, numeric, uuid) from anon;
revoke execute on function public.admin_set_status(uuid, public.account_status, text) from anon;
revoke execute on function public.admin_delete_member(uuid, boolean, text) from anon;
revoke execute on function public.admin_set_role(uuid, public.app_role, uuid) from anon;
grant execute on function public.verify_member(bigint, text) to anon, authenticated;
grant select on public.v_partner_redemptions, public.v_admin_members, public.v_admin_partner_stats to authenticated;
revoke all on public.v_partner_redemptions, public.v_admin_members, public.v_admin_partner_stats from anon;

-- ---------------------------------------------------------------------
-- Dados iniciais
-- ---------------------------------------------------------------------
insert into public.admin_emails (email) values ('rafael@extremetruck.com.br')
on conflict (email) do nothing;

insert into public.cities (slug, name, state) values ('sinop-mt', 'Sinop', 'MT')
on conflict (slug) do nothing;

insert into public.partners (city_id, slug, name, category, tagline, logo_path, brand_color, whatsapp, instagram, website, booking_url, address, phone, maps_url, featured, sort_order)
select c.id, v.slug, v.name, v.category, v.tagline, v.logo_path, v.brand_color, v.whatsapp, v.instagram, v.website, v.booking_url, v.address, v.phone, v.maps_url, v.featured, v.sort_order
from public.cities c,
(values
  ('altezza', 'Altezza Barbearia', 'barbearia', 'Ambiente de alto padrão, com conforto e tranquilidade no atendimento.',
   'assets/altezza.jpg', '#d9b35b', '5566992185033', 'altezzabarbearia', null, 'https://altezza.barbeiro.app',
   'Rua dos Cedros, 478 - Sala 02, Jardim Botânico, Sinop - MT', null,
   'https://www.google.com/maps/search/?api=1&query=Rua%20dos%20Cedros%2C%20478%20-%20Sala%2002%2C%20Jardim%20Bot%C3%A2nico%2C%20Sinop%20-%20MT', true, 10),
  ('sparta-gym', 'Sparta Gym', 'academia', 'Musculação e cardio, com equipe pronta para o seu objetivo.',
   'assets/sparta.png', '#f0892b', '556699052583', null, null, 'https://apps.apple.com/br/app/next-fit/id1360859531',
   null, null, null, false, 20),
  ('extreme-odontologia', 'Extreme Odontologia', 'odontologia', 'Clínica odontológica em Sinop.',
   'assets/odonto.png', '#d4b25e', '5566996641307', 'extreme_odontologia', null, null,
   null, null, null, false, 30),
  ('giro', 'Giro Peças e Serviços', 'autopecas', 'Especializada em caminhões linha pesada.',
   'assets/giro.png', '#e22b33', null, 'giropecasoficina', null, null,
   'Rua Colonizador Enio Pepino, 10075, Sinop - MT', '6635327811',
   'https://www.google.com/maps/search/?api=1&query=Rua%20Colonizador%20Enio%20Pepino%2C%2010075%2C%20Sinop%20-%20MT', false, 40),
  ('extreme-truck', 'Extreme Truck', 'radios', 'Rádios PX e acessórios para caminhão.',
   'assets/extreme-truck.png', '#ff6b1a', '5566997262555', 'extreme_truck', 'https://www.extremetruck.com.br', 'https://www.extremetruck.com.br',
   null, null, null, false, 50)
) as v(slug, name, category, tagline, logo_path, brand_color, whatsapp, instagram, website, booking_url, address, phone, maps_url, featured, sort_order)
where c.slug = 'sinop-mt'
on conflict (slug) do update set
  name = excluded.name, category = excluded.category, tagline = excluded.tagline, logo_path = excluded.logo_path,
  brand_color = excluded.brand_color, whatsapp = excluded.whatsapp, instagram = excluded.instagram, website = excluded.website,
  booking_url = excluded.booking_url, address = excluded.address, phone = excluded.phone, maps_url = excluded.maps_url,
  featured = excluded.featured, sort_order = excluded.sort_order;

-- Ofertas da Altezza (preços do app em 29/10/2026) — só insere se o parceiro ainda não tem ofertas
insert into public.offers (partner_id, kind, name, description, price, external_url, cta_label, sort_order)
select pa.id, v.kind::public.offer_kind, v.name, v.description, v.price, v.external_url, v.cta_label, v.sort_order
from public.partners pa,
(values
  ('service', 'Corte Social', '35 min', 70.00, 'https://altezza.barbeiro.app/services/corte-2307', 'Agendar com desconto', 10),
  ('service', 'Máquina Geral', '15 min', 50.00, 'https://altezza.barbeiro.app/services/maquina-geral-2308', 'Agendar com desconto', 20),
  ('service', 'Low Fade – Degradê Baixo', '45 min', 90.00, 'https://altezza.barbeiro.app/services/low-fade-degrade-baixo-2733', 'Agendar com desconto', 30),
  ('service', 'Barba', '35 min', 80.00, 'https://altezza.barbeiro.app/services/barba-2310', 'Agendar com desconto', 40),
  ('service', 'Corte Mirim (até 12 anos)', '30 min', 50.00, 'https://altezza.barbeiro.app/services/corte-mirim-ate-12-anos-5813', 'Agendar com desconto', 50),
  ('plan', 'Corte', 'Quantidade de cortes por mês definida no plano.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 60),
  ('plan', 'Corte + Barba', 'Corte e barba no mesmo plano.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 70),
  ('plan', 'Corte + Barba Ilimitado', 'Sem limite de atendimentos no mês.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 80),
  ('plan', 'Família Ilimitado', 'Ilimitado, com adicional de filho até 12 anos.', null, 'https://altezza.barbeiro.app', 'Assinar no app', 90)
) as v(kind, name, description, price, external_url, cta_label, sort_order)
where pa.slug = 'altezza'
  and not exists (select 1 from public.offers o where o.partner_id = pa.id);

insert into public.offers (partner_id, kind, name, description, price, external_url, cta_label, sort_order)
select pa.id, 'service', v.name, 'Agendamento pelo WhatsApp', null,
       'https://wa.me/5566996641307?text=' || v.msg, 'Agendar no WhatsApp', v.sort_order
from public.partners pa,
(values
  ('Avaliação',   'Ol%C3%A1!%20Sou%20membro%20do%20clube%20de%20parceiros%20e%20quero%20agendar%20Avalia%C3%A7%C3%A3o%20com%2010%25%20de%20desconto.', 10),
  ('Limpeza',     'Ol%C3%A1!%20Sou%20membro%20do%20clube%20de%20parceiros%20e%20quero%20agendar%20Limpeza%20com%2010%25%20de%20desconto.', 20),
  ('Clareamento', 'Ol%C3%A1!%20Sou%20membro%20do%20clube%20de%20parceiros%20e%20quero%20agendar%20Clareamento%20com%2010%25%20de%20desconto.', 30)
) as v(name, msg, sort_order)
where pa.slug = 'extreme-odontologia'
  and not exists (select 1 from public.offers o where o.partner_id = pa.id);
