-- ============================================================================
-- PORTAL SAÚDE DIGITAL — SETUP DE HOMOLOGAÇÃO DO MÓDULO DE ADOÇÃO DO CCZ
-- ============================================================================
-- ARQUIVO ÚNICO, EXCLUSIVO PARA UM PROJETO SUPABASE DE **TESTE**.
--
-- ⚠ NÃO EXECUTE EM PRODUÇÃO. Este arquivo CRIA estruturas (profiles, animais,
--   solicitações) e reinicia as políticas RLS do módulo de adoção.
--
-- O que ele faz, em ordem:
--   1. public.profiles            (id = auth.users.id, cargo) + RLS + trigger
--   2. public.ccz_animais         (cadastro do CCZ)
--   3. public.adocao_solicitacoes (dados do formulário público)
--   4. migração de status de adoção (supabase/supabase-adocao-status.sql):
--      colunas de status, histórico, funções atômicas, RLS definitiva e
--      permissões por coluna.
--
-- O que ele NÃO faz:
--   • não toca em auth.uid(), auth.users, auth.schemas ou qualquer objeto do
--     Supabase Auth — a função oficial é preservada integralmente;
--   • não cria política pública irrestrita (nada de USING (true) em ccz_animais
--     ou adocao_solicitacoes);
--   • não contém credenciais, dados pessoais ou dados reais;
--   • não insere usuários de teste no Auth (isso é feito pelo Dashboard).
--
-- Compatível com projeto Supabase recém-criado. Idempotente: pode ser executado
-- mais de uma vez sem duplicar dados, funções ou políticas.
--
-- DEPOIS DE RODAR: siga as instruções do bloco final (seção 9) para criar o
-- usuário de teste no Auth e conferir o resultado.
-- ============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. PROFILES (cargo de cada usuário; id = auth.users.id)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id          uuid        primary key references auth.users (id) on delete cascade,
  nome        text,
  usuario     text,
  email       text,
  cargo       text,
  created_at  timestamptz not null default now()
);

-- Colunas acrescentadas depois em instalações antigas (idempotente).
alter table public.profiles add column if not exists nome       text;
alter table public.profiles add column if not exists usuario    text;
alter table public.profiles add column if not exists email      text;
alter table public.profiles add column if not exists cargo      text;
alter table public.profiles add column if not exists created_at timestamptz not null default now();

create index if not exists idx_profiles_cargo   on public.profiles (cargo);
create unique index if not exists idx_profiles_usuario
  on public.profiles (lower(usuario)) where usuario is not null;

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_proprio" on public.profiles;
drop policy if exists "profiles_select_admin"   on public.profiles;
drop policy if exists "profiles_update_proprio" on public.profiles;
drop policy if exists "profiles_admin_geral"    on public.profiles;
drop policy if exists "profiles_publico"        on public.profiles;

-- Cada usuário lê e atualiza o próprio perfil.
create policy "profiles_select_proprio"
  on public.profiles for select to authenticated
  using (id = auth.uid());

create policy "profiles_update_proprio"
  on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Perfil completo (lista de usuários) é lido pelo servidor com service_role.
-- A criação automática de perfil no cadastro é feita pela função abaixo.
create or replace function public.profiles_criar_perfil()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.profiles (id, nome, usuario, email, cargo)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'nome', new.email),
    coalesce(new.raw_user_meta_data ->> 'usuario', split_part(new.email, '@', 1)),
    new.email,
    coalesce(new.raw_user_meta_data ->> 'cargo', 'comunicacao')
  )
  on conflict (id) do nothing;
  return new;
end
$$;

-- Trigger no schema auth apenas CHAMA a função; nada em auth é alterado.
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.profiles_criar_perfil();

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. CCZ_ANIMAIS (cadastro do CCZ)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.ccz_animais (
  id          uuid        primary key default gen_random_uuid(),
  id_animal   text,
  nome        text        not null,
  especie     text,
  sexo        text,
  filhote     boolean     default false,
  descricao   text,
  foto        text,
  created_at  timestamptz default now()
);

-- Colunas que podem faltar em instalações antigas.
alter table public.ccz_animais add column if not exists id_animal  text;
alter table public.ccz_animais add column if not exists nome       text;
alter table public.ccz_animais add column if not exists especie    text;
alter table public.ccz_animais add column if not exists sexo       text;
alter table public.ccz_animais add column if not exists filhote    boolean default false;
alter table public.ccz_animais add column if not exists descricao  text;
alter table public.ccz_animais add column if not exists foto       text;
alter table public.ccz_animais add column if not exists created_at timestamptz default now();

