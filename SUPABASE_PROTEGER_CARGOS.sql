-- ============================================================================
-- PROTEÇÃO DO CAMPO `cargo` EM public.profiles
-- Portal Saúde Digital Muriaé · correção de elevação de privilégios
-- ============================================================================
-- PROBLEMA QUE ESTE ARQUIVO RESOLVE
--   A política "profiles_update_proprio" (for update to authenticated
--   using (id = auth.uid())) permite que QUALQUER usuário logado altere
--   QUALQUER coluna da própria linha — inclusive `cargo`. Com isso, um
--   usuário 'comunicacao' se promove a 'admin' e passa a ser autorizado
--   no módulo de adoção do CCZ (public.ccz_usuario_autorizado()).
--   RLS controla LINHAS; quem controla COLUNAS é o GRANT.
--
-- O QUE ESTE ARQUIVO FAZ (e só isso)
--   1. Revoga todo privilégio de anon/PUBLIC em public.profiles.
--   2. Troca o UPDATE amplo de `authenticated` por UPDATE **por coluna**:
--      apenas nome, usuario e email (dados pessoais do próprio perfil).
--      `cargo` deixa de ser gravável pelo navegador.
--   3. Mantém a LEITURA do próprio perfil (o login depende dela).
--   4. Reforça as funções de permissão: EXECUTE só para authenticated e
--      service_role; e `ccz_usuario_autorizado` passa a devolver falso
--      quando não há sessão (nunca confia em papel de banco).
--   5. Garante que a trigger de criação de perfil continua funcionando
--      (roda como SECURITY DEFINER, dono da função).
--
-- O QUE NÃO FAZ
--   • Não cria cargos, não muda a matriz de permissões.
--   • Não apaga nenhum perfil, usuário, animal ou solicitação.
--   • Não mexe em auth.users, em senhas ou em políticas de outras tabelas.
--   • Não altera o serviço_role: o servidor (rotas /api) continua podendo
--     trocar cargo, porque é ele que valida quem é administrador.
--
-- IDEMPOTENTE: pode rodar mais de uma vez sem efeito colateral.
-- REVERSÃO: SUPABASE_PROTEGER_CARGOS_ROLLBACK.sql (mesma pasta).
--
-- ORDEM EM PRODUÇÃO: depois de supabase-adocao-status.sql e antes do deploy
-- que valida cargo no servidor. Ver ORDEM_SQL_PRODUCAO.md.
-- ============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. PRÉ-REQUISITOS
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'Tabela public.profiles não existe. Nada a proteger.';
  end if;

  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'profiles'
                    and column_name = 'cargo') then
    raise exception 'A coluna profiles.cargo não existe. Verifique o schema antes de continuar.';
  end if;

  if to_regrole('anon') is null or to_regrole('authenticated') is null then
    raise exception 'Papéis anon/authenticated ausentes: este arquivo é para projeto Supabase.';
  end if;
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. NENHUM PRIVILÉGIO PARA VISITANTE NEM PARA "PUBLIC" (herança)
-- ─────────────────────────────────────────────────────────────────────────────
-- PUBLIC é herdado por TODOS os papéis, inclusive anon. Revogar de PUBLIC
-- remove qualquer concessão implícita que exista.
revoke all on table public.profiles from public;
revoke all on table public.profiles from anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. USUÁRIO LOGADO: LÊ O PRÓPRIO PERFIL, EDITA SÓ OS DADOS PESSOAIS
-- ─────────────────────────────────────────────────────────────────────────────
-- Remove o UPDATE amplo (era o que permitia trocar `cargo`).
revoke all on table public.profiles from authenticated;

-- Leitura: necessária para o login carregar nome/cargo do usuário logado
-- (a política profiles_select_proprio restringe à própria linha).
grant select on table public.profiles to authenticated;

