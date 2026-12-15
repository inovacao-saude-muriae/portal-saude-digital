-- ============================================================================
-- REVERSÃO — STATUS DE ADOÇÃO DOS ANIMAIS DO CCZ
-- ============================================================================
-- Devolve o banco ao estado ANTERIOR à migração supabase-adocao-status.sql.
--
-- Use apenas em ambiente de teste ou em caso de problema comprovado em
-- produção, com autorização expressa. Nada aqui apaga animais, fotos ou
-- solicitações: a única perda possível é o histórico de alterações de status
-- e as colunas novas (que ficam vazias no estado anterior).
--
-- Passo a passo:
--   1. Publicar a versão ANTERIOR do código (sem status de adoção).
--      A reversão do banco sozinha quebra a tela nova do painel.
--   2. Rodar este script no SQL Editor.
--   3. Conferir com as consultas do final.
-- ============================================================================

begin;

-- 1. Políticas voltam ao modelo anterior --------------------------------
--    ccz_animais: leitura pública de tudo e escrita pública
--    (era o estado antes da migração — NÃO é seguro, é apenas o estado antigo)
--
--    ATENÇÃO: este arquivo RECRIA políticas permissivas (USING true) de
--    propósito, para voltar ao estado anterior. Rodá-lo em produção faz
--    animais adotados reaparecerem no portal. Use só em reversão real.
drop policy if exists "ccz_animais_select_publico" on public.ccz_animais;
drop policy if exists "ccz_animais_insert_publico" on public.ccz_animais;
drop policy if exists "ccz_animais_update_publico" on public.ccz_animais;
drop policy if exists "ccz_animais_delete_publico" on public.ccz_animais;
drop policy if exists "ccz_animais_select_admin"   on public.ccz_animais;
drop policy if exists "ccz_animais_insert_admin"   on public.ccz_animais;
drop policy if exists "ccz_animais_update_admin"   on public.ccz_animais;
drop policy if exists "ccz_animais_delete_admin"   on public.ccz_animais;

create policy "ccz_animais_select_publico" on public.ccz_animais for select using (true);
create policy "ccz_animais_insert_publico" on public.ccz_animais for insert with check (true);
create policy "ccz_animais_update_publico" on public.ccz_animais for update using (true);
create policy "ccz_animais_delete_publico" on public.ccz_animais for delete using (true);

-- adocao_solicitacoes: leitura e escrita públicas (estado anterior)
drop policy if exists "adocao_solicitacoes_select_admin" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_select" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_insert" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_update" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_delete" on public.adocao_solicitacoes;

create policy "adocao_solicitacoes_select" on public.adocao_solicitacoes for select using (true);
create policy "adocao_solicitacoes_insert" on public.adocao_solicitacoes for insert with check (true);
create policy "adocao_solicitacoes_update" on public.adocao_solicitacoes for update using (true);
create policy "adocao_solicitacoes_delete" on public.adocao_solicitacoes for delete using (true);

-- 2. Política do histórico (depende da função, sai antes) -------------------
drop policy if exists "ccz_animais_status_historico_admin"
  on public.ccz_animais_status_historico;

-- 3. Funções ---------------------------------------------------------------
drop function if exists public.ccz_alterar_status_adocao(text, text, text);
drop function if exists public.ccz_abrir_solicitacao_adocao(text, text, text, text, text, text, text);
drop function if exists public.ccz_usuario_autorizado();
drop function if exists public.ccz_cargo_autorizado(text);

-- 4. Histórico -------------------------------------------------------------
--    Guardado antes de sair do ar, para não perder o registro das adoções
--    feitas enquanto a funcionalidade esteve ativa.
--    O backup vai para um schema PRIVADO (não exposto pela API do Supabase):
--    o histórico tem nome de responsável e ids de usuário, então não pode
--    ficar em public, onde um GRANT esquecido o deixaria legível.
create schema if not exists backup_privado;
revoke all on schema backup_privado from public;
revoke all on schema backup_privado from anon, authenticated;

create table if not exists backup_privado.ccz_animais_status_historico as
select * from public.ccz_animais_status_historico;

alter table backup_privado.ccz_animais_status_historico enable row level security;
revoke all on backup_privado.ccz_animais_status_historico from public, anon, authenticated;

drop table if exists public.ccz_animais_status_historico;

-- 5. Privilégios de tabela voltam ao estado anterior ----------------------
--    (a migração trocou o SELECT público por grants por coluna)
grant select, insert, update, delete on public.ccz_animais to anon, authenticated;
grant select, insert, update, delete on public.adocao_solicitacoes to anon, authenticated;
grant usage, select on sequence public.adocao_solicitacoes_id_seq to anon, authenticated;

-- 6. Colunas e índices -----------------------------------------------------
drop index if exists public.idx_ccz_animais_status_adocao;

alter table public.ccz_animais
  drop constraint if exists ccz_animais_status_adocao_check,
  drop constraint if exists ccz_animais_data_adocao_check;

alter table public.ccz_animais
  drop column if exists status_alterado_em,
  drop column if exists adotado_por,
  drop column if exists data_adocao,
  drop column if exists status_adocao;

commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- Conferência da reversão
-- ─────────────────────────────────────────────────────────────────────────────
-- select count(*) from public.ccz_animais;                    -- mesmo total de antes
-- select count(*) from backup_privado.ccz_animais_status_historico;
-- select tablename, policyname from pg_policies
--  where tablename in ('ccz_animais','adocao_solicitacoes') order by 1,2;