create index if not exists idx_ccz_animais_created_at
  on public.ccz_animais (created_at desc);

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. ADOCAO_SOLICITACOES (formulário público; contém dados pessoais)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.adocao_solicitacoes (
  id          uuid        not null default gen_random_uuid(),
  animal_id   text,
  animal_nome text,
  nome        text        not null,
  cpf         text,
  telefone    text,
  rua         text,
  numero      text,
  bairro      text,
  cidade      text,
  cep         text,
  status      text        default 'nova',
  created_at  timestamptz default now(),
  constraint adocao_solicitacoes_pkey primary key (id)
);

-- Colunas usadas pela API do portal (supabase-adocao-solicitacoes.sql).
-- O endereço completo é gravado em `mensagem` pela API; `email` é opcional.
alter table public.adocao_solicitacoes add column if not exists email    text;
alter table public.adocao_solicitacoes add column if not exists mensagem text;

create index if not exists idx_adocao_solicitacoes_created_at
  on public.adocao_solicitacoes (created_at desc);
create index if not exists idx_adocao_solicitacoes_animal
  on public.adocao_solicitacoes (animal_id);

commit;

-- ============================================================================
-- 4. MIGRAÇÃO DE STATUS DE ADOÇÃO
--    (conteúdo de supabase/supabase-adocao-status.sql, sem alterações)
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. PRÉ-REQUISITOS (falha cedo, com mensagem clara, em projeto incompleto)
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.ccz_animais') is null then
    raise exception
      'Tabela public.ccz_animais não existe. Rode a seção 2 deste arquivo antes da migração.';
  end if;

  if to_regclass('public.profiles') is null then
    raise exception
      'Tabela public.profiles não existe. Rode a seção 1 deste arquivo antes da migração.';
  end if;

  -- auth.uid() só existe em projeto Supabase (schema auth). Em banco comum,
  -- a função é criada aqui apenas para a migração poder ser testada fora do
  -- Supabase; no Supabase ela já existe e nada é alterado.
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'auth' and p.proname = 'uid') then
    if not exists (select 1 from pg_namespace where nspname = 'auth') then
      execute 'create schema auth';
    end if;
    execute 'create function auth.uid() returns uuid language sql stable as ''select null::uuid''';
    raise notice 'Schema auth ausente: criado auth.uid() de teste (ambiente sem Supabase).';
  end if;
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. COLUNAS DE STATUS
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.ccz_animais
  add column if not exists status_adocao       text,
  add column if not exists data_adocao         timestamptz,
  add column if not exists adotado_por         uuid,
  add column if not exists status_alterado_em  timestamptz;

-- Base existente = disponível (comportamento atual). Só toca em linhas nulas,
-- então nunca sobrescreve um status válido em reexecuções.
update public.ccz_animais
   set status_adocao = 'disponivel'
 where status_adocao is null;

alter table public.ccz_animais
  alter column status_adocao set default 'disponivel';

alter table public.ccz_animais
  alter column status_adocao set not null;

-- Só dois valores são aceitos.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.ccz_animais'::regclass
       and conname  = 'ccz_animais_status_adocao_check'
  ) then
    alter table public.ccz_animais
      add constraint ccz_animais_status_adocao_check
      check (status_adocao in ('disponivel', 'adotado'));
  end if;
end
$$;

-- Consistência: 'adotado' exige data de adoção; 'disponivel' não pode ter data.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.ccz_animais'::regclass
       and conname  = 'ccz_animais_data_adocao_check'
  ) then
    alter table public.ccz_animais
      add constraint ccz_animais_data_adocao_check
      check (
        (status_adocao = 'adotado'    and data_adocao is not null) or
        (status_adocao = 'disponivel' and data_adocao is null)
      );
  end if;
end
$$;

-- Índice da consulta pública (só disponíveis, mais recentes primeiro).
create index if not exists idx_ccz_animais_status_adocao
  on public.ccz_animais (status_adocao, created_at desc);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. HISTÓRICO DAS ALTERAÇÕES DE STATUS
-- ─────────────────────────────────────────────────────────────────────────────
-- Sem FK para ccz_animais de propósito: o histórico sobrevive à remoção do
-- cadastro e nenhum relacionamento novo é criado na tabela de animais.

