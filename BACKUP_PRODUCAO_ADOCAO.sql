-- ============================================================================
-- BACKUP DAS TABELAS DO MÓDULO DE ADOÇÃO — SCHEMA PRIVADO
-- Portal Saúde Digital Muriaé · executar no SQL Editor do Supabase OFICIAL
-- ============================================================================
-- O que este arquivo faz:
--   Copia as tabelas do módulo para o schema `backup_privado`, com data no nome.
--   Nada é apagado, alterado ou movido das tabelas originais.
--
-- Por que o schema é privado:
--   • O Supabase só expõe pela API os schemas listados em "Exposed schemas"
--     (por padrão: public, graphql_public). `backup_privado` não está lá, então
--     a chave pública do site NÃO alcança as cópias.
--   • Além disso, RLS é ligada nas cópias e todo privilégio é revogado de
--     anon e authenticated. Só o dono do banco (SQL Editor / service_role) lê.
--   • O schema auth também não é exposto.
--
-- Ordem recomendada: rodar ANTES da migração supabase-adocao-status.sql.
-- Seguro para rodar mais de uma vez (usa o mesmo carimbo de data).
-- ============================================================================

-- 1. Schema privado -----------------------------------------------------------
create schema if not exists backup_privado;

comment on schema backup_privado is
  'Backups internos do Portal Saúde Digital. Não exposto pela API.';

revoke all on schema backup_privado from public;
revoke all on schema backup_privado from anon, authenticated;

-- Ninguém além do dono pode criar objetos aqui.
alter default privileges in schema backup_privado revoke all on tables from public;
alter default privileges in schema backup_privado revoke all on tables from anon, authenticated;

-- 2. Cópias ------------------------------------------------------------------
-- Carimbo único desta execução (usado nos nomes das tabelas).
do $$
declare
  v_carimbo text := to_char(now() at time zone 'America/Sao_Paulo', 'YYYYMMDD_HH24MI');
