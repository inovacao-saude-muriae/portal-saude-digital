-- ═══════════════════════════════════════════════════════════════════════════
-- DIAGNOSTICAR_LEITURA_ANIMAIS_PRODUCAO.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- SOMENTE LEITURA. Não altera nada. Rode no SQL Editor do projeto OFICIAL.
--
-- Objetivo: descobrir por que o animal "Teste" (status 'adotado') continua
-- sendo devolvido pela API pública em produção.
--
-- A API pública lê com a chave pública (anon). A leitura passa por:
--   1. GRANT de SELECT (tabela ou coluna) para o papel anon;
--   2. RLS ligada na tabela;
--   3. TODAS as políticas permissivas de SELECT somadas por OR.
-- Qualquer política que libere tudo (USING true) derruba o filtro das outras.
--
-- Resultado em um único JSON, para copiar e enviar inteiro.
-- ═══════════════════════════════════════════════════════════════════════════

select jsonb_pretty(jsonb_build_object(

  -- 0. O animal relatado, exatamente como está no banco
  '0_animal_teste', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', a.id::text,
             'nome', a.nome,
             'status_adocao', a.status_adocao,
             'created_at', a.created_at,
             'data_adocao', a.data_adocao,
             'adotado_por', a.adotado_por::text
           ) order by a.created_at), '[]'::jsonb)
      from public.ccz_animais a
     where a.nome ilike '%teste%'
  ),

  -- 1. RLS ligada na tabela? (se false, TODAS as políticas são ignoradas)
  '1_rls_ligada', (
    select c.relrowsecurity
      from pg_class c
     where c.oid = 'public.ccz_animais'::regclass
  ),

  -- 2. TODAS as políticas de ccz_animais (nome, comando, papéis, expressões)
  '2_politicas', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'nome', p.policyname,
             'comando', p.cmd,          -- ALL cobre SELECT também
             'papeis', p.roles::text,
             'using', p.qual,
             'with_check', p.with_check
           ) order by p.cmd, p.policyname), '[]'::jsonb)
      from pg_policies p
     where p.schemaname = 'public' and p.tablename = 'ccz_animais'
  ),

  -- 3. Alguma política libera tudo? (suspeitas em destaque)
  '3_politicas_permissivas', (
    select coalesce(jsonb_agg(p.policyname order by p.policyname), '[]'::jsonb)
      from pg_policies p
     where p.schemaname = 'public' and p.tablename = 'ccz_animais'
       and p.cmd in ('SELECT', 'ALL')
       and (
         p.qual is null
         or lower(p.qual) in ('true', '(true)')
         or (p.roles::text like '%anon%' and p.qual not like '%status_adocao%')
       )
  ),

  -- 4. GRANT de SELECT para anon: tabela inteira ou por coluna?
  '4_grant_tabela_anon', (
    select coalesce(jsonb_agg(distinct g.privilege_type), '[]'::jsonb)
      from information_schema.role_table_grants g
     where g.table_schema = 'public' and g.table_name = 'ccz_animais'
       and g.grantee in ('anon', 'PUBLIC')
       and g.privilege_type = 'SELECT'
  ),
  '4_grant_colunas_anon', (
    select coalesce(jsonb_agg(c.column_name order by c.column_name), '[]'::jsonb)
      from information_schema.column_privileges c
     where c.table_schema = 'public' and c.table_name = 'ccz_animais'
       and c.grantee in ('anon', 'PUBLIC')
       and c.privilege_type = 'SELECT'
  ),

  -- 5. A coluna status_adocao pode ser lida por anon?
  '5_anon_le_status_adocao', exists (
    select 1
      from information_schema.column_privileges c
     where c.table_schema = 'public' and c.table_name = 'ccz_animais'
       and c.grantee in ('anon', 'PUBLIC')
       and c.privilege_type = 'SELECT'
       and c.column_name = 'status_adocao'
  ),

  -- 6. O que o PRÓPRIO BANCO devolveria para a chave pública (simulação)
  '6_visao_anon', (
    select jsonb_build_object(
             'total_visivel', count(*),
             'adotados_visiveis', count(*) filter (where a.status_adocao = 'adotado'),
             'disponiveis_visiveis', count(*) filter (where coalesce(a.status_adocao,'disponivel') = 'disponivel')
           )
      from public.ccz_animais a
     where a.status_adocao = 'disponivel'
        or a.id::text = '1797361753220898'
  ),

  -- 7. Distribuição de status na tabela inteira
  '7_totais', (
    select jsonb_build_object(
             'total', count(*),
             'adotados', count(*) filter (where a.status_adocao = 'adotado'),
             'disponiveis', count(*) filter (where coalesce(a.status_adocao,'disponivel') = 'disponivel'),
             'sem_status', count(*) filter (where a.status_adocao is null)
           )
      from public.ccz_animais a
  ),

  -- 8. Contexto
  '8_contexto', jsonb_build_object(
    'banco', current_database(),
    'projeto_ref', current_setting('request.jwt.claims', true),
    'consultado_em', now()
  )
));

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. CONFERÊNCIA DO ID DO ANIMAL RELATADO
-- ─────────────────────────────────────────────────────────────────────────────
-- A API pública devolveu, em 2026-12-15T19:46:15Z:
--   id = 1797361753220898   nome = Teste   status_adocao = disponivel
--   created_at = 2026-12-15T19:09:13.721187+00:00
--
-- O SELECT abaixo procura EXATAMENTE esse id. Se ele aparecer aqui com
-- status 'adotado', a API está devolvendo um adotado (defeito confirmado no
-- banco/política). Se aparecer com 'disponivel', o banco tem esse registro
-- como disponível. Se NÃO aparecer, o banco que a API lê é outro projeto.
select '9_id_relatado' as etapa,
       a.id::text, a.nome, a.status_adocao, a.created_at, a.data_adocao
  from public.ccz_animais a
 where a.id::text = '1797361753220898';

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. O QUE O ANON ENXERGA (simulação da API)
-- ─────────────────────────────────────────────────────────────────────────────
-- No SQL Editor o papel é sempre privilegiado: trocar para anon ali não
-- reproduz a API. A simulação fiel é pedir ao PostgREST a MESMA consulta que
-- a API faz, autenticando com a chave pública. Rode no terminal, trocando
-- <CHAVE_PUBLICA> pela publishable/anon do projeto (não é segredo: ela vai ao
-- navegador), e compare com o resultado da API pública:
--
--   curl -s "<URL_DO_PROJETO>/rest/v1/ccz_animais?select=id,nome,status_adocao&id=eq.1797361753220898" \
--        -H "apikey: <CHAVE_PUBLICA>" \
--        -H "Authorization: Bearer <CHAVE_PUBLICA>"
--
--   curl -s "<URL_DO_PROJETO>/rest/v1/ccz_animais?select=id&limit=1000" \
--        -H "apikey: <CHAVE_PUBLICA>" \
--        -H "Authorization: Bearer <CHAVE_PUBLICA>"
--
-- Interpretação:
--   • o primeiro comando devolve a linha  → a chave pública lê adotados
--                                            (política permissiva na tabela);
--   • o segundo devolve 40 linhas          → confirma a leitura ampla;
--   • devolve 39 e sem a linha do Teste    → a leitura pública está correta e
--                                            a diferença está na rota/cache.
