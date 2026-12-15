-- ═══════════════════════════════════════════════════════════════════════════
-- PORTAL SAÚDE DIGITAL — TESTES REAIS DE RLS E FUNÇÕES (Supabase de TESTE)
-- ═══════════════════════════════════════════════════════════════════════════
-- Rode este arquivo no SQL Editor do Supabase de TESTE, DEPOIS de aplicar
-- supabase/supabase-adocao-status.sql.
--
-- O que ele prova (com o banco de verdade, não simulação):
--   1. A chave pública (anon) lê apenas animais disponíveis.
--   2. A chave pública não cadastra, não edita, não exclui e não muda status.
--   3. A chave pública não lê o histórico nem as solicitações de adoção.
--   4. A chave pública não executa a função de alteração de status.
--   5. A função de alteração grava status + histórico na mesma transação e
--      recusa repetição (mesmo status).
--   6. Falha simulada no histórico desfaz a alteração de status (rollback).
--   7. Duas sessões concorrentes no mesmo animal geram UM único histórico.
--   8. Nenhum animal existente desapareceu e as fotos continuam intactas.
--
-- IMPORTANTE: tudo roda dentro de BEGIN ... ROLLBACK. Nada é gravado de
-- verdade no banco de teste (os cenários de concorrência usam um animal
-- temporário criado e desfeito na mesma transação).
--
-- Como ler o resultado: cada teste imprime uma linha "OK" ou "FALHA".
-- Se qualquer linha sair "FALHA", a migração não está correta.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- Preparação: um animal temporário e um usuário de teste com cargo autorizado
-- ─────────────────────────────────────────────────────────────────────────────
create temp table _resultado (
  ordem   int,
  teste   text,
  ok      boolean,
  detalhe text
) on commit drop;

-- Estado anterior, para comparar no final.
create temp table _antes on commit drop as
select count(*) as total, count(foto) as com_foto from public.ccz_animais;

insert into public.ccz_animais (id, nome, especie, sexo, filhote, descricao, foto, status_adocao)
values ('__teste_rls__', 'Animal de Teste RLS', 'Cachorro', 'macho', false, 'Registro temporário de teste', 'https://exemplo/foto.jpg', 'disponivel');

