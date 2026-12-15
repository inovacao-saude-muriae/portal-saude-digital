-- ═══════════════════════════════════════════════════════════════════════════
-- CORRIGIR_RLS_PROFILES_PRODUCAO.sql  (versão 2 — política de SELECT por dono)
-- ═══════════════════════════════════════════════════════════════════════════
-- Objetivo: alinhar as políticas de public.profiles de PRODUÇÃO com as regras
-- homologadas no Supabase de teste.
--
-- SITUAÇÃO ENCONTRADA EM PRODUÇÃO
--   "Leitura pública de perfis"                   SELECT, TO public, USING (true)
--   "Usuários podem atualizar seu próprio perfil"  UPDATE, TO public,
--                                                  USING (auth.uid() = id),
--                                                  SEM WITH CHECK
--
-- POLÍTICAS RESULTANTES (as homologadas)
--   profiles_select_proprio  SELECT TO authenticated USING (id = auth.uid())
--   profiles_update_proprio  UPDATE TO authenticated
--                            USING (id = auth.uid()) WITH CHECK (id = auth.uid())
--
-- POR QUE ISSO NÃO QUEBRA O LOGIN
--   A única leitura de profiles feita pelo navegador é a do painel
--   (src/app/admin/login/page.js): select nome, usuario, cargo where id = <o
--   próprio usuário>, já autenticado. Com `id = auth.uid()` ela continua
--   funcionando. O resto do portal lê profiles pelo SERVIDOR, com a chave
--   service_role, que ignora RLS e não é afetado por política nenhuma.
--   Visitante anônimo passa a NÃO ler profiles — era justamente o que a
--   política "Leitura pública de perfis" permitia indevidamente.
--
-- O QUE ESTE ARQUIVO FAZ
--   1. Remove todas as políticas existentes de profiles, guardando antes uma
--      cópia em backup_privado (protegida contra acesso não autorizado).
--   2. Cria as duas políticas homologadas acima.
--   3. Preserva os GRANTs por coluna (authenticated só tem UPDATE em nome,
--      usuario e email). É o GRANT que impede a troca de cargo.
--   4. Não toca em nenhuma linha de profiles: os quatro perfis e seus cargos
--      (1 admin, 1 ccz, 2 comunicacao) ficam exatamente como estão.
--   5. Não toca na trigger profiles_proteger_cargo, em outras tabelas, no
--      Storage nem no Auth. O service_role continua operando normalmente.
--
-- SEGURANÇA DE EXECUÇÃO
--   - Transacional: qualquer erro desfaz tudo (begin ... commit).
--   - Idempotente: pode rodar quantas vezes for preciso.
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

-- O schema fica fora dos "Exposed schemas": não é alcançável pela API REST.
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

-- Proteção da tabela de histórico, em quatro camadas:
--   a) RLS ligada E forçada (vale até para o dono da tabela);
--   b) nenhum privilégio para public/anon/authenticated;
--   c) privilégio de tabela só para postgres e service_role (leitura);
--   d) revogação do padrão para tabelas futuras do schema.
alter table backup_privado.profiles_policies_antes_correcao enable row level security;
alter table backup_privado.profiles_policies_antes_correcao force row level security;
revoke all on backup_privado.profiles_policies_antes_correcao
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select on backup_privado.profiles_policies_antes_correcao to service_role';
  end if;
end
$$;

alter default privileges in schema backup_privado
  revoke all on tables from public, anon, authenticated;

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

-- Cada pessoa logada lê apenas o próprio perfil.
-- É exatamente a consulta que o painel faz depois do login.
create policy profiles_select_proprio
  on public.profiles for select
  to authenticated
  using (id = auth.uid());

-- Cada pessoa logada altera apenas a própria linha.
-- USING escolhe a linha; WITH CHECK valida o conteúdo novo (explícito).
create policy profiles_update_proprio
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. PRESERVAR AS RESTRIÇÕES POR COLUNA (conferência, não alteração)
-- ─────────────────────────────────────────────────────────────────────────────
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

  -- mínimo necessário: o painel lê o próprio perfil e edita dados pessoais
  execute 'grant select on public.profiles to authenticated';
  execute 'grant update (nome, usuario, email) on public.profiles to authenticated';
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. NADA É FEITO COM AS LINHAS DE profiles NEM COM A TRIGGER
-- ─────────────────────────────────────────────────────────────────────────────
-- Este arquivo não contém INSERT/UPDATE/DELETE em public.profiles e não
-- altera profiles_proteger_cargo. Os quatro usuários e seus cargos permanecem.

commit;

-- ═══════════════════════════════════════════════════════════════════════════
-- CONFERÊNCIA (execute depois, fora da transação)
-- ═══════════════════════════════════════════════════════════════════════════

-- C1. Políticas em profiles — esperado exatamente estas duas:
--     profiles_select_proprio  SELECT  {authenticated}  (id = auth.uid())
--     profiles_update_proprio  UPDATE  {authenticated}  USING e WITH CHECK
select 'C1 políticas' as etapa, policyname, cmd, roles::text,
       coalesce(qual, '-') as using_expr, coalesce(with_check, '-') as with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'profiles'
 order by cmd, policyname;

-- C2. Privilégios por coluna — esperado UPDATE só em nome, usuario, email
select 'C2 privilégios por coluna' as etapa, grantee, column_name, privilege_type
  from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, column_name;

-- C3. Privilégio de tabela — esperado: nenhuma linha
select 'C3 privilégio de tabela' as etapa, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'profiles'
   and privilege_type in ('UPDATE', 'INSERT', 'DELETE')
 order by grantee, privilege_type;

-- C4. Trigger de proteção do cargo continua ativa — esperado tgenabled = O
select 'C4 trigger do cargo' as etapa, t.tgname, t.tgenabled
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where c.relname = 'profiles' and not t.tgisinternal;

-- C5. Usuários e cargos — esperado 1 admin, 1 ccz, 2 comunicacao
select 'C5 usuários e cargos' as etapa, cargo, count(*) as total
  from public.profiles
 group by cargo
 order by cargo;

-- C6. A tabela de histórico das políticas está protegida?
--     Esperado: rls_ligada e rls_forcada = true e zero privilégios para
--     public/anon/authenticated.
select 'C6 proteção do histórico' as etapa,
       c.relrowsecurity as rls_ligada,
       c.relforcerowsecurity as rls_forcada,
       (select count(*)
          from information_schema.role_table_grants
         where table_schema = 'backup_privado'
           and table_name = 'profiles_policies_antes_correcao'
           and grantee in ('anon', 'authenticated', 'PUBLIC')) as privilegios_indevidos
  from pg_class c
 where c.relnamespace = 'backup_privado'::regnamespace
   and c.relname = 'profiles_policies_antes_correcao';
