-- ═══════════════════════════════════════════════════════════════════════════
-- Conferência ANTES do rollback — somente leitura
-- ═══════════════════════════════════════════════════════════════════════════
-- Rode este arquivo no SQL Editor de produção ANTES de qualquer reversão.
-- Ele não altera nada: só mostra o que existe para poder ser desfeito.
-- Guarde o resultado: é o retrato do banco no momento da publicação.

select 'estado atual' as etapa, jsonb_pretty(jsonb_build_object(
  'colunas_de_status_em_ccz_animais', (
    select coalesce(jsonb_agg(column_name order by column_name), '[]'::jsonb)
      from information_schema.columns
     where table_schema = 'public' and table_name = 'ccz_animais'
       and column_name in ('status', 'adotado_em', 'adotado_por')
  ),
  'tabela_historico_existe', to_regclass('public.ccz_animais_status_historico') is not null,
  'funcoes_do_modulo', (
    select coalesce(jsonb_agg(p.proname order by p.proname), '[]'::jsonb)
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('ccz_alterar_status_adocao', 'ccz_cargo_autorizado', 'ccz_usuario_autorizado')
  ),
  'trigger_proteger_cargo_ativa', (
    select coalesce(bool_or(t.tgenabled = 'O'), false)
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relname = 'profiles' and t.tgname = 'profiles_proteger_cargo'
  ),
  'privilegios_update_de_tabela_em_profiles', (
    select coalesce(jsonb_agg(distinct grantee order by grantee), '[]'::jsonb)
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'profiles'
       and privilege_type = 'UPDATE'
  ),
  'backup_disponivel', (
    -- as cópias têm carimbo de data/hora no nome; pega a mais recente de cada
    select coalesce(jsonb_object_agg(tabela, linhas), '{}'::jsonb)
      from (
        select regexp_replace(c.relname, '_\d{8}_\d{4}$', '') as tabela,
               (xpath('/row/n/text()',
                      query_to_xml(format('select count(*) as n from backup_privado.%I', c.relname),
                                   false, true, '')))[1]::text::bigint as linhas
          from pg_class c
         where c.relnamespace = 'backup_privado'::regnamespace
           and c.relkind = 'r'
      ) t
  )
)) as retrato_do_banco;
