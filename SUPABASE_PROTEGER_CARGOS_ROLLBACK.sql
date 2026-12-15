-- ============================================================================
-- REVERSÃO: PROTEÇÃO DO CAMPO `cargo` EM public.profiles
-- ============================================================================
-- Use SOMENTE se a proteção causar problema operacional e for preciso voltar
-- ao estado anterior. Este arquivo desfaz exatamente o que
-- SUPABASE_PROTEGER_CARGOS.sql fez — e nada além disso.
--
-- ⚠ ATENÇÃO: reverter REABRE a brecha. Usuário logado volta a poder trocar
--   o próprio cargo para 'admin' e ganhar acesso ao módulo de adoção.
--   Só reverta com o deploy revertido junto (ver ORDEM_SQL_PRODUCAO.md).
--
-- O que faz:
--   1. Remove a trigger de proteção e a função que ela usa.
--   2. Volta o privilégio de UPDATE amplo em profiles para authenticated
--      (estado original do projeto).
--   3. Não toca em dados, perfis, usuários, animais ou solicitações.
-- ============================================================================

begin;

-- 1. Trigger e função ---------------------------------------------------------
drop trigger if exists profiles_proteger_cargo on public.profiles;
drop function if exists public.profiles_proteger_cargo();

-- 2. Privilégios como estavam ------------------------------------------------
revoke all on table public.profiles from authenticated;
grant select, update on table public.profiles to authenticated;

commit;

-- 3. Conferência (esperado: UPDATE de tabela volta a existir para authenticated)
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, privilege_type;

select tgname as trigger
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where c.relname = 'profiles' and not t.tgisinternal;
