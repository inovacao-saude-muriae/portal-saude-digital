-- ============================================================================
-- SONDA SOMENTE LEITURA — projeto Supabase de TESTE
-- Cole no SQL Editor e rode. Não cria, não altera e não apaga nada.
-- Serve para confirmar o que está aplicado antes dos testes reais.
-- ============================================================================

select 'tabelas public' as item,
       string_agg(tablename, ', ' order by tablename) as valor
  from pg_tables
 where schemaname = 'public'

union all

select 'ccz_animais.id (tipo)',
       data_type
  from information_schema.columns
 where table_schema = 'public' and table_name = 'ccz_animais' and column_name = 'id'

union all

select 'colunas de status',
       string_agg(column_name, ', ' order by column_name)
  from information_schema.columns
 where table_schema = 'public' and table_name = 'ccz_animais'
   and column_name in ('status_adocao','data_adocao','adotado_por','status_alterado_em')

union all

select 'funcoes ccz',
       string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ' | ')
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname like 'ccz%'

union all

select 'politicas',
       string_agg(tablename || ':' || policyname || ':' || cmd, ' | ' order by tablename, policyname)
  from pg_policies
 where schemaname = 'public'

union all

select 'animais cadastrados',
       count(*)::text
  from public.ccz_animais

union all

select 'historico',
       count(*)::text
  from public.ccz_animais_status_historico

union all

select 'solicitacoes',
       count(*)::text
  from public.adocao_solicitacoes

union all

select 'usuarios de teste (Auth)',
       coalesce(string_agg(email, ', '), '(nenhum)')
  from auth.users

union all

select 'cargos em profiles',
       coalesce(string_agg(coalesce(cargo,'(nulo)') || '=' || qtd::text, ', '), '(nenhum perfil)')
  from (
    select cargo, count(*) as qtd from public.profiles group by cargo
  ) t;
