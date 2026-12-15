-- ============================================================================
-- PORTAL SAÚDE DIGITAL — STATUS DE ADOÇÃO DOS ANIMAIS DO CCZ
-- Versão 2 (inclui RLS, funções atômicas e reversão)
-- ============================================================================
-- Migração VERSIONADA, NÃO DESTRUTIVA e IDEMPOTENTE.
-- Pode ser executada mais de uma vez sem efeito colateral.
--
-- O que faz:
--   1. Acrescenta à public.ccz_animais:
--        status_adocao, data_adocao, adotado_por, status_alterado_em
--      com constraints de consistência.
--   2. Cria public.ccz_animais_status_historico (cada alteração de status).
--   3. Cria a função public.ccz_alterar_status_adocao(...): troca o status e
--      grava o histórico DENTRO DE UMA ÚNICA TRANSAÇÃO. Se qualquer parte
--      falhar, nada é consolidado.
--   4. Cria a função public.ccz_abrir_solicitacao_adocao(...): abre a
--      solicitação pública somente se o animal estiver disponível, com trava
--      de linha — impede adoção simultânea e solicitação concorrente.
--   5. Substitui as políticas RLS de ccz_animais e adocao_solicitacoes:
--      a chave pública (anon) lê apenas animais disponíveis e não escreve
--      nada; o histórico é totalmente fechado; administração é só para
--      usuário autenticado com cargo autorizado.
--
-- O que NÃO faz:
--   • Não exclui tabelas, colunas, fotos, relacionamentos ou solicitações.
--   • Não apaga nenhum animal.
--   • Não altera nenhum dado existente, exceto preencher status_adocao nas
--     linhas em que ele estiver nulo (toda a base atual vira 'disponivel',
--     que é o comportamento de hoje: todos aparecem no portal).
--
-- PRÉ-REQUISITOS (num projeto Supabase NOVO, rode antes desta migração)
--   1. public.ccz_animais      → rode supabase/supabase-tabelas-policies.sql
--                                (cria as tabelas base do portal) e, se o
--                                projeto nunca teve o módulo do CCZ, crie a
--                                tabela com as colunas listadas no bloco 0.
--   2. public.profiles         → tabela do portal (id = auth.users.id, cargo).
--                                É lida pelas funções de cargo.
--   3. public.adocao_solicitacoes → rode supabase/supabase-adocao-solicitacoes.sql
--                                (opcional: a migração cria a tabela se faltar).
--   Se qualquer pré-requisito faltar, esta migração PARA com mensagem clara
--   e desfaz tudo (roda dentro de uma transação).
--
-- ORDEM DE APLICAÇÃO
--   1. Pré-requisitos acima (só em projeto novo).
--   2. Aplicar esta migração (ambiente de TESTE primeiro).
--   3. Publicar o código que usa as funções e envia o token do administrador.
--   4. Conferir as consultas da seção 7.
--
-- REVERSÃO: arquivo supabase/supabase-adocao-status-rollback.sql.
-- ============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. PRÉ-REQUISITOS (falha cedo, com mensagem clara, em projeto incompleto)
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.ccz_animais') is null then
    raise exception
      'Tabela public.ccz_animais não existe. Rode antes supabase/supabase-tabelas-policies.sql (ou crie a tabela base do CCZ) e execute esta migração de novo.';
  end if;

  if to_regclass('public.profiles') is null then
    raise exception
      'Tabela public.profiles não existe. Ela guarda o cargo de cada usuário e é usada pelas funções de permissão. Crie a tabela antes desta migração.';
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
    check (status_anterior is null or status_anterior in ('disponivel', 'adotado')),
  constraint ccz_animais_status_historico_muda_check
    check (status_anterior is null or status_anterior <> status_novo)
);

comment on table public.ccz_animais_status_historico is
  'Histórico de cada alteração de status de adoção dos animais do CCZ.';

create index if not exists idx_ccz_animais_status_historico_animal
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
  'Verdadeiro quando o usuário autenticado tem cargo autorizado no módulo do CCZ.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. ALTERAÇÃO DE STATUS ATÔMICA
-- ─────────────────────────────────────────────────────────────────────────────
-- Uma única transação: trava a linha do animal, valida o status, atualiza e
-- grava o histórico. Qualquer erro desfaz tudo.
--
-- O usuário responsável vem de auth.uid() (sessão autenticada), nunca de um
-- identificador enviado pelo cliente.
--
-- Devolve jsonb: { ok, codigo, mensagem, animal_id, status_anterior, status_novo, historico_id }
-- Códigos: ALTERADO | MESMO_STATUS | NAO_ENCONTRADO | NAO_AUTENTICADO | SEM_PERMISSAO | STATUS_INVALIDO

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
  'Altera o status de adoção e grava o histórico na mesma transação. Exige sessão autenticada com cargo autorizado.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. ABERTURA DE SOLICITAÇÃO DE ADOÇÃO ATÔMICA
