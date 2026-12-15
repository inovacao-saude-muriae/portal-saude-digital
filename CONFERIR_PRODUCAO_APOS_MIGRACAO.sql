-- ═══════════════════════════════════════════════════════════════════════════
-- CONFERIR_PRODUCAO_APOS_MIGRACAO.sql — SOMENTE LEITURA
-- ═══════════════════════════════════════════════════════════════════════════
-- Confirma, depois da migração, que nada foi perdido em produção:
--   • 39 animais, 39 com foto
--   • 39 arquivos no bucket ccz
--   • 1 solicitação de adoção
--   • 4 usuários com seus cargos (1 admin, 1 ccz, 2 comunicacao)
--   • as cópias do backup continuam lá
--
-- Não escreve nada. Devolve um único JSON (o SQL Editor mostra só o último
-- comando, por isso tudo vai numa consulta só).
-- ═══════════════════════════════════════════════════════════════════════════

with

-- ── animais ────────────────────────────────────────────────────────────────
animais as (
  select count(*) as total,
         count(*) filter (where coalesce(foto, '') <> '') as com_foto,
         count(*) filter (where status_adocao = 'adotado') as adotados,
         count(*) filter (where status_adocao = 'disponivel') as disponiveis,
         count(*) filter (where status_adocao is null) as sem_status
    from public.ccz_animais
),

-- ── solicitações ───────────────────────────────────────────────────────────
solicitacoes as (
  select count(*) as total from public.adocao_solicitacoes
),

-- ── histórico do módulo (criado pela migração) ─────────────────────────────
historico as (
  select case
           when to_regclass('public.ccz_animais_status_historico') is null then null
           else (xpath('/row/n/text()', query_to_xml(
                  'select count(*) as n from public.ccz_animais_status_historico',
                  false, true, '')))[1]::text::bigint
         end as total
),

-- ── usuários e cargos ──────────────────────────────────────────────────────
usuarios as (
  select count(*) as total,
         jsonb_object_agg(cargo, qtd) as por_cargo
    from (
      select coalesce(cargo, '(sem cargo)') as cargo, count(*) as qtd
        from public.profiles
       group by coalesce(cargo, '(sem cargo)')
    ) t
),

-- ── storage: 39 arquivos no bucket ccz (consulta dinâmica: não quebra se o
--    schema storage não estiver acessível) ──────────────────────────────────
arquivos as (
  select case
           when to_regclass('storage.objects') is null then null
           else (xpath('/row/n/text()', query_to_xml(
                  $q$select count(*) as n from storage.objects where bucket_id = 'ccz'$q$,
                  false, true, '')))[1]::text::bigint
         end as total
),

-- ── cópias do backup ───────────────────────────────────────────────────────
backup as (
  select coalesce(jsonb_object_agg(tabela, linhas), '{}'::jsonb) as copias
    from (
      select regexp_replace(c.relname, '_\d{8}_\d{4}$', '') as tabela,
             (xpath('/row/n/text()',
                    query_to_xml(format('select count(*) as n from backup_privado.%I', c.relname),
                                 false, true, '')))[1]::text::bigint as linhas
        from pg_class c
       where c.relnamespace = 'backup_privado'::regnamespace
         and c.relkind = 'r'
    ) b
),

-- ── estrutura do módulo ────────────────────────────────────────────────────
estrutura as (
  select jsonb_build_object(
    'colunas_de_status', (
      select coalesce(jsonb_agg(column_name order by column_name), '[]'::jsonb)
        from information_schema.columns
       where table_schema = 'public' and table_name = 'ccz_animais'
         and column_name in ('status_adocao', 'data_adocao', 'adotado_por', 'status_alterado_em')
    ),
    'tabela_historico', to_regclass('public.ccz_animais_status_historico') is not null,
    'funcoes', (
      select coalesce(jsonb_agg(p.proname order by p.proname), '[]'::jsonb)
        from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('ccz_alterar_status_adocao', 'ccz_cargo_autorizado', 'ccz_usuario_autorizado')
    )
  ) as resumo
),

relatorio as (
  select jsonb_pretty(jsonb_build_object(
    'animais', jsonb_build_object(
      'total', a.total,
      'com_foto', a.com_foto,
      'adotados', a.adotados,
      'disponiveis', a.disponiveis,
      'sem_status', a.sem_status,
      'esperado_total', 39,
      'ok', a.total = 39 and a.com_foto = 39 and a.sem_status = 0
    ),
    'fotos_no_bucket_ccz', jsonb_build_object(
      'total', ar.total,
      'esperado', 39,
      'ok', coalesce(ar.total = 39, null)
    ),
    'solicitacoes_de_adocao', jsonb_build_object(
      'total', s.total,
      'esperado', 1,
      'ok', s.total >= 1
    ),
    'historico_do_modulo', jsonb_build_object(
      'total', h.total,
      'ok', h.total is not null
    ),
    'usuarios', jsonb_build_object(
      'total', u.total,
      'por_cargo', u.por_cargo,
      'esperado_total', 4,
      'ok', u.total = 4
    ),
    'estrutura_do_modulo', e.resumo,
    'backup_privado', b.copias
  )) as saida
    from animais a
    cross join solicitacoes s
    cross join historico h
    cross join usuarios u
    cross join arquivos ar
    cross join backup b
    cross join estrutura e
)

select saida as conferencia_producao from relatorio;
