-- ============================================================================
-- EXECUTAR NO SQL EDITOR DO SUPABASE DE TESTE
-- Projeto: vkolyqpxwogdpfcmscqm  (SOMENTE TESTE — nunca produção)
-- ============================================================================
-- O que este arquivo faz:
--   Aplica APENAS a versão definitiva de public.ccz_alterar_status_adocao.
--   Não cria, não altera e não apaga tabelas, políticas ou dados.
--
-- Por que é necessário:
--   A função instalada no projeto de teste recusa chamadas sem sessão de
--   usuário e não registra o funcionário corretamente. Esta versão:
--     • exige sessão autenticada (auth.uid()) — a identidade vem do JWT, nunca
--       do corpo da requisição;
--     • confere o cargo em profiles (admin/master/gestor/ccz);
--     • NÃO autoriza por papel de banco: qualquer usuário pode executar
--       SET ROLE na própria conexão, então o papel não prova nada;
--     • grava status, data, adotado_por e histórico na mesma transação;
--     • tira a chave pública (anon) de execução.
--
-- Seguro para rodar mais de uma vez.
-- ============================================================================

drop function if exists public.ccz_alterar_status_adocao(text, text, text) cascade;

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

-- Permissões: a chave pública NÃO executa; usuário autenticado sim.
revoke all on function public.ccz_alterar_status_adocao(text, text, text) from public, anon;
grant execute on function public.ccz_alterar_status_adocao(text, text, text) to authenticated, service_role;

-- Conferência (deve listar authenticated e service_role, sem anon):
select p.proacl
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname = 'ccz_alterar_status_adocao';
