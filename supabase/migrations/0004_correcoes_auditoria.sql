-- =====================================================================
--  Clube de Parceiros — migração 0004: correções da auditoria de 03/11/2026
--  Relatório: docs/auditoria/2026-11-03-auditoria-funcionamento-clube.md (repositório privado do sistema).
--  Roda DEPOIS da 0003. Ensaiada em Postgres 16 local com o simulador do Supabase antes do banco real.
-- =====================================================================

-- A2) WhatsApp da Sparta Gym: faltava um dígito (estava 556699052583, ou seja, (66) 9905-2583).
--     O cadastro do clube registra (66) 99052-2583. Só troca se ainda estiver com o número errado.
update public.partners set whatsapp = '5566990522583'
 where slug = 'sparta-gym' and whatsapp = '556699052583';

-- M6) Quem tem login (membro, dono, balconista) não lê mais o CPF/CNPJ do parceiro: nem em partners.doc
--     nem no documento gravado no aceite do termo. Lê todas as outras colunas, como antes.
--     O administrador continua lendo pelo serviço (service_role), que não muda.
--     Atenção para código novo: com login, ler partners ou partner_term_acceptances com select('*') passa a dar
--     "permission denied"; sempre listar as colunas.
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'partners' and column_name <> 'doc';
  revoke select on public.partners from authenticated;
  execute format('grant select (%s) on public.partners to authenticated', v_cols);

  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'partner_term_acceptances' and column_name <> 'doc';
  revoke select on public.partner_term_acceptances from authenticated;
  execute format('grant select (%s) on public.partner_term_acceptances to authenticated', v_cols);
end $$;

-- B1) Funções criadas na 0003: o padrão do Supabase dá EXECUTE a todos na criação; a 0001 só revogou as que
--     já existiam. doc_valid fica só para quem tem login (como a 0003 pretendia); o gatilho, para ninguém de fora.
revoke execute on function public.doc_valid(text, text) from anon, public;
revoke execute on function public.partner_doc_check() from anon, authenticated, public;