-- Escrita: SOMENTE colunas de dados pessoais. `cargo`, `id` e `created_at`
-- ficam fora da lista e, portanto, não são graváveis pelo navegador.
grant update (nome, usuario, email) on table public.profiles to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. DEFESA EM PROFUNDIDADE: TRIGGER QUE BARRA MUDANÇA DE CARGO
-- ─────────────────────────────────────────────────────────────────────────────
-- O grant por coluna já impede; a trigger garante mesmo que alguém conceda
-- UPDATE amplo no futuro. Só bloqueia quando há SESSÃO de usuário
-- (auth.uid() não nulo): o servidor com service_role tem auth.uid() nulo e
-- continua podendo trocar cargo — é ele que valida o administrador.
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. FUNÇÕES DE PERMISSÃO: EXECUTE SÓ PARA QUEM PRECISA
-- ─────────────────────────────────────────────────────────────────────────────
-- (Se a migração de adoção já rodou, os revokes abaixo são reafirmação.)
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 4.1 A TRIGGER DE CRIAÇÃO DE PERFIL NÃO LÊ CARGO DOS METADADOS DO AUTH
-- ─────────────────────────────────────────────────────────────────────────────
-- A versão original da função fazia:
--     coalesce(new.raw_user_meta_data ->> 'cargo', 'comunicacao')
-- raw_user_meta_data é escrito pelo PRÓPRIO usuário (auth.updateUser({data})).
-- Quem cria a conta informando {"cargo":"admin"} nascia com perfil de
-- administrador — elevação de privilégio na criação do usuário.
-- Aqui o cargo passa a ser SEMPRE 'comunicacao'; administradores são
-- definidos depois, pelo painel (/api/usuarios), que exige sessão de gestor.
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
          -- cargo NUNCA vem dos metadados: usuário novo é sempre comunicacao
          'comunicacao'
        )
        on conflict (id) do nothing;
        return new;
      end
      $body$;
    $fn$;
    raise notice 'profiles_criar_perfil(): cargo fixo em comunicacao (metadados ignorados).';
  else
    raise warning 'profiles_criar_perfil() nao existe neste banco: nada a ajustar.';
  end if;
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. TRIGGER DE CRIAÇÃO DE PERFIL (SECURITY DEFINER) CONTINUA FUNCIONANDO
-- ─────────────────────────────────────────────────────────────────────────────
-- A função grava em profiles como DONO (não como authenticated), então os
-- grants acima não a atingem. Confere apenas se ela existe e tem search_path.
do $$
begin
  if exists (select 1 from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname = 'profiles_criar_perfil') then
    if not exists (select 1 from pg_proc
                    where pronamespace = 'public'::regnamespace
                      and proname = 'profiles_criar_perfil'
                      and proconfig is not null) then
      raise warning 'profiles_criar_perfil() sem search_path fixo: recomenda-se fixar.';
    end if;
  end if;
end
$$;

commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. CONFERÊNCIA (execute depois, fora da transação)
-- ─────────────────────────────────────────────────────────────────────────────
-- 6.1 Privilégios de tabela de profiles (esperado: só authenticated/select)
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, privilege_type;

-- 6.2 Privilégios POR COLUNA (esperado: authenticated/update em nome, usuario, email)
select grantee, column_name, privilege_type
  from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'profiles'
 order by grantee, privilege_type, column_name;

-- 6.3 A trigger está no lugar?
select tgname as trigger, tgenabled
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where c.relname = 'profiles' and not t.tgisinternal;

-- 6.4 Nenhum perfil mudou de cargo:
select cargo, count(*) as total
  from public.profiles
 group by cargo
 order by cargo;

-- 6.5 A trigger de criação não lê mais cargo dos metadados
--     (esperado: prosrc NÃO contém raw_user_meta_data ->> 'cargo')
select p.proname,
       (p.prosrc like '%raw_user_meta_data%''cargo''%') as ainda_le_cargo_dos_metadados,
       (p.prosrc like '%''comunicacao''%') as cargo_fixo_comunicacao
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname = 'profiles_criar_perfil';
