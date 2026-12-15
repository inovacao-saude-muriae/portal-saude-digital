-- ═══════════════════════════════════════════════════════════════════════════
-- CORRIGIR_RLS_PROFILES_PRODUCAO.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- Objetivo: alinhar as políticas de public.profiles de PRODUÇÃO com as regras
-- homologadas no Supabase de teste.
--
-- SITUAÇÃO ENCONTRADA EM PRODUÇÃO
--   "Leitura pública de perfis"                  SELECT, TO public, USING (true)
--   "Usuários podem atualizar seu próprio perfil" UPDATE, TO public,
--                                                USING (auth.uid() = id),
--                                                SEM WITH CHECK
--
-- PROBLEMA
--   1. A política de UPDATE vale para PUBLIC — inclui o papel anon.
--   2. Falta o WITH CHECK: a linha é escolhida pelo USING, mas o NOVO conteúdo
--      não é validado (no PostgreSQL o USING é reutilizado quando falta o
--      WITH CHECK, o que é aceitável, mas deixa a intenção implícita).
--   3. O nome é diferente do homologado, por isso a conferência automática
--      (que procura por nome/estrutura) não reconhece o padrão.
--
-- O QUE ESTE ARQUIVO FAZ
--   1. Remove as políticas antigas de profiles (as duas acima, e qualquer outra
--      política de INSERT/DELETE/UPDATE/SELECT que exista na tabela).
--   2. Cria as políticas homologadas, com nome explícito e alvo explícito:
--        - profiles_leitura_publica  : SELECT para anon e authenticated
--        - profiles_update_proprio   : UPDATE para authenticated,
--                                      USING + WITH CHECK (id = auth.uid())
--   3. NÃO toca em privilégios: os GRANTs por coluna continuam como estão
--      (authenticated só tem UPDATE em nome, usuario e email). É o GRANT que
--      impede a troca de cargo, e ele permanece intacto.
--   4. NÃO cria, altera nem remove usuários. Os quatro perfis e seus cargos
--      (1 admin, 1 ccz, 2 comunicacao) ficam exatamente como estão.
--   5. NÃO toca em outras tabelas, no Storage nem no Auth. O servidor continua
--      operando com service_role, que ignora RLS e não é afetado por política.
--
-- SEGURANÇA DE EXECUÇÃO
--   - Transacional: qualquer erro desfaz tudo (begin ... commit).
--   - Idempotente: pode rodar quantas vezes for preciso.
--   - Antes de remover, guarda as políticas atuais numa tabela de histórico
--     em backup_privado, para poder recriá-las se necessário.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. PRÉ-REQUISITOS
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'public.profiles não existe neste banco.';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'profiles' and column_name = 'cargo'
  ) then
    raise exception 'a coluna profiles.cargo não existe: este banco não é o esperado.';
  end if;
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. HISTÓRICO DAS POLÍTICAS ATUAIS (antes de remover)
-- ─────────────────────────────────────────────────────────────────────────────
create schema if not exists backup_privado;
revoke all on schema backup_privado from public, anon, authenticated;

create table if not exists backup_privado.profiles_policies_antes_correcao (
  guardado_em   timestamptz default now(),
  policyname    text,
  cmd           text,
  roles         text[],
  qual          text,
  with_check    text
);

insert into backup_privado.profiles_policies_antes_correcao
       (policyname, cmd, roles, qual, with_check)
select policyname, cmd, roles::text[], qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'profiles';

alter table backup_privado.profiles_policies_antes_correcao enable row level security;
alter table backup_privado.profiles_policies_antes_correcao force row level security;
revoke all on backup_privado.profiles_policies_antes_correcao from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. REMOVER AS POLÍTICAS ANTIGAS (todas as de profiles)
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  p record;
begin
  for p in
    select policyname from pg_policies
     where schemaname = 'public' and tablename = 'profiles'
  loop
    execute format('drop policy if exists %I on public.profiles', p.policyname);
    raise notice 'política removida: %', p.policyname;
  end loop;
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. CRIAR AS POLÍTICAS HOMOLOGADAS
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.profiles enable row level security;

-- Leitura: o site precisa mostrar nome/cargo de quem aparece publicamente.
-- A leitura de e-mail e da lista completa continua sendo feita pelo servidor
-- (service_role), que ignora RLS.
create policy "profiles_leitura_publica"
  on public.profiles for select
  to anon, authenticated
  using (true);

-- Atualização: cada pessoa logada só altera a PRÓPRIA linha.
-- USING escolhe a linha; WITH CHECK valida o conteúdo novo.
create policy "profiles_update_proprio"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. PRESERVAR AS RESTRIÇÕES POR COLUNA (conferência, não alteração)
-- ─────────────────────────────────────────────────────────────────────────────
-- O que impede a troca de cargo é o GRANT por coluna, que já está correto em
-- produção. Aqui só conferimos; se algo tiver escapado, corrigimos:
do $$
declare
  v_update_tabela int;
begin
  select count(*) into v_update_tabela
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'profiles'
     and privilege_type = 'UPDATE'
     and grantee in ('anon', 'authenticated', 'PUBLIC');

  if v_update_tabela > 0 then
    execute 'revoke update on public.profiles from public, anon, authenticated';
    raise notice 'UPDATE de tabela removido de public/anon/authenticated.';
  end if;

  -- garante o mínimo necessário para o login e a edição de dados pessoais
  execute 'grant select on public.profiles to authenticated';
  execute 'grant update (nome, usuario, email) on public.profiles to authenticated';
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. NENHUMA LINHA DE profiles É TOCADA
-- ─────────────────────────────────────────────────────────────────────────────
-- Este arquivo não contém INSERT/UPDATE/DELETE em public.profiles.
-- Os quatro usuários e seus cargos permanecem iguais.

commit;

-- ═══════════════════════════════════════════════════════════════════════════
-- CONFERÊNCIA (execute depois, fora da transação)
-- ═══════════════════════════════════════════════════════════════════════════
select 'políticas em profiles' as etapa, policyname, cmd, roles::text, qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'profiles'
 order by cmd, policyname;

select 'privilégios por coluna' as etapa, grantee, column_name, privilege_type
  from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, column_name;

select 'privilégio de tabela (esperado: nenhum UPDATE)' as etapa,
       grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'profiles'
   and privilege_type in ('UPDATE', 'INSERT', 'DELETE')
 order by grantee, privilege_type;

select 'usuários e cargos (esperado: 1 admin, 1 ccz, 2 comunicacao)' as etapa,
       cargo, count(*) as total
  from public.profiles
 group by cargo
 order by cargo;