create table if not exists public.ccz_animais_status_historico (
  id               bigserial   primary key,
  animal_id        text        not null,
  animal_nome      text,
  status_anterior  text,
  status_novo      text        not null,
  origem           text        not null default 'admin',
  motivo           text,
  usuario_id       uuid,
  usuario_nome     text,
  criado_em        timestamptz not null default now(),
  constraint ccz_animais_status_historico_novo_check
    check (status_novo in ('disponivel', 'adotado')),
  constraint ccz_animais_status_historico_anterior_check
    check (status_anterior is null or status_anterior in ('disponivel', 'adotado'))
);

create index if not exists idx_ccz_animais_historico_animal
  on public.ccz_animais_status_historico (animal_id, criado_em desc);

-- Registro retroativo: animais que já existiam entram no histórico uma única
-- vez (a condição evita duplicar em reexecuções).
insert into public.ccz_animais_status_historico
  (animal_id, animal_nome, status_anterior, status_novo, origem, motivo)
select a.id::text,
       a.nome,
       null,
       'disponivel',
       'migracao',
       'Status inicial atribuído pela migração de status de adoção'
  from public.ccz_animais a
 where not exists (
        select 1 from public.ccz_animais_status_historico h
         where h.animal_id = a.id::text
       );

-- Remove a definição antiga antes de recriar (o corpo pode ter mudado).
-- `cascade` derruba apenas comentários/grants que apontam para ela: as
-- permissões são concedidas de novo na seção 6.5.
drop function if exists public.ccz_alterar_status_adocao(text, text, text) cascade;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. CARGO AUTORIZADO (uma única fonte de verdade)
-- ─────────────────────────────────────────────────────────────────────────────
-- Somente cargos que existem de fato no sistema. Ver MATRIZ_PERMISSOES.md.

create or replace function public.ccz_cargo_autorizado(p_cargo text)
returns boolean
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select lower(coalesce(p_cargo, '')) in ('admin', 'master', 'gestor', 'ccz')
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. ALTERAÇÃO DE STATUS ATÔMICA
-- ─────────────────────────────────────────────────────────────────────────────
-- O usuário responsável vem de auth.uid() (sessão autenticada), nunca de um
-- parâmetro: o cargo e o usuário do corpo da requisição são ignorados.

create or replace function public.ccz_usuario_autorizado()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = auth.uid()
       and public.ccz_cargo_autorizado(p.cargo)
  )
$$;

comment on function public.ccz_usuario_autorizado() is
  'true quando a sessão autenticada tem perfil com cargo admin, master, gestor ou ccz';

create or replace function public.ccz_alterar_status_adocao(
  p_animal_id text,
  p_novo_status text,
  p_motivo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_status_anterior text;
  v_nome            text;
  v_status          text := lower(coalesce(p_novo_status, ''));
  v_usuario_id      uuid := auth.uid();  -- sessão, nunca o corpo da requisição
  v_usuario_nome    text;
  v_historico_id    bigint;
begin
  -- AUTORIZAÇÃO — a identidade vem SEMPRE da sessão (auth.uid()), nunca do
  -- corpo da requisição.
  --
  -- current_user/session_user NÃO são usados como prova de autorização:
  -- qualquer um pode executar SET ROLE ou SET SESSION AUTHORIZATION dentro da
  -- própria conexão. O role só serve para REGISTRAR a origem da chamada
  -- ('admin' quando há sessão, 'servidor' quando não há).
  --
  -- Consequência assumida: chamada sem JWT de usuário é recusada — inclusive a
  -- do portal com a chave de serviço. O portal já valida o funcionário e o
  -- cargo em src/lib/authAdmin.js (auth.getUser + profiles.cargo) e envia o
  -- JWT do funcionário; a função confere de novo no banco.
  if v_usuario_id is null then
    return jsonb_build_object('ok', false, 'codigo', 'NAO_AUTENTICADO',
                              'mensagem', 'Sessão não identificada.');
  end if;

  if not public.ccz_usuario_autorizado() then
    return jsonb_build_object('ok', false, 'codigo', 'SEM_PERMISSAO',
                              'mensagem', 'Usuário sem permissão para alterar o status.');
  end if;

  if v_status not in ('disponivel', 'adotado') then
    return jsonb_build_object('ok', false, 'codigo', 'STATUS_INVALIDO',
                              'mensagem', 'Status inválido.');
  end if;

  -- Trava a linha: duas requisições simultâneas são serializadas aqui.
  select coalesce(a.status_adocao, 'disponivel'), a.nome
    into v_status_anterior, v_nome
    from public.ccz_animais a
   where a.id::text = p_animal_id
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'codigo', 'NAO_ENCONTRADO',
                              'mensagem', 'Animal não encontrado.');
  end if;

  if v_status_anterior = v_status then
    return jsonb_build_object('ok', false, 'codigo', 'MESMO_STATUS',
                              'mensagem', 'O animal já está com este status.',
                              'status_atual', v_status_anterior);
  end if;

  update public.ccz_animais
     set status_adocao = v_status,
         data_adocao   = case when v_status = 'adotado' then now() else null end,
         adotado_por   = case when v_status = 'adotado' then v_usuario_id else null end,
         status_alterado_em = now()
   where id::text = p_animal_id;

  select coalesce(p.nome, p.email, 'Usuário')
    into v_usuario_nome
    from public.profiles p
   where p.id = v_usuario_id;

  insert into public.ccz_animais_status_historico
    (animal_id, animal_nome, status_anterior, status_novo, origem, motivo,
     usuario_id, usuario_nome)
  values
    (p_animal_id, v_nome, v_status_anterior, v_status, 'admin',
     left(nullif(trim(coalesce(p_motivo, '')), ''), 500),
     v_usuario_id, v_usuario_nome)
  returning id into v_historico_id;

  return jsonb_build_object(
    'ok', true,
    'codigo', 'ALTERADO',
    'mensagem', case when v_status = 'adotado'
                     then 'Animal marcado como adotado.'
                     else 'Animal disponibilizado novamente para adoção.' end,
    'animal_id', p_animal_id,
    'status_anterior', v_status_anterior,
    'status_novo', v_status,
    'historico_id', v_historico_id
  );