-- ─────────────────────────────────────────────────────────────────────────────
-- Verifica o status e insere a solicitação na mesma transação, com trava de
-- linha no animal: uma confirmação de adoção não pode "passar por cima" de uma
-- solicitação que chegou ao mesmo tempo, nem o contrário.
--
-- Dados pessoais: a função só aceita os campos previstos; nada além disso é
-- gravado. A leitura das solicitações fica fechada para a chave pública.
--
-- Devolve jsonb: { ok, codigo, mensagem, solicitacao_id }
-- Códigos: CRIADA | INDISPONIVEL | NAO_ENCONTRADO | DADOS_INVALIDOS

create or replace function public.ccz_abrir_solicitacao_adocao(
  p_animal_id  text,
  p_animal_nome text,
  p_nome       text,
  p_cpf        text,
  p_email      text default null,
  p_telefone   text default null,
  p_mensagem   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_status_adocao text;
  v_id            bigint;
begin
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_cpf), '') = '' then
    return jsonb_build_object('ok', false, 'codigo', 'DADOS_INVALIDOS',
                              'mensagem', 'Nome e CPF são obrigatórios.');
  end if;

  select coalesce(a.status_adocao, 'disponivel')
    into v_status_adocao
    from public.ccz_animais a
   where a.id::text = p_animal_id
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'codigo', 'NAO_ENCONTRADO',
                              'mensagem', 'Animal não encontrado.');
  end if;

  if v_status_adocao = 'adotado' then
    return jsonb_build_object('ok', false, 'codigo', 'INDISPONIVEL',
                              'mensagem', 'Este animal já foi adotado.');
  end if;

  insert into public.adocao_solicitacoes
    (animal_id, animal_nome, nome, cpf, email, telefone, mensagem)
  values
    (p_animal_id, p_animal_nome, trim(p_nome), trim(p_cpf),
     nullif(trim(coalesce(p_email, '')), ''),
     nullif(trim(coalesce(p_telefone, '')), ''),
     nullif(trim(coalesce(p_mensagem, '')), ''))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'codigo', 'CRIADA',
                            'mensagem', 'Solicitação registrada com sucesso.',
                            'solicitacao_id', v_id);
end;
$$;

comment on function public.ccz_abrir_solicitacao_adocao(text, text, text, text, text, text, text) is
  'Registra solicitação de adoção apenas para animal disponível, com trava de linha (sem corrida com a confirmação da adoção).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. POLÍTICAS RLS
-- ─────────────────────────────────────────────────────────────────────────────

-- 6.1 ANIMAIS -----------------------------------------------------------------
alter table public.ccz_animais enable row level security;

-- Remove TODAS as políticas existentes da tabela, por varredura em
-- pg_policies — não por uma lista de nomes. Motivo comprovado em produção:
-- políticas criadas à mão no painel do Supabase, com nomes que esta migração
-- não conhecia, sobreviveram à lista fixa e continuaram valendo:
--   • "Permitir leitura publica de ccz_animais"      → SELECT USING (true)
--   • "Permitir gestao de ccz_animais por autenticados" → escrita livre
-- Políticas permissivas de SELECT são somadas por OR: enquanto uma delas
-- existir, a política pública abaixo (status_adocao = 'disponivel') é inútil
-- e animais adotados voltam a aparecer no portal.
do $$
declare
  p record;
begin
  for p in
    select policyname from pg_policies
     where schemaname = 'public' and tablename = 'ccz_animais'
  loop
    execute format('drop policy if exists %I on public.ccz_animais', p.policyname);
    raise notice 'política antiga removida de ccz_animais: %', p.policyname;
  end loop;
end
$$;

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
-- Em projeto novo a tabela pode não existir: cria a estrutura mínima para que
-- as políticas abaixo possam ser aplicadas (a API usa as colunas indicadas).
-- Estrutura idêntica a supabase/supabase-adocao-solicitacoes.sql (idempotente).
create table if not exists public.adocao_solicitacoes (
  id          uuid not null default gen_random_uuid(),
  animal_id   text,
  animal_nome text,
  nome        text not null,
  cpf         text,
  telefone    text,
  rua         text,
  numero      text,
  bairro      text,
  cidade      text,
  cep         text,
  status      text default 'nova',
  created_at  timestamptz default now(),
  constraint adocao_solicitacoes_pkey primary key (id)
);

create index if not exists idx_adocao_solicitacoes_created_at
  on public.adocao_solicitacoes (created_at desc);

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
--
-- Efeito colateral assumido: uma consulta anon que peça `select *` passa a
-- receber erro de permissão. O portal não faz isso — a API pública usa uma
-- lista explícita de campos (CAMPOS_PUBLICOS em src/app/api/animais/route.js)
-- e lê com service_role. Se algum outro ponto do site fizer `select *` em
-- ccz_animais com a chave pública, ele precisa ser ajustado.
revoke all on table public.ccz_animais from anon, authenticated;

grant select (
  id, id_animal, nome, especie, sexo, filhote, descricao, foto, created_at
) on public.ccz_animais to anon;

grant select, insert, update, delete on public.ccz_animais to authenticated;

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
grant execute on function public.ccz_cargo_autorizado(text) to authenticated, service_role;

commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. CONFERÊNCIA (execute depois da migração, fora da transação)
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