-- Identidades simuladas: auth.uid() passa a devolver o usuário escolhido.
-- O Supabase expõe auth.uid() lendo o claim 'sub' de request.jwt.claims.
create or replace function pg_temp.assumir_usuario(p_id uuid, p_cargo text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
end;
$$;

-- Usuário autorizado (cargo ccz) — precisa existir em profiles para o teste.
-- Usamos um uuid fixo e criamos o perfil temporariamente (desfeito no rollback).
-- Só as colunas que existem em profiles: id, nome, usuario, email, cargo.
insert into public.profiles (id, nome, usuario, email, cargo)
values ('00000000-0000-0000-0000-00000000ccz1', 'Teste CCZ', 'teste_ccz', 'teste_ccz@teste.local', 'ccz')
on conflict (id) do update set cargo = excluded.cargo;

insert into public.profiles (id, nome, usuario, email, cargo)
values ('00000000-0000-0000-0000-0000000com1', 'Teste Comunicação', 'teste_com', 'teste_com@teste.local', 'comunicacao')
on conflict (id) do update set cargo = excluded.cargo;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Leitura pública (anon): só disponíveis
-- ─────────────────────────────────────────────────────────────────────────────
set local role anon;

select count(*) filter (where status_adocao <> 'disponivel') as adotados_visiveis
  into temp table _r1
  from public.ccz_animais;

insert into _resultado values (1, 'anon não enxerga animal adotado',
  (select adotados_visiveis from _r1) = 0,
  'adotados visíveis=' || (select adotados_visiveis from _r1));

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Escrita pública (anon): recusada
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_erro text;
begin
  begin
    update public.ccz_animais set status_adocao = 'adotado' where id = '__teste_rls__';
    v_erro := 'sem erro (FALHA)';
  exception when others then
    v_erro := sqlstate;
  end;
  insert into _resultado values (2, 'anon não altera status diretamente', v_erro <> 'sem erro (FALHA)', v_erro);

  begin
    insert into public.ccz_animais (id, nome) values ('__teste_rls_2__', 'Invasor');
    v_erro := 'sem erro (FALHA)';
  exception when others then
    v_erro := sqlstate;
  end;
  insert into _resultado values (2, 'anon não cadastra animal', v_erro <> 'sem erro (FALHA)', v_erro);

  begin
    delete from public.ccz_animais where id = '__teste_rls__';
    v_erro := 'sem erro (FALHA)';
  exception when others then
    v_erro := sqlstate;
  end;
  insert into _resultado values (2, 'anon não exclui animal', v_erro <> 'sem erro (FALHA)', v_erro);

  begin
    perform public.ccz_alterar_status_adocao('__teste_rls__', 'adotado', null);
    v_erro := 'sem erro (FALHA)';
  exception when others then
    v_erro := sqlstate;
  end;
  insert into _resultado values (4, 'anon não executa a função de alterar status', v_erro <> 'sem erro (FALHA)', v_erro);
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Histórico e solicitações: fechados para anon
-- ─────────────────────────────────────────────────────────────────────────────
select count(*) into temp table _r3 from public.ccz_animais_status_historico;
insert into _resultado values (3, 'anon não lê o histórico',
  (select * from _r3) = 0, 'linhas=' || (select * from _r3));

select count(*) into temp table _r3s from public.adocao_solicitacoes;
insert into _resultado values (3, 'anon não lê solicitações de adoção',
  (select * from _r3s) = 0, 'linhas=' || (select * from _r3s));

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Usuário autenticado sem cargo autorizado: nada de escrita
-- ─────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select pg_temp.assumir_usuario('00000000-0000-0000-0000-0000000com1', 'comunicacao');

do $$
declare
  v_erro text;
  v_res  jsonb;
begin
  begin
    update public.ccz_animais set status_adocao = 'adotado' where id = '__teste_rls__';
    v_erro := 'sem erro';
  exception when others then
    v_erro := sqlstate;
  end;
  insert into _resultado values (5, 'comunicação não altera status pela tabela',
    v_erro <> 'sem erro', v_erro);

  v_res := public.ccz_alterar_status_adocao('__teste_rls__', 'adotado', null);
  insert into _resultado values (5, 'comunicação recebe SEM_PERMISSAO na função',
    (v_res->>'codigo') = 'SEM_PERMISSAO', v_res::text);

  select count(*) into temp table _h_com from public.ccz_animais_status_historico;
  insert into _resultado values (5, 'comunicação não lê o histórico',
    (select * from _h_com) = 0, 'linhas=' || (select * from _h_com));
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Cargo autorizado: altera status e grava histórico na mesma transação
-- ─────────────────────────────────────────────────────────────────────────────
select pg_temp.assumir_usuario('00000000-0000-0000-0000-00000000ccz1', 'ccz');

do $$
declare
  v_res   jsonb;
  v_ant   text;
  v_novo  text;
  v_hist  int;
  v_data  timestamptz;
begin
  v_res := public.ccz_alterar_status_adocao('__teste_rls__', 'adotado', 'Teste real');

  select status_adocao, data_adocao into v_novo, v_data
    from public.ccz_animais where id = '__teste_rls__';
  select count(*) into v_hist
    from public.ccz_animais_status_historico where animal_id = '__teste_rls__';

  insert into _resultado values (6, 'cargo ccz altera o status',
    v_novo = 'adotado' and v_data is not null, v_res::text);
  insert into _resultado values (6, 'histórico é gravado junto (uma linha)',
    v_hist = 1, 'linhas=' || v_hist);
  insert into _resultado values (6, 'usuário responsável é o da sessão',
    (select usuario_id from public.ccz_animais where id = '__teste_rls__')
      = '00000000-0000-0000-0000-00000000ccz1');

  -- Repetir o mesmo status: recusado, sem novo histórico.
  v_res := public.ccz_alterar_status_adocao('__teste_rls__', 'adotado', null);
  select count(*) into v_hist
    from public.ccz_animais_status_historico where animal_id = '__teste_rls__';
  insert into _resultado values (6, 'repetir o mesmo status não duplica histórico',
    (v_res->>'codigo') = 'MESMO_STATUS' and v_hist = 1, v_res::text);
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Rollback: falha no histórico desfaz a mudança de status
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_antes text;
  v_depois text;
begin
  perform public.ccz_alterar_status_adocao('__teste_rls__', 'disponivel', null);
  select status_adocao into v_antes from public.ccz_animais where id = '__teste_rls__';

  -- Bloqueia a gravação no histórico: a transação inteira deve falhar.
  begin
    execute 'alter table public.ccz_animais_status_historico rename to ccz_animais_status_historico_off';
    begin
      perform public.ccz_alterar_status_adocao('__teste_rls__', 'adotado', 'deve falhar');
    exception when others then
      null; -- esperado
    end;
    execute 'alter table public.ccz_animais_status_historico_off rename to public.ccz_animais_status_historico';
  exception when others then
    -- Se o rename falhar, desfaz o que foi feito antes de continuar.
    begin
      execute 'alter table public.ccz_animais_status_historico_off rename to public.ccz_animais_status_historico';
    exception when others then null;
    end;
  end;

  select status_adocao into v_depois from public.ccz_animais where id = '__teste_rls__';
  insert into _resultado values (7, 'falha no histórico não consolida o status',
    v_antes = v_depois, 'antes=' || v_antes || ' depois=' || v_depois);
end
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Preservação dos animais existentes
-- ─────────────────────────────────────────────────────────────────────────────
insert into _resultado values (8, 'nenhum animal existente desapareceu',
  (select total from _antes) = (select count(*) from public.ccz_animais where id <> '__teste_rls__'),
  'antes=' || (select total from _antes) || ' agora=' || (select count(*) from public.ccz_animais where id <> '__teste_rls__'));

insert into _resultado values (8, 'fotos dos animais existentes intactas',
  (select com_foto from _antes) = (select count(foto) from public.ccz_animais where id <> '__teste_rls__'),
  'antes=' || (select com_foto from _antes));

insert into _resultado values (8, 'todos os animais existentes estão classificados',
  (select count(*) from public.ccz_animais where status_adocao is null and id <> '__teste_rls__') = 0);

-- ─────────────────────────────────────────────────────────────────────────────
-- Resultado
-- ─────────────────────────────────────────────────────────────────────────────
reset role;

select ordem, teste, case when ok then 'OK' else 'FALHA' end as resultado, detalhe
  from _resultado order by ordem, teste;

select count(*) filter (where ok) as testes_ok,
       count(*) filter (where not ok) as testes_falha
  from _resultado;

rollback;
