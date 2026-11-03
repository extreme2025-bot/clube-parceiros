-- Clube de Parceiros — migração 0002: ajustes achados ao construir o site
-- 1) cidades legíveis por visitante  2) formato do telefone em edição  3) logos no Storage

-- 1) visitante lê as cidades ativas (antes falhava porque anon não executa is_admin)
drop policy if exists cities_read on public.cities;
create policy cities_read on public.cities for select using (active);
drop policy if exists cities_admin on public.cities;
create policy cities_admin on public.cities for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 2) telefone sempre 55 + DDD + número, também em edição pelo próprio membro
alter table public.profiles drop constraint if exists profiles_phone_format;
alter table public.profiles add constraint profiles_phone_format check (phone is null or phone ~ '^55[0-9]{10,11}$');

-- 3) bucket público de logos; parceiro dono grava só na pasta da própria empresa (<partner_id>/arquivo)
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('logos', 'logos', true, 524288, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do update set public = true, file_size_limit = 524288,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

    execute 'drop policy if exists logos_owner_insert on storage.objects';
    execute 'drop policy if exists logos_owner_update on storage.objects';
    execute 'drop policy if exists logos_owner_delete on storage.objects';
    execute $p$create policy logos_owner_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'logos' and public.is_partner_of(((storage.foldername(name))[1])::uuid, true))$p$;
    execute $p$create policy logos_owner_update on storage.objects for update to authenticated
      using (bucket_id = 'logos' and public.is_partner_of(((storage.foldername(name))[1])::uuid, true))
      with check (bucket_id = 'logos' and public.is_partner_of(((storage.foldername(name))[1])::uuid, true))$p$;
    execute $p$create policy logos_owner_delete on storage.objects for delete to authenticated
      using (bucket_id = 'logos' and public.is_partner_of(((storage.foldername(name))[1])::uuid, true))$p$;
  end if;
end $$;
