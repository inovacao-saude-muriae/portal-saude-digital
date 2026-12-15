-- ============================================================================
-- VERIFICAÇÃO DO BANCO OFICIAL — SOMENTE LEITURA
-- Portal Saúde Digital Muriaé · módulo de adoção do CCZ
-- ============================================================================
-- Como usar:
--   1. Supabase → SQL Editor → New query
--   2. Cole este arquivo inteiro e clique em Run
--   3. Copie o resultado e me envie (não há dados pessoais na saída)
--
-- GARANTIAS DESTE ARQUIVO:
--   • Não cria, não altera e não apaga nada (só SELECT / informação de catálogo).
--   • Não lê nome, CPF, telefone, e-mail, endereço ou qualquer dado de adotante:
--     as tabelas com dados pessoais aparecem apenas como contagem de linhas.
--   • Não mostra nomes de animais nem conteúdo de solicitações.
--
-- Rode ANTES da migração e guarde o resultado; repita depois para comparar.
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. TABELAS DO MÓDULO
-- ─────────────────────────────────────────────────────────────────────────────
select '1. TABELAS DO MÓDULO' as bloco,
       t.tabela,
       case when c.oid is null then 'AUSENTE' else 'existe' end as situacao,
       greatest(c.reltuples::bigint, 0) as linhas_estimadas
  from (values ('ccz_animais'),
               ('adocao_solicitacoes'),
               ('ccz_animais_status_historico'),
               ('profiles')) as t(tabela)
  left join pg_class c
         on c.relname = t.tabela
        and c.relnamespace = 'public'::regnamespace
 order by t.tabela;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. ESTRUTURA DE public.ccz_animais
-- ─────────────────────────────────────────────────────────────────────────────
select '2. COLUNAS ccz_animais' as bloco,
       column_name,
       data_type,
       is_nullable,
       coalesce(column_default, '') as padrao
  from information_schema.columns
 where table_schema = 'public' and table_name = 'ccz_animais'
 order by ordinal_position;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. TIPO DO IDENTIFICADOR DOS ANIMAIS (ponto crítico da migração)
-- ─────────────────────────────────────────────────────────────────────────────
select '3. TIPO DO ID' as bloco,
       a.attname as coluna,
       format_type(a.atttypid, a.atttypmod) as tipo,
       case
         when format_type(a.atttypid, a.atttypmod) in ('uuid', 'text', 'character varying')
           then 'compatível com a migração (comparação por id::text)'
         else 'ATENÇÃO: tipo não previsto — revisar antes de migrar'
       end as compatibilidade
  from pg_attribute a
 where a.attrelid = 'public.ccz_animais'::regclass
   and a.attname in ('id', 'id_animal')
   and a.attnum > 0
   and not a.attisdropped
 order by a.attname;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. VOLUME DE DADOS (apenas contagens — nenhum dado pessoal)
-- ─────────────────────────────────────────────────────────────────────────────
select '4. VOLUME' as bloco, 'animais cadastrados' as item,
       (select count(*) from public.ccz_animais)::text as valor
union all
select '4. VOLUME', 'animais com foto',
       (select count(*) from public.ccz_animais where foto is not null and foto <> '')::text
union all
select '4. VOLUME', 'solicitações de adoção',
       (select count(*) from public.adocao_solicitacoes)::text
union all
select '4. VOLUME', 'solicitações por animal (animais distintos)',
       (select count(distinct animal_id) from public.adocao_solicitacoes)::text;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. POLÍTICAS RLS EXISTENTES
-- ─────────────────────────────────────────────────────────────────────────────
select '5. POLÍTICAS RLS' as bloco,
       tablename,
       policyname,
       cmd as operacao,
       array_to_string(roles, ', ') as papeis,
       case when cmd = 'INSERT' then 'n/a (insert usa WITH CHECK)'
            when qual is null then 'sem expressão'
            when qual like '%true%' then 'SEM FILTRO (atenção)'
            else 'com filtro' end as filtro
  from pg_policies
 where schemaname = 'public'
   and tablename in ('ccz_animais', 'adocao_solicitacoes',
                     'ccz_animais_status_historico', 'profiles')
 order by tablename, policyname;

