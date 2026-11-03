-- 0003 — Validação de CPF e CNPJ das empresas parceiras (dígitos verificadores).
-- Pega erro de digitação: um número digitado errado é recusado na hora, com mensagem clara.
-- Aceita com ou sem pontuação (12.345.678/0001-95 vira 12345678000195).
-- Aceita o CNPJ alfanumérico (letras nas 12 primeiras posições), mesma regra de cálculo da Receita.
-- O marcador provisório PENDENTE00001..6 continua aceito até você trocar pelo número real.

create or replace function public.doc_valid(p_type text, p_doc text)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  d text := upper(coalesce(p_doc, ''));
  s int; r int; i int; dv1 int; dv2 int;
begin
  if p_type = 'cpf' then
    if d !~ '^[0-9]{11}$' or d ~ '^(.)\1{10}$' then return false; end if;
    s := 0; for i in 1..9 loop s := s + (ascii(substr(d, i, 1)) - 48) * (11 - i); end loop;
    r := (s * 10) % 11; dv1 := case when r = 10 then 0 else r end;
    s := 0; for i in 1..10 loop s := s + (ascii(substr(d, i, 1)) - 48) * (12 - i); end loop;
    r := (s * 10) % 11; dv2 := case when r = 10 then 0 else r end;
    return dv1 = ascii(substr(d, 10, 1)) - 48 and dv2 = ascii(substr(d, 11, 1)) - 48;
  elsif p_type = 'cnpj' then
    if d !~ '^[0-9A-Z]{12}[0-9]{2}$' or d ~ '^(.)\1{13}$' then return false; end if;
    s := 0; for i in 1..12 loop s := s + (ascii(substr(d, i, 1)) - 48) * (array[5,4,3,2,9,8,7,6,5,4,3,2])[i]; end loop;
    r := s % 11; dv1 := case when r < 2 then 0 else 11 - r end;
    s := 0; for i in 1..13 loop s := s + (ascii(substr(d, i, 1)) - 48) * (array[6,5,4,3,2,9,8,7,6,5,4,3,2])[i]; end loop;
    r := s % 11; dv2 := case when r < 2 then 0 else 11 - r end;
    return dv1 = ascii(substr(d, 13, 1)) - 48 and dv2 = ascii(substr(d, 14, 1)) - 48;
  end if;
  return false;
end $$;

-- limpa a pontuação, confere o tipo pelo tamanho e recusa número errado com mensagem clara
create or replace function public.partner_doc_check()
returns trigger language plpgsql set search_path = public as $$
begin
  new.doc := upper(regexp_replace(coalesce(new.doc, ''), '[^0-9A-Za-z]', '', 'g'));
  if new.doc ~ '^PENDENTE[0-9]{5}$' then return new; end if;
  if length(new.doc) = 11 and new.doc ~ '^[0-9]+$' then new.doc_type := 'cpf';
  elsif length(new.doc) = 14 then new.doc_type := 'cnpj';
  else
    raise exception 'Documento inválido: CPF tem 11 números e CNPJ tem 14.' using errcode = 'P0001';
  end if;
  if not public.doc_valid(new.doc_type, new.doc) then
    raise exception '% inválido: os dígitos não conferem. Confira se não houve erro de digitação.', upper(new.doc_type) using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists a_partner_doc_check on public.partners;
create trigger a_partner_doc_check before insert or update of doc, doc_type on public.partners
  for each row execute function public.partner_doc_check();

-- trava de segurança no próprio banco, além do gatilho
alter table public.partners drop constraint if exists partners_doc_valid;
alter table public.partners add constraint partners_doc_valid
  check (doc ~ '^PENDENTE[0-9]{5}$' or public.doc_valid(doc_type, doc));

revoke all on function public.doc_valid(text, text) from public;
grant execute on function public.doc_valid(text, text) to authenticated;