end;
$$;

comment on function public.ccz_alterar_status_adocao(text, text, text) is
  'Troca o status de adoção e grava o histórico na mesma transação (SECURITY DEFINER)';

-- Remove a versão de 7 parâmetros da função de solicitação (sem a coluna
-- `numero`), que pode ter ficado de uma execução anterior. Duas sobrecargas
-- iguais em comportamento confundem o PostgREST (ambiguidade na RPC).
-- Remove TODAS as versões da função de solicitação antes de recriar (a versão
-- canônica é a mesma de supabase/supabase-adocao-status.sql, com
-- p_animal_nome/p_email/p_mensagem). Duas sobrecargas confundem o PostgREST
-- (RPC ambígua) e a escolha de qual versão a chamada usa. As permissões são
-- concedidas de novo na seção 6.5.
drop function if exists public.ccz_abrir_solicitacao_adocao(text, text, text, text, text, text, text) cascade;
drop function if exists public.ccz_abrir_solicitacao_adocao(text, text, text, text, text, text, text, text, text) cascade;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. ABERTURA DE SOLICITAÇÃO DE ADOÇÃO ATÔMICA
-- ─────────────────────────────────────────────────────────────────────────────
-- Chamada pela API do portal (servidor). Só abre solicitação para animal
-- disponível, com trava de linha: impede adoção simultânea.
-- Devolve jsonb: { ok, codigo, mensagem, solicitacao_id }
-- Códigos: CRIADA | INDISPONIVEL | NAO_ENCONTRADO | DADOS_INVALIDOS

create or replace function public.ccz_abrir_solicitacao_adocao(
  p_animal_id   text,
  p_animal_nome text,
  p_nome        text,
  p_cpf         text,
  p_email       text default null,
  p_telefone    text default null,
  p_mensagem    text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_animal public.ccz_animais%rowtype;
  v_id     uuid;
begin
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_cpf), '') = '' then
    return jsonb_build_object('ok', false, 'codigo', 'DADOS_INVALIDOS',
                              'mensagem', 'Nome e CPF são obrigatórios.');
  end if;

  -- Trava a linha: o status não muda entre a checagem e a gravação.
  select * into v_animal
    from public.ccz_animais
   where id::text = p_animal_id
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'codigo', 'NAO_ENCONTRADO',
                              'mensagem', 'Animal não encontrado.');
  end if;

  if v_animal.status_adocao is distinct from 'disponivel' then
    return jsonb_build_object('ok', false, 'codigo', 'INDISPONIVEL',
                              'mensagem', 'Este animal não está mais disponível para adoção.');
  end if;

  insert into public.adocao_solicitacoes
    (animal_id, animal_nome, nome, cpf, telefone, email, mensagem, rua, status)
  values
    (p_animal_id, coalesce(p_animal_nome, v_animal.nome), trim(p_nome), trim(p_cpf),
     nullif(trim(coalesce(p_telefone, '')), ''),
     nullif(trim(coalesce(p_email, '')), ''),
     nullif(trim(coalesce(p_mensagem, '')), ''),
     nullif(trim(coalesce(p_mensagem, '')), ''),
     'nova')
  returning id into v_id;

  return jsonb_build_object('ok', true, 'codigo', 'CRIADA',
                            'mensagem', 'Solicitação registrada.',
                            'solicitacao_id', v_id);
