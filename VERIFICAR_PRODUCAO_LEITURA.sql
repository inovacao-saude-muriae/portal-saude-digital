-- ============================================================================
-- VERIFICAÇÃO DO BANCO OFICIAL — SOMENTE LEITURA · RESULTADO ÚNICO EM JSON
-- Portal Saúde Digital Muriaé · módulo de adoção do CCZ
-- ============================================================================
-- Como usar:
--   1. Supabase → SQL Editor → New query
--   2. Cole este arquivo INTEIRO e clique em Run (uma única instrução)
--   3. O resultado é UMA linha, com uma única coluna `relatorio` contendo o
--      JSON dos 8 blocos. Selecione a célula, copie e me envie o texto.
--      (Se o editor mostrar a célula truncada, use "Download CSV".)
--
-- Por que agora vem tudo junto:
--   O SQL Editor mostra apenas o resultado do ÚLTIMO comando do arquivo.
--   Por isso os 8 blocos viraram UM único SELECT que devolve uma linha com
--   JSON. Nada é escrito no banco: o arquivo só faz leitura de catálogo e
--   contagens.
--
-- PRIVACIDADE: nenhum nome, CPF, telefone, e-mail ou endereço é lido.
--   As tabelas com dados pessoais aparecem apenas como CONTAGEM de linhas.
-- ============================================================================

