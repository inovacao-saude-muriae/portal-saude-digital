-- ============================================================================
-- POLÍTICAS RLS PARA AS TABELAS DO PORTAL
-- ============================================================================
-- Execute este script no SQL Editor do Supabase para corrigir o erro:
--   "new row violates row-level security policy for table ..."
--
-- Esse erro ocorre quando a tabela tem RLS (Row Level Security) ativado
-- mas não possui políticas que permitam leitura/escrita com a chave pública
-- (anon) usada pelo site e pelo painel administrativo.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- CARROSSEL
-- ---------------------------------------------------------------------------
ALTER TABLE public.carrossel ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "carrossel_select_publico" ON public.carrossel;
DROP POLICY IF EXISTS "carrossel_insert_publico" ON public.carrossel;
DROP POLICY IF EXISTS "carrossel_update_publico" ON public.carrossel;
DROP POLICY IF EXISTS "carrossel_delete_publico" ON public.carrossel;

CREATE POLICY "carrossel_select_publico" ON public.carrossel FOR SELECT USING (true);
CREATE POLICY "carrossel_insert_publico" ON public.carrossel FOR INSERT WITH CHECK (true);
CREATE POLICY "carrossel_update_publico" ON public.carrossel FOR UPDATE USING (true);
CREATE POLICY "carrossel_delete_publico" ON public.carrossel FOR DELETE USING (true);

-- ---------------------------------------------------------------------------
-- CCZ_ANIMAIS (adoção)
-- ---------------------------------------------------------------------------
-- ATENÇÃO: as políticas desta tabela agora fazem parte da migração do módulo
-- de adoção — supabase/supabase-adocao-status.sql (seção 6). Elas liberavam
-- leitura E escrita para a chave pública (anon), o que permitia a qualquer
-- pessoa cadastrar, editar, excluir ou mudar o status de um animal sem passar
-- pela API. Não recrie as políticas abaixo: rode a migração de adoção.
--
-- Situação atual (definida pela migração):
--   • anon lê SOMENTE animais com status_adocao = 'disponivel';
--   • anon não cadastra, não edita e não exclui;
--   • escrita e leitura completa: apenas usuário autenticado com cargo
--     admin, master, gestor ou ccz (função public.ccz_usuario_autorizado()).
--
-- Se este script for executado depois da migração, as linhas DROP abaixo
-- removem qualquer política pública remanescente; os CREATE foram comentados
-- de propósito.
--
-- Este arquivo NÃO cria a tabela ccz_animais. Em um projeto NOVO, crie-a antes
-- de supabase/supabase-adocao-status.sql (a migração confere e para com erro
-- claro se ela não existir):
--
--   create table if not exists public.ccz_animais (
--     id           uuid primary key default gen_random_uuid(),
--     id_animal    text,
--     nome         text not null,
--     especie      text,
--     sexo         text,
--     filhote      boolean default false,
--     descricao    text,
--     foto         text,
--     created_at   timestamptz default now()
--   );
--   -- depois: supabase/supabase-ccz-id-animal.sql (coluna id_animal, se faltar)
ALTER TABLE public.ccz_animais ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ccz_animais_select_publico" ON public.ccz_animais;
DROP POLICY IF EXISTS "ccz_animais_insert_publico" ON public.ccz_animais;
DROP POLICY IF EXISTS "ccz_animais_update_publico" ON public.ccz_animais;
DROP POLICY IF EXISTS "ccz_animais_delete_publico" ON public.ccz_animais;

-- CREATE POLICY "ccz_animais_select_publico" ... → ver supabase-adocao-status.sql

-- ---------------------------------------------------------------------------
-- HERO_STATS
-- ---------------------------------------------------------------------------
ALTER TABLE public.hero_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hero_stats_select_publico" ON public.hero_stats;
DROP POLICY IF EXISTS "hero_stats_insert_publico" ON public.hero_stats;
DROP POLICY IF EXISTS "hero_stats_update_publico" ON public.hero_stats;

CREATE POLICY "hero_stats_select_publico" ON public.hero_stats FOR SELECT USING (true);
CREATE POLICY "hero_stats_insert_publico" ON public.hero_stats FOR INSERT WITH CHECK (true);
CREATE POLICY "hero_stats_update_publico" ON public.hero_stats FOR UPDATE USING (true);

-- ============================================================================
-- OBSERVAÇÃO DE SEGURANÇA
-- ============================================================================
-- As políticas acima liberam leitura E escrita para qualquer cliente que use
-- a chave pública (anon). É aceitável para um painel interno de baixo risco,
-- e é o mesmo modelo já usado nas tabelas de eventos e notícias.
--
-- Para maior segurança em produção, restrinja INSERT/UPDATE/DELETE a usuários
-- autenticados, trocando "USING (true)" / "WITH CHECK (true)" por, por exemplo:
--   USING (auth.role() = 'authenticated')
-- e passando a usar autenticação do Supabase no painel administrativo.
-- ============================================================================