end
$$;

comment on function public.ccz_abrir_solicitacao_adocao(text, text, text, text, text, text, text) is
  'Registra solicitação de adoção apenas para animal disponível, com trava de linha (sem corrida com a confirmação da adoção).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. POLÍTICAS RLS DEFINITIVAS
-- ─────────────────────────────────────────────────────────────────────────────
-- 6.1 ANIMAIS -----------------------------------------------------------------
alter table public.ccz_animais enable row level security;

-- Remove as políticas antigas (inclusive as antigas que liberavam tudo para anon).
drop policy if exists "ccz_animais_select_publico"  on public.ccz_animais;
drop policy if exists "ccz_animais_insert_publico"  on public.ccz_animais;
drop policy if exists "ccz_animais_update_publico"  on public.ccz_animais;
drop policy if exists "ccz_animais_delete_publico"  on public.ccz_animais;
drop policy if exists "ccz_animais_select_admin"    on public.ccz_animais;
drop policy if exists "ccz_animais_insert_admin"    on public.ccz_animais;
drop policy if exists "ccz_animais_update_admin"    on public.ccz_animais;
drop policy if exists "ccz_animais_delete_admin"    on public.ccz_animais;

-- Público: SOMENTE animais disponíveis. Adotado não é lido pela chave pública.
create policy "ccz_animais_select_publico"
  on public.ccz_animais
  for select
  to anon, authenticated
  using (status_adocao = 'disponivel');

-- Administração: cargo autorizado (admin, master, gestor, ccz).
create policy "ccz_animais_select_admin"
  on public.ccz_animais
  for select
  to authenticated
  using (public.ccz_usuario_autorizado());

create policy "ccz_animais_insert_admin"
  on public.ccz_animais
  for insert
  to authenticated
  with check (public.ccz_usuario_autorizado());

create policy "ccz_animais_update_admin"
  on public.ccz_animais
  for update
  to authenticated
  using (public.ccz_usuario_autorizado())
  with check (public.ccz_usuario_autorizado());

create policy "ccz_animais_delete_admin"
  on public.ccz_animais
  for delete
  to authenticated
  using (public.ccz_usuario_autorizado());

-- 6.2 HISTÓRICO ---------------------------------------------------------------
-- Fechado para a chave pública. A API grava pelo servidor (service_role,
-- que ignora RLS) através da função ccz_alterar_status_adocao.
alter table public.ccz_animais_status_historico enable row level security;

drop policy if exists "ccz_animais_status_historico_admin" on public.ccz_animais_status_historico;

create policy "ccz_animais_status_historico_admin"
  on public.ccz_animais_status_historico
  for select
  to authenticated
  using (public.ccz_usuario_autorizado());

-- 6.3 SOLICITAÇÕES DE ADOÇÃO --------------------------------------------------
-- Contém dados pessoais (nome, CPF, e-mail, telefone): leitura e escrita
-- diretas pela chave pública deixam de existir. A abertura da solicitação
-- acontece pela função ccz_abrir_solicitacao_adocao, e a leitura pela API
-- com service_role depois de validar o administrador.
alter table public.adocao_solicitacoes enable row level security;

drop policy if exists "adocao_solicitacoes_select" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_insert" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_update" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_delete" on public.adocao_solicitacoes;
drop policy if exists "adocao_solicitacoes_select_admin" on public.adocao_solicitacoes;

create policy "adocao_solicitacoes_select_admin"
  on public.adocao_solicitacoes
  for select
  to authenticated
  using (public.ccz_usuario_autorizado());

-- 6.4 PERMISSÕES DE COLUNA ---------------------------------------------------
-- RLS controla LINHAS, não COLUNAS. Para que adotado_por e status_alterado_em
-- (dados internos de controle) não sejam lidos pelo portal público, o SELECT
-- da chave pública é concedido COLUNA A COLUNA.

