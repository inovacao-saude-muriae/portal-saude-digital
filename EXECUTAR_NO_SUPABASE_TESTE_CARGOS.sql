-- ============================================================================
-- APLICAR A PROTEÇÃO DE CARGOS NO SUPABASE DE TESTE (HOMOLOGAÇÃO)
-- ============================================================================
-- Este arquivo é o SUPABASE_PROTEGER_CARGOS.sql pronto para colar no
-- SQL Editor do projeto de TESTE (o mesmo usado na homologação da adoção).
-- NÃO use no banco oficial: lá o arquivo é o SUPABASE_PROTEGER_CARGOS.sql,
-- executado na ordem definida em ORDEM_SQL_PRODUCAO.md.
--
-- Antes de rodar, confirme o diagnóstico (somente leitura):
--   VERIFICAR_PRIVILEGIOS_PROFILES.sql
-- ============================================================================

-- DIAGNÓSTICO INICIAL (somente leitura) ---------------------------------------
-- Esperado ANTES da correção: authenticated com UPDATE de TABELA (sem coluna).
select 'ANTES - privilegios de tabela' as etapa, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, privilege_type;

select 'ANTES - privilegios por coluna' as etapa, grantee, column_name, privilege_type
  from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, privilege_type, column_name;

-- CORREÇÃO -------------------------------------------------------------------
begin;

revoke all on table public.profiles from public;
revoke all on table public.profiles from anon;
revoke all on table public.profiles from authenticated;

grant select on table public.profiles to authenticated;
grant update (nome, usuario, email) on table public.profiles to authenticated;

create or replace function public.profiles_proteger_cargo()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.cargo is distinct from old.cargo
     and auth.uid() is not null
     and auth.uid() = old.id
  then
    raise exception 'O cargo do usuário só pode ser alterado por um administrador.'
      using errcode = '42501';
  end if;
  return new;
end
$$;

comment on function public.profiles_proteger_cargo() is
  'Impede que o próprio usuário altere seu cargo; administração é feita pelo servidor.';

drop trigger if exists profiles_proteger_cargo on public.profiles;

create trigger profiles_proteger_cargo
  before update on public.profiles
  for each row execute function public.profiles_proteger_cargo();

do $$
begin
  if exists (select 1 from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname = 'ccz_cargo_autorizado') then
    execute 'revoke all on function public.ccz_cargo_autorizado(text) from public, anon';
    execute 'grant execute on function public.ccz_cargo_autorizado(text) to authenticated, service_role';
  end if;

  if exists (select 1 from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname = 'ccz_usuario_autorizado') then
    execute 'revoke all on function public.ccz_usuario_autorizado() from public, anon';
    execute 'grant execute on function public.ccz_usuario_autorizado() to authenticated, service_role';
  end if;

  if exists (select 1 from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname = 'ccz_alterar_status_adocao') then
    execute 'revoke all on function public.ccz_alterar_status_adocao(text, text, text) from public, anon';
    execute 'grant execute on function public.ccz_alterar_status_adocao(text, text, text) to authenticated, service_role';
  end if;
end
$$;

-- A trigger de criação de perfil não pode ler o cargo dos metadados do Auth
-- (raw_user_meta_data é escrito pelo próprio usuário: {"cargo":"admin"} criava
--  um administrador). O cargo de quem se cadastra passa a ser sempre
-- 'comunicacao'; administradores são definidos pelo painel depois.
do $$
begin
  if exists (select 1 from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname = 'profiles_criar_perfil') then
    execute $fn$
      create or replace function public.profiles_criar_perfil()
      returns trigger
      language plpgsql
      security definer
      set search_path = pg_catalog, public, pg_temp
      as $body$
      begin
        insert into public.profiles (id, nome, usuario, email, cargo)
        values (
          new.id,
          coalesce(new.raw_user_meta_data ->> 'nome', new.email),
          coalesce(new.raw_user_meta_data ->> 'usuario', split_part(new.email, '@', 1)),
          new.email,
          'comunicacao'
        )
        on conflict (id) do nothing;
        return new;
      end
      $body$;
    $fn$;
    raise notice 'profiles_criar_perfil(): cargo fixo em comunicacao.';
  end if;
end
$$;

commit;

-- CONFERÊNCIA FINAL ----------------------------------------------------------
-- Esperado DEPOIS: authenticated só com SELECT de tabela; UPDATE apenas em
-- nome, usuario e email; nenhuma linha para anon; trigger ativa.
select 'DEPOIS - privilegios de tabela' as etapa, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, privilege_type;

select 'DEPOIS - privilegios por coluna' as etapa, grantee, column_name, privilege_type
  from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, privilege_type, column_name;

select 'DEPOIS - trigger' as etapa, tgname as trigger, tgenabled
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where c.relname = 'profiles' and not t.tgisinternal;

-- (GROUP BY explícito por cargo: o SQL Editor do Supabase não aceita a
--  referência por posição/alias em todos os casos)
select 'DEPOIS - cargos existentes (nada deve ter mudado)' as etapa,
       cargo,
       count(*) as total
  from public.profiles
 group by cargo
 order by cargo;

-- 6.5 A trigger de criação não lê mais cargo dos metadados (esperado: falso)
select 'DEPOIS - trigger de criacao de perfil' as etapa,
       (prosrc like '%raw_user_meta_data%''cargo''%') as ainda_le_cargo_dos_metadados
  from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname = 'profiles_criar_perfil';