-- RLS está ligada nas tabelas?
select '5. RLS ATIVA' as bloco, c.relname as tabela, c.relrowsecurity as rls_ligada
  from pg_class c
 where c.relnamespace = 'public'::regnamespace
   and c.relname in ('ccz_animais', 'adocao_solicitacoes',
                     'ccz_animais_status_historico', 'profiles')
 order by c.relname;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. FUNÇÕES E PERMISSÕES EXISTENTES
-- ─────────────────────────────────────────────────────────────────────────────
select '6. FUNÇÕES' as bloco,
       p.proname as funcao,
       pg_get_function_identity_arguments(p.oid) as argumentos,
       p.prosecdef as security_definer,
       coalesce(array_to_string(p.proconfig, ', '), '(search_path padrão)') as configuracao
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname like 'ccz%'
 order by p.proname;

-- Quem pode executar cada função (public/anon/authenticated/service_role)
select '6. PERMISSÕES DE FUNÇÃO' as bloco,
       p.proname as funcao,
       has_function_privilege('public', p.oid, 'EXECUTE') as public_pode,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_pode,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_pode
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname like 'ccz%'
 order by p.proname;

-- Permissões de tabela para anon (a chave pública do site)
select '6. PERMISSÕES ANON' as bloco,
       table_name as tabela,
       string_agg(privilege_type, ', ' order by privilege_type) as privilegios
  from information_schema.role_table_grants
 where table_schema = 'public'
   and grantee = 'anon'
   and table_name in ('ccz_animais', 'adocao_solicitacoes',
                      'ccz_animais_status_historico', 'profiles')
 group by table_name
 order by table_name;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. COMPATIBILIDADE COM A MIGRAÇÃO DEFINITIVA
-- ─────────────────────────────────────────────────────────────────────────────
select '7. COMPATIBILIDADE' as bloco, item, situacao
  from (
    select 'tabela ccz_animais existe' as item,
           case when to_regclass('public.ccz_animais') is not null
                then 'OK' else 'BLOQUEIA: rodar supabase-tabelas-policies.sql antes' end as situacao
    union all
    select 'tabela profiles existe',
           case when to_regclass('public.profiles') is not null
                then 'OK' else 'BLOQUEIA: criar a tabela profiles antes' end
    union all
    select 'tabela adocao_solicitacoes existe',
           case when to_regclass('public.adocao_solicitacoes') is not null
                then 'OK (a migração só ajusta políticas)'
                else 'OK: a migração cria a tabela' end
    union all
    select 'colunas de status já existem',
           case when exists (select 1 from information_schema.columns
                              where table_schema = 'public' and table_name = 'ccz_animais'
                                and column_name = 'status_adocao')
                then 'já migrado (reexecução é segura)'
                else 'não migrado (primeira aplicação)' end
    union all
    select 'tabela de histórico já existe',
           case when to_regclass('public.ccz_animais_status_historico') is not null
                then 'já migrado' else 'será criada agora' end
    union all
    select 'função ccz_alterar_status_adocao',
           case when exists (select 1 from pg_proc
                              where pronamespace = 'public'::regnamespace
                                and proname = 'ccz_alterar_status_adocao')
                then 'existe — será substituída pela versão por sessão'
                else 'será criada agora' end
    union all
    select 'schema auth (Supabase)',
           case when exists (select 1 from pg_namespace where nspname = 'auth')
                then 'OK (auth.uid() oficial preservada)'
                else 'ATENÇÃO: banco sem schema auth' end
    union all
    select 'animais que já existem',
           (select count(*)::text from public.ccz_animais) || ' (todos preservados; viram disponivel)'
  ) as v;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. STORAGE (fotografias) — apenas contagem, sem nomes de arquivo
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'Storage: schema storage ausente neste banco (normal fora do Supabase).';
  else
    raise notice 'Storage: consulta abaixo.';
  end if;
end
$$;

select '8. STORAGE' as bloco, bucket_id, count(*) as arquivos
  from storage.objects
 group by bucket_id
 order by bucket_id;

-- FIM — nenhum dado pessoal foi lido.
