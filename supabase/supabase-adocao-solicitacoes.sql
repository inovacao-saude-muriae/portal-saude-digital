-- ============================================================================
-- TABELA DE SOLICITAÇÕES DE ADOÇÃO (CCZ)
-- ============================================================================
-- Rode este script no SQL Editor do Supabase.
-- Guarda os pedidos de adoção enviados pelo formulário público em /adocao.
-- ============================================================================

create table if not exists public.adocao_solicitacoes (
  id uuid not null default gen_random_uuid(),
  animal_id text,
  animal_nome text,
  nome text not null,
  cpf text,
  telefone text,
  rua text,
  numero text,
  bairro text,
  cidade text,
  cep text,
  status text default 'nova',
  created_at timestamp with time zone default now(),
  constraint adocao_solicitacoes_pkey primary key (id)
);

create index if not exists idx_adocao_solicitacoes_created_at
  on public.adocao_solicitacoes (created_at desc);

-- ---------------------------------------------------------------------------
-- POLÍTICAS RLS
-- ATENÇÃO: a partir da migração do módulo de adoção
-- (supabase/supabase-adocao-status.sql), esta tabela guarda dados pessoais
-- (nome, CPF, telefone, endereço) e NÃO tem mais leitura nem escrita direta
-- pela chave pública:
--   • abrir solicitação → função public.ccz_abrir_solicitacao_adocao(...)
--     (chamada pela API do portal, no servidor);
--   • listar/excluir → somente usuário autenticado com cargo autorizado
--     (função public.ccz_usuario_autorizado()).
-- As linhas DROP abaixo removem as permissões públicas antigas. Não recrie as
-- políticas "for select using (true)".
-- ---------------------------------------------------------------------------
alter table public.adocao_solicitacoes enable row level security;

drop policy if exists "adocao_solicitacoes_select" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_insert" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_update" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_delete" on public.adocao_solicitacoes;
