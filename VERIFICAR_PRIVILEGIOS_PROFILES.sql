-- ============================================================================
-- PROFILES: HÁ ELEVAÇÃO INDEVIDA DE PRIVILÉGIOS?
-- Portal Saúde Digital Muriaé · SOMENTE LEITURA · resultado em JSON único
-- ============================================================================
-- Objetivo: provar (ou refutar) que um usuário autenticado qualquer consegue
-- alterar o próprio `cargo` em public.profiles e, com isso, ganhar acesso ao
-- módulo de adoção do CCZ.
--
-- Nada é escrito no banco: só catálogo (pg_policies, information_schema).
-- Nenhum dado pessoal é lido — apenas nomes de política, papéis e contagens.
-- ============================================================================

with
politicas as (
  select coalesce(jsonb_agg(jsonb_build_object(
           'politica', policyname,
           'operacao', cmd,
           'papeis', array_to_string(roles, ', '),
           'expressao_using', coalesce(qual, '-'),
           'expressao_check', coalesce(with_check, '-')
         ) order by policyname), '[]'::jsonb) as dados
    from pg_policies
   where schemaname = 'public' and tablename = 'profiles'
),
grants_tabela as (
  select coalesce(jsonb_agg(jsonb_build_object(
           'papel', grantee,
           'privilegio', privilege_type
         ) order by grantee, privilege_type), '[]'::jsonb) as dados
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'profiles'
     and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
),
grants_coluna as (
  select coalesce(jsonb_agg(jsonb_build_object(
           'papel', grantee,
           'coluna', column_name,
           'privilegio', privilege_type
         ) order by grantee, column_name, privilege_type), '[]'::jsonb) as dados
    from information_schema.column_privileges
   where table_schema = 'public' and table_name = 'profiles'
     and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
),
veredito as (
  select jsonb_build_object(
    -- 1) existe alguma política de UPDATE em profiles para usuário logado?
    'existe_politica_update_authenticated', exists (
      select 1 from pg_policies
       where schemaname = 'public' and tablename = 'profiles'
         and cmd = 'UPDATE'
         and ('authenticated' = any(roles) or 'public' = any(roles))
    ),
    -- 2) essa política restringe a linha à própria pessoa?
    'update_so_na_propria_linha', not exists (
      select 1 from pg_policies
       where schemaname = 'public' and tablename = 'profiles'
         and cmd = 'UPDATE'
         and ('authenticated' = any(roles) or 'public' = any(roles))
         and (coalesce(qual, '') not like '%auth.uid()%'
              or coalesce(with_check, '') not like '%auth.uid()%')
    ),
    -- 3) existe restrição por coluna? (RLS NÃO controla coluna)
    'existe_restricao_por_coluna', exists (
      select 1 from information_schema.column_privileges
       where table_schema = 'public' and table_name = 'profiles'
         and grantee = 'authenticated' and privilege_type = 'UPDATE'
    ),
    -- 4) o cargo está protegido por alguma trigger?
    'existe_trigger_em_profiles', (
      select count(*) > 0 from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
       where c.relname = 'profiles' and not t.tgisinternal
    ),
    -- 5) RLS ligada
    'rls_ligada', coalesce((
      select relrowsecurity from pg_class
       where oid = 'public.profiles'::regclass), false)
  ) as dados
),
contagens as (
  select jsonb_build_object(
    'perfis', (select count(*) from public.profiles),
    'por_cargo', coalesce((
      select jsonb_object_agg(coalesce(cargo, '(sem cargo)'), total)
        from (select cargo, count(*) as total
                from public.profiles group by cargo) s
    ), '{}'::jsonb)
  ) as dados
)
select jsonb_pretty(jsonb_build_object(
         'gerado_em', now(),
         'banco', current_database(),
         'profiles_politicas',       (select dados from politicas),
         'profiles_grants_tabela',   (select dados from grants_tabela),
         'profiles_grants_coluna',   (select dados from grants_coluna),
         'veredito',                 (select dados from veredito),
         'contagens',                (select dados from contagens)
       )) as relatorio;