revoke all on table public.ccz_animais from anon, authenticated;
grant select (id, id_animal, nome, especie, sexo, filhote, descricao, foto, created_at)
  on public.ccz_animais to anon, authenticated;
grant select on public.ccz_animais to authenticated;

-- Histórico e solicitações: nenhum privilégio direto para anon.
revoke all on table public.ccz_animais_status_historico from anon, authenticated;
grant select on public.ccz_animais_status_historico to authenticated;

revoke all on table public.adocao_solicitacoes from anon, authenticated;
grant select on public.adocao_solicitacoes to authenticated;

-- Sequência usada pela função de solicitação (a chave pública não insere
-- direto; a função SECURITY DEFINER insere com o dono da função).
-- Só age se a sequence existir (a tabela pode usar uuid como chave).
do $$
begin
  if to_regclass('public.adocao_solicitacoes_id_seq') is not null then
    execute 'revoke all on sequence public.adocao_solicitacoes_id_seq from anon, authenticated';
  end if;
end
$$;

-- 6.5 PERMISSÕES DAS FUNÇÕES ------------------------------------------------
-- A chave pública pode abrir uma solicitação (é o formulário do portal) e
-- NÃO pode executar a alteração de status.
revoke all on function public.ccz_cargo_autorizado(text) from public, anon;
revoke all on function public.ccz_usuario_autorizado() from public, anon;
revoke all on function public.ccz_alterar_status_adocao(text, text, text) from public, anon;
revoke all on function public.ccz_abrir_solicitacao_adocao(text, text, text, text, text, text, text) from public;
grant execute on function public.ccz_abrir_solicitacao_adocao(text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.ccz_alterar_status_adocao(text, text, text) to authenticated, service_role;
grant execute on function public.ccz_usuario_autorizado() to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. CONFERÊNCIA (execute depois do commit, em consultas separadas)
-- ─────────────────────────────────────────────────────────────────────────────
-- Quantos animais por status (nenhum animal pode desaparecer):
--   select status_adocao, count(*) from public.ccz_animais group by 1;
-- Nenhum animal ficou fora da classificação:
--   select count(*) from public.ccz_animais where status_adocao is null;
-- Histórico inicial criado:
--   select origem, count(*) from public.ccz_animais_status_historico group by 1;
-- Políticas ativas:
--   select tablename, policyname, cmd, roles from pg_policies
--    where tablename in ('ccz_animais','ccz_animais_status_historico','adocao_solicitacoes')
--    order by 1,2;
-- auth.uid() oficial preservada (não deve aparecer como criada por este arquivo):
--   select n.nspname, p.proname, p.prosecdef
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'auth' and p.proname = 'uid';

-- ============================================================================
-- 8. PASSO A PASSO DEPOIS DE EXECUTAR ESTE ARQUIVO
-- ============================================================================
-- 8.1 Criar o usuário de teste no Supabase Auth (Dashboard → Authentication →
--     Users → Add user):
--        email:    ccz.teste@exemplo.gov.br
--        senha:    (defina uma senha de teste e NÃO a reutilize em produção)
--        Confirmar e-mail: sim (Auto Confirm User)
--     O trigger da seção 1 cria o perfil automaticamente com cargo
--     'comunicacao'. Para testar o CCZ, ajuste o cargo:
--        update public.profiles set cargo = 'ccz'
--         where email = 'ccz.teste@exemplo.gov.br';
--
-- 8.2 Cadastrar animais FICTÍCIOS (Dashboard → Table Editor → ccz_animais, ou
--     SQL). Nenhum dado real:
--        insert into public.ccz_animais (nome, especie, sexo, filhote, descricao)
--        values ('Animal Teste A', 'Cachorro', 'macho', false, 'Registro fictício de homologação'),
--               ('Animal Teste B', 'Gato', 'femea', true, 'Registro fictício de homologação');
--
-- 8.3 Rodar a bateria de RLS/funções (roda em BEGIN … ROLLBACK):
--        supabase/testes/rls-funcoes.sql  (via psql) ou
--        npm run test:adocao:real         (com as variáveis SUPABASE_TESTE_*)
--
-- 8.4 Reverter, se precisar recomeçar: supabase/supabase-adocao-status-rollback.sql
--     (atenção: ele restaura as políticas públicas antigas, que são inseguras).
-- ============================================================================