begin
  -- 2.1 ANIMAIS (cadastro, fotos e relacionamentos preservados)
  if to_regclass('public.ccz_animais') is not null then
    execute format(
      'create table if not exists backup_privado.ccz_animais_%s as
         select * from public.ccz_animais', v_carimbo);
    raise notice 'Backup criado: backup_privado.ccz_animais_%', v_carimbo;
  else
    raise notice 'public.ccz_animais não existe: nada a copiar.';
  end if;

  -- 2.2 SOLICITAÇÕES DE ADOÇÃO (contêm dados pessoais — ficam no schema privado)
  if to_regclass('public.adocao_solicitacoes') is not null then
    execute format(
      'create table if not exists backup_privado.adocao_solicitacoes_%s as
         select * from public.adocao_solicitacoes', v_carimbo);
    raise notice 'Backup criado: backup_privado.adocao_solicitacoes_%', v_carimbo;
  else
    raise notice 'public.adocao_solicitacoes não existe: nada a copiar.';
  end if;

  -- 2.3 HISTÓRICO DE STATUS (se a migração já tiver rodado antes)
  if to_regclass('public.ccz_animais_status_historico') is not null then
    execute format(
      'create table if not exists backup_privado.ccz_animais_status_historico_%s as
         select * from public.ccz_animais_status_historico', v_carimbo);
    raise notice 'Backup criado: backup_privado.ccz_animais_status_historico_%', v_carimbo;
  else
    raise notice 'Histórico ainda não existe (primeira migração): nada a copiar.';
  end if;

  -- 2.4 AUTH.USERS (necessário para preservar o relacionamento profiles.id)
  -- Copia apenas colunas de identificação: NUNCA hash de senha, token ou
  -- segredo. Em banco sem schema auth (teste local) a cópia é ignorada.
  if to_regclass('auth.users') is not null then
    -- Só as colunas de identificação que existirem (nada de senha/token).
    execute format(
      'create table if not exists backup_privado.auth_users_%s as
         select %s from auth.users',
      v_carimbo,
      (select string_agg(format('%I', column_name), ', ' order by ordinal_position)
         from information_schema.columns
        where table_schema = 'auth' and table_name = 'users'
          and column_name in ('id', 'email', 'created_at', 'email_confirmed_at',
                              'last_sign_in_at', 'raw_user_meta_data')));
    raise notice 'Backup criado: backup_privado.auth_users_% (sem senhas)', v_carimbo;
  else
    raise notice 'schema auth ausente: auth.users não copiada.';
  end if;

  -- 2.5 PROFILES (id, nome, usuario, email, cargo)
  if to_regclass('public.profiles') is not null then
    execute format(
      'create table if not exists backup_privado.profiles_%s as
         select * from public.profiles', v_carimbo);
    raise notice 'Backup criado: backup_privado.profiles_%', v_carimbo;
  end if;
end
$$;

-- 3. Proteção das cópias ------------------------------------------------------
-- RLS ligada + nenhum privilégio para a chave pública e para usuários logados.
do $$
declare
  r record;
begin
  for r in
    select c.relname as tablename
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'backup_privado'
       and c.relkind = 'r'
  loop
    execute format('alter table backup_privado.%I enable row level security', r.tablename);
    execute format('alter table backup_privado.%I force row level security', r.tablename);
    execute format('revoke all on backup_privado.%I from public, anon, authenticated', r.tablename);
  end loop;
end
$$;

-- 4. Conferência --------------------------------------------------------------
-- 4.1 O que foi criado
select schemaname, relname as tabela, n_live_tup as linhas_estimadas
  from pg_stat_user_tables
 where schemaname = 'backup_privado'
 order by relname;

-- 4.2 CONTAGEM EXATA e comparação com a origem (o que importa para aprovar)
do $$
declare
  r      record;
  v_origem  bigint;
  v_backup  bigint;
  v_tabela  text;
begin
  raise notice '--- conferência de contagem (origem x backup) ---';
  for r in
    select c.relname as tablename
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'backup_privado'
       and c.relkind = 'r'
     order by c.relname
  loop
    v_tabela := r.tablename;
    execute format('select count(*) from backup_privado.%I', v_tabela) into v_backup;

    -- tabela de origem = nome sem o sufixo _AAAAMMDD_HHMM
    v_origem := null;
    if v_tabela like 'ccz_animais\_%' and v_tabela not like 'ccz_animais\_status\_%' then
      execute 'select count(*) from public.ccz_animais' into v_origem;
    elsif v_tabela like 'ccz_animais\_status\_historico\_%' then
      execute 'select count(*) from public.ccz_animais_status_historico' into v_origem;
    elsif v_tabela like 'adocao\_solicitacoes\_%' then
      execute 'select count(*) from public.adocao_solicitacoes' into v_origem;
    elsif v_tabela like 'profiles\_%' then
      execute 'select count(*) from public.profiles' into v_origem;
    elsif v_tabela like 'auth\_users\_%' then
      execute 'select count(*) from auth.users' into v_origem;
    end if;

    raise notice '%-45s backup=% origem=% %', v_tabela, v_backup, v_origem,
      case when v_origem is null then '(sem origem para comparar)'
           when v_backup = v_origem then 'OK'
           else 'DIFERENTE - NAO SEGUIR' end;
  end loop;
  raise notice '--- fim da conferência ---';
end
$$;

-- 4.3 Confirma que anon/authenticated não têm privilégio nenhum nas cópias:
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'backup_privado'
   and grantee in ('anon', 'authenticated', 'PUBLIC')
 order by 1, 2;

-- ============================================================================
-- GUARDE O RESULTADO DA SEÇÃO 4 (mensagens NOTICE + esta consulta).
-- O carimbo aparece nos nomes das tabelas (ex.: ccz_animais_20260605_1430).
-- Só siga para a migração se TODAS as linhas disserem OK.
-- ============================================================================