with
-- 1. TABELAS DO MÓDULO ------------------------------------------------------
bloco1 as (
  select jsonb_agg(jsonb_build_object(
           'tabela', t.nome,
           'situacao', case when c.oid is null then 'AUSENTE' else 'existe' end,
           'linhas_estimadas', greatest(coalesce(c.reltuples, 0), 0)
         ) order by t.nome) as dados
    from (values ('adocao_solicitacoes'),
                 ('ccz_animais'),
                 ('ccz_animais_status_historico'),
                 ('profiles')) as t(nome)
    left join pg_class c
           on c.relname = t.nome
          and c.relnamespace = 'public'::regnamespace
),
-- 2. COLUNAS DE ccz_animais -------------------------------------------------
bloco2 as (
  select jsonb_agg(jsonb_build_object(
           'coluna', column_name,
           'tipo', data_type,
           'nulo', is_nullable,
           'padrao', coalesce(column_default, '')
         ) order by ordinal_position) as dados
    from information_schema.columns
   where table_schema = 'public' and table_name = 'ccz_animais'
),
-- 3. TIPO DO IDENTIFICADOR --------------------------------------------------
bloco3 as (
  select jsonb_agg(jsonb_build_object(
           'coluna', a.attname,
           'tipo', format_type(a.atttypid, a.atttypmod),
           'compativel', format_type(a.atttypid, a.atttypmod)
                         in ('uuid', 'text', 'character varying')
         ) order by a.attname) as dados
    from pg_attribute a
   where a.attrelid = 'public.ccz_animais'::regclass
     and a.attname in ('id', 'id_animal')
     and a.attnum > 0
     and not a.attisdropped
),
-- 4. VOLUME (somente contagens) ---------------------------------------------
bloco4 as (
  select jsonb_build_object(
           'animais', (select count(*) from public.ccz_animais),
           'animais_com_foto', (select count(*) from public.ccz_animais
                                 where foto is not null and foto <> ''),
           'solicitacoes', (select count(*) from public.adocao_solicitacoes),
           'animais_com_solicitacao', (select count(distinct animal_id)
                                         from public.adocao_solicitacoes)
         ) as dados
),
-- 5. RLS --------------------------------------------------------------------
bloco5 as (
  select jsonb_build_object(
           'politicas', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'tabela', tablename,
                      'politica', policyname,
                      'operacao', cmd,
                      'papeis', array_to_string(roles, ', '),
                      'filtro', case when cmd = 'INSERT' then 'n/a (usa WITH CHECK)'
                                     when qual is null then 'sem expressao'
                                     when qual like '%true%' then 'SEM FILTRO (atencao)'
                                     else 'com filtro' end
                    ) order by tablename, policyname)
               from pg_policies
              where schemaname = 'public'
                and tablename in ('ccz_animais', 'adocao_solicitacoes',
                                  'ccz_animais_status_historico', 'profiles')
           ), '[]'::jsonb),
           'rls_ligada', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'tabela', c.relname,
                      'ligada', c.relrowsecurity)
                    order by c.relname)
               from pg_class c
              where c.relnamespace = 'public'::regnamespace
                and c.relname in ('ccz_animais', 'adocao_solicitacoes',
                                  'ccz_animais_status_historico', 'profiles')
           ), '[]'::jsonb)
         ) as dados
),
-- 6. FUNÇÕES E PERMISSÕES ---------------------------------------------------
bloco6 as (
  select jsonb_build_object(
           'funcoes', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'funcao', p.proname,
                      'argumentos', pg_get_function_identity_arguments(p.oid),
                      'security_definer', p.prosecdef,
                      'configuracao', coalesce(array_to_string(p.proconfig, ', '),
                                               '(search_path padrao)'),
                      'public_pode', has_function_privilege('public', p.oid, 'EXECUTE'),
                      'anon_pode', has_function_privilege('anon', p.oid, 'EXECUTE'),
                      'authenticated_pode', has_function_privilege('authenticated', p.oid, 'EXECUTE')
                    ) order by p.proname)
               from pg_proc p
              where p.pronamespace = 'public'::regnamespace
                and p.proname like 'ccz%'
           ), '[]'::jsonb),
           'permissoes_anon', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'tabela', g.table_name,
                      'privilegios', g.privilegios)
                    order by g.table_name)
               from (select table_name,
                            string_agg(privilege_type, ', ' order by privilege_type) as privilegios
                       from information_schema.role_table_grants
                      where table_schema = 'public'
                        and grantee = 'anon'
                        and table_name in ('ccz_animais', 'adocao_solicitacoes',
                                           'ccz_animais_status_historico', 'profiles')
                      group by table_name) g
           ), '[]'::jsonb)
         ) as dados
),
-- 7. COMPATIBILIDADE COM A MIGRAÇÃO -----------------------------------------
bloco7 as (
  select jsonb_agg(jsonb_build_object('item', item, 'situacao', situacao)
                   order by ordem) as dados
    from (
      select 1 as ordem, 'tabela ccz_animais existe' as item,
             case when to_regclass('public.ccz_animais') is not null
                  then 'OK' else 'BLOQUEIA: rodar supabase-tabelas-policies.sql antes' end as situacao
      union all
      select 2, 'tabela profiles existe',
             case when to_regclass('public.profiles') is not null
                  then 'OK' else 'BLOQUEIA: criar a tabela profiles antes' end
      union all
      select 3, 'tabela adocao_solicitacoes existe',
             case when to_regclass('public.adocao_solicitacoes') is not null
                  then 'OK (a migracao so ajusta politicas)'
                  else 'OK: a migracao cria a tabela' end
      union all
      select 4, 'colunas de status ja existem',
             case when exists (select 1 from information_schema.columns
                                where table_schema = 'public' and table_name = 'ccz_animais'
                                  and column_name = 'status_adocao')
                  then 'ja migrado (reexecucao e segura)'
                  else 'nao migrado (primeira aplicacao)' end
      union all
      select 5, 'tabela de historico ja existe',
             case when to_regclass('public.ccz_animais_status_historico') is not null
                  then 'ja migrado' else 'sera criada agora' end
      union all
      select 6, 'funcao ccz_alterar_status_adocao',
             case when exists (select 1 from pg_proc
                                where pronamespace = 'public'::regnamespace
                                  and proname = 'ccz_alterar_status_adocao')
                  then 'existe - sera substituida pela versao por sessao'
                  else 'sera criada agora' end
      union all
      select 7, 'schema auth (Supabase)',
             case when exists (select 1 from pg_namespace where nspname = 'auth')
                  then 'OK (auth.uid() oficial preservada)'
                  else 'ATENCAO: banco sem schema auth' end
      union all
      select 8, 'animais que ja existem',
             (select count(*)::text from public.ccz_animais) || ' (todos preservados; viram disponivel)'
    ) as v
),
-- 8. STORAGE (contagem por bucket, sem nomes de arquivo) --------------------
-- Lido por catálogo + consulta dinâmica: em banco sem schema storage a
-- consulta nem chega a ser executada (evita erro de relação inexistente).
bloco8 as (
  -- A consulta em storage.objects só é MONTADA quando a tabela existe;
  -- em banco sem schema storage nada é executado e o bloco informa o motivo.
  select case
           when to_regclass('storage.objects') is null
             then jsonb_build_object('disponivel', false,
                                     'motivo', 'schema storage ausente (banco sem Supabase)')
           else jsonb_build_object('disponivel', true,
                                   'buckets', coalesce(consulta.buckets, '[]'::jsonb))
         end as dados
    from (select null::jsonb as buckets) vazio
    left join lateral (
      select (xpath('/table/row/r/text()',
                query_to_xml(
                  case when to_regclass('storage.objects') is null then 'select null::text as r'
                       else 'select coalesce(jsonb_agg(jsonb_build_object(''bucket'', bucket_id, ''arquivos'', total) order by bucket_id)::text, ''[]'') as r
                               from (select bucket_id, count(*) as total
                                       from storage.objects group by bucket_id) s'
                  end,
                  false, false, '')))[1]::text::jsonb as buckets
    ) consulta on true
),
-- 9. RESULTADO CONSOLIDADO ---------------------------------------------------
relatorio as (
  select jsonb_pretty(jsonb_build_object(
         'gerado_em', now(),
         'banco', current_database(),
         'versao_postgres', version(),
         'bloco_1_tabelas',          (select dados from bloco1),
         'bloco_2_colunas_animais',  (select dados from bloco2),
         'bloco_3_tipo_id',          (select dados from bloco3),
         'bloco_4_volume',           (select dados from bloco4),
         'bloco_5_rls',              (select dados from bloco5),
         'bloco_6_funcoes',          (select dados from bloco6),
         'bloco_7_compatibilidade',  (select dados from bloco7),
         'bloco_8_storage',          (select dados from bloco8)
       )) as saida
)
select saida as relatorio from relatorio;
