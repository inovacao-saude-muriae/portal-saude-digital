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

  -- 2.4 PROFILES (sem senhas: só o que a tabela guarda)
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
    select tablename
      from pg_tables
     where schemaname = 'backup_privado'
  loop
    execute format('alter table backup_privado.%I enable row level security', r.tablename);
    execute format('alter table backup_privado.%I force row level security', r.tablename);
    execute format('revoke all on backup_privado.%I from public, anon, authenticated', r.tablename);
  end loop;
end
$$;

-- 4. Conferência --------------------------------------------------------------
-- Tabelas de backup criadas e quantas linhas cada uma tem:
select schemaname, tablename, n_live_tup as linhas_estimadas
  from pg_stat_user_tables
 where schemaname = 'backup_privado'
 order by tablename;

-- Confirma que anon/authenticated não têm privilégio nenhum:
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'backup_privado'
   and grantee in ('anon', 'authenticated', 'PUBLIC')
 order by 1, 2;

-- ============================================================================
-- GUARDE O RESULTADO DA SEÇÃO 4 ANTES DE SEGUIR PARA A MIGRAÇÃO.
-- O carimbo aparece nos nomes das tabelas (ex.: ccz_animais_20260605_1430).
-- ============================================================================
