// ═══════════════════════════════════════════════════════════════════════════
// TESTES DE SEGURANÇA E CONCORRÊNCIA (simulados)
// ─────────────────────────────────────────────────────────────────────────
// Uso:  npm run test:adocao:seguranca
//
// Cenários:
//   • alteração direta pelo cliente público (chave anon) → recusada;
//   • consulta pública de animal adotado → não aparece;
//   • consulta pública do histórico → vazio;
//   • consulta pública das solicitações (dados pessoais) → vazio;
//   • usuário autenticado sem autorização → 403 e nada muda;
//   • manipulação do id do usuário responsável → ignorada (vem da sessão);
//   • requisições simultâneas no mesmo animal → um único histórico;
//   • dupla confirmação de adoção → 409, sem histórico duplicado;
//   • falha ao gravar o histórico → nada é consolidado (rollback);
//   • solicitação de adoção concorrente com a confirmação → sem duplicidade;
//   • preservação dos animais existentes após a migração.
//
// O RLS aqui é SIMULADO (ver _base-adocao.mjs). A prova real das políticas
// está em supabase/testes/rls.mjs e roda contra um Supabase de teste.
// ═══════════════════════════════════════════════════════════════════════════

import {
  db,
  CARGOS_CCZ,
  sim,
  rotaAnimais,
  rotaSolicitacoes,
  ID_PACOCA,
  ID_LEGADO,
  ANIMAL_COMPLETO,
  requisicao,
  ler,
  semear,
  checar,
  relatorio
} from './_base-adocao.mjs'

semear()

// ── 1. Alteração direta pelo cliente público (chave anon) ──────────────────
{
  const { supabase } = await import('@/lib/supabase')
  const update = await supabase.from('ccz_animais').update({ status_adocao: 'adotado' }).eq('id', ID_PACOCA)
  const insert = await supabase.from('ccz_animais').insert([{ id: 'x', nome: 'Invasor' }])
  const del = await supabase.from('ccz_animais').delete().eq('id', ID_PACOCA)
  const noBanco = db.ccz_animais.find((a) => a.id === ID_PACOCA)

  checar('Chave pública não altera status diretamente na tabela',
    !!update.error && noBanco.status_adocao === 'disponivel', JSON.stringify(update.error || {}))
  checar('Chave pública não cadastra animal diretamente na tabela',
    !!insert.error && !db.ccz_animais.some((a) => a.nome === 'Invasor'))
  checar('Chave pública não exclui animal diretamente na tabela',
    !!del.error && db.ccz_animais.some((a) => a.id === ID_PACOCA))
}

// ── 2. Consulta pública de animal adotado ─────────────────────────────────
{
  await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_PACOCA, status: 'adotado' } }))
  const { supabase } = await import('@/lib/supabase')
  const { data } = await supabase.from('ccz_animais').select('*')
  const viaApi = await ler(await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais' })))
  const nomesTabela = (data || []).map((a) => a.nome)
  const nomesApi = (viaApi.corpo.animais || []).map((a) => a.nome)

  checar('Consulta pública direta na tabela não enxerga animal adotado',
    !nomesTabela.includes('Paçoca'), nomesTabela.join(','))
  checar('Consulta pública pela API não devolve animal adotado',
    !nomesApi.includes('Paçoca'), nomesApi.join(','))
  checar('A API pública não expõe colunas internas (adotado_por, status_alterado_em)',
    (viaApi.corpo.animais || []).every((a) => !('adotado_por' in a) && !('status_alterado_em' in a)))
}

// ── 3. Consulta pública do histórico ──────────────────────────────────────
{
  const { supabase } = await import('@/lib/supabase')
  const { data, error } = await supabase.from('ccz_animais_status_historico').select('*')
  checar('Chave pública não lê o histórico de alterações',
    !error && Array.isArray(data) && data.length === 0,
    `linhas=${data?.length}`)
}

// ── 4. Consulta pública das solicitações (dados pessoais) ─────────────────
{
  await rotaSolicitacoes.POST(
    requisicao({
      url: 'http://localhost/api/adocao-solicitacoes',
      metodo: 'POST',
      corpo: { animalId: ID_LEGADO, animalNome: 'Bolinha', nome: 'Ciclano', cpf: '111.111.111-11' }
    })
  )
  const { supabase } = await import('@/lib/supabase')
  const { data } = await supabase.from('adocao_solicitacoes').select('*')
  checar('Chave pública não lê solicitações (CPF, telefone, endereço)',
    Array.isArray(data) && data.length === 0, `linhas=${data?.length}`)
}

// ── 5. Usuário autenticado sem autorização ────────────────────────────────
{
  const antes = JSON.stringify(db.ccz_animais.map((a) => [a.id, a.status_adocao]))
  const lista = await ler(await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais?admin=1', token: 'token-comunicacao' })))
  const patch = await ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-comunicacao', corpo: { id: ID_LEGADO, status: 'adotado' } })))
  const sol = await ler(await rotaSolicitacoes.GET(requisicao({ url: 'http://localhost/api/adocao-solicitacoes', token: 'token-comunicacao' })))
  const depois = JSON.stringify(db.ccz_animais.map((a) => [a.id, a.status_adocao]))

  checar('Usuário autenticado sem cargo autorizado recebe 403 na lista, na alteração e nas solicitações',
    lista.statusHttp === 403 && patch.statusHttp === 403 && sol.statusHttp === 403,
    `lista=${lista.statusHttp} patch=${patch.statusHttp} solicitacoes=${sol.statusHttp}`)
  checar('Nada mudou no banco após as tentativas sem autorização', antes === depois)
}

// ── 6. Manipulação do usuário responsável ─────────────────────────────────
{
  const { statusHttp, corpo } = await ler(
    await rotaAnimais.PATCH(
      requisicao({
        metodo: 'PATCH',
        token: 'token-gestor',
        corpo: {
          id: ID_LEGADO,
          status: 'adotado',
          // Tentativa de forjar identidade no corpo:
          usuario_id: 'u-admin',
          usuario_nome: 'João Admin',
          adotado_por: 'u-admin'
        }
      })
    )
  )
  const animal = db.ccz_animais.find((a) => a.id === ID_LEGADO)
  const historico = db.ccz_animais_status_historico.filter((h) => h.animal_id === ID_LEGADO).pop()

  checar('Id de usuário enviado pelo cliente é ignorado: responsável é o dono da sessão',
    statusHttp === 200 &&
      animal.adotado_por === 'u-gestor' &&
      historico.usuario_id === 'u-gestor' &&
      historico.usuario_nome === 'Paulo Gestor',
    `adotado_por=${animal.adotado_por} historico=${historico?.usuario_id}`)

  checar('Resposta da API não devolve o nome do usuário forjado',
    corpo.animal?.adotado_por === 'u-gestor')
}

// ── 7. Requisições simultâneas no mesmo animal ────────────────────────────
{
  semear()
  sim.esperaTravaMs = 20

  const resultados = await Promise.all([
    ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_PACOCA, status: 'adotado' } }))),
    ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-admin', corpo: { id: ID_PACOCA, status: 'adotado' } }))),
    ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-master', corpo: { id: ID_PACOCA, status: 'adotado' } })))
  ])

  const codigos = resultados.map((r) => r.statusHttp).sort()
  const historico = db.ccz_animais_status_historico.filter((h) => h.animal_id === ID_PACOCA)
  const animal = db.ccz_animais.find((a) => a.id === ID_PACOCA)

  checar('Três confirmações simultâneas: uma vence (200) e as outras recebem 409',
    codigos.filter((c) => c === 200).length === 1 && codigos.filter((c) => c === 409).length === 2,
    `http=${codigos.join(',')}`)
  checar('Requisições simultâneas gravam UM único registro no histórico',
    historico.length === 1, `historico=${historico.length}`)
  checar('O status final é consistente (adotado) com data e responsável únicos',
    animal.status_adocao === 'adotado' && !!animal.data_adocao && !!animal.adotado_por)

  sim.esperaTravaMs = 0
}

// ── 8. Dupla confirmação (duplo clique) ───────────────────────────────────
{
  semear()
  const primeiro = await ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_PACOCA, status: 'adotado' } })))
  const segundo = await ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_PACOCA, status: 'adotado' } })))
  const historico = db.ccz_animais_status_historico.filter((h) => h.animal_id === ID_PACOCA)

  checar('Dupla confirmação de adoção: segunda chamada recebe 409',
    primeiro.statusHttp === 200 && segundo.statusHttp === 409,
    `1=${primeiro.statusHttp} 2=${segundo.statusHttp}`)
  checar('Dupla confirmação não duplica histórico', historico.length === 1, `historico=${historico.length}`)
}

// ── 9. Falha ao gravar o histórico → nada é consolidado ───────────────────
{
  semear()
  const antes = JSON.stringify(db.ccz_animais.find((a) => a.id === ID_PACOCA))
  sim.falharHistorico = true

  const { statusHttp } = await ler(
    await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_PACOCA, status: 'adotado' } }))
  )
  const depois = JSON.stringify(db.ccz_animais.find((a) => a.id === ID_PACOCA))
  const historico = db.ccz_animais_status_historico.filter((h) => h.animal_id === ID_PACOCA)

  sim.falharHistorico = false

  checar('Falha na gravação do histórico devolve erro (500)', statusHttp === 500, `http=${statusHttp}`)
  checar('Falha na gravação do histórico não consolida a mudança de status (rollback)',
    antes === depois && historico.length === 0,
    `status=${JSON.parse(depois).status_adocao} historico=${historico.length}`)
}

// ── 10. Solicitação concorrente com a confirmação da adoção ───────────────
{
  semear()
  sim.esperaTravaMs = 20

  const [adocao, solicitacao] = await Promise.all([
    ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_PACOCA, status: 'adotado' } }))),
    ler(await rotaSolicitacoes.POST(
      requisicao({
        url: 'http://localhost/api/adocao-solicitacoes',
        metodo: 'POST',
        corpo: { animalId: ID_PACOCA, animalNome: 'Paçoca', nome: 'Concorrente', cpf: '222.222.222-22' }
      })
    ))
  ])

  const animal = db.ccz_animais.find((a) => a.id === ID_PACOCA)
  const solicitacoes = db.adocao_solicitacoes.filter((s) => s.animal_id === ID_PACOCA)

  checar('Adoção e solicitação simultâneas não geram registro inconsistente',
    adocao.statusHttp === 200 &&
      ((solicitacao.statusHttp === 200 && solicitacoes.length === 1 && animal.status_adocao === 'adotado') ||
        (solicitacao.statusHttp === 409 && solicitacoes.length === 0)),
    `adocao=${adocao.statusHttp} solicitacao=${solicitacao.statusHttp} solicitacoes=${solicitacoes.length}`)

  // A solicitação que chegou antes não é apagada nem duplicada pela adoção.
  checar('Solicitações anteriores do animal permanecem (nenhuma é removida pela adoção)',
    db.adocao_solicitacoes.length === solicitacoes.length)

  sim.esperaTravaMs = 0
}

// ── 11. Preservação dos animais existentes após a migração ────────────────
{
  semear()
  // Estado depois da migração: todos os registros antigos com status gravado.
  db.ccz_animais = db.ccz_animais.map((a) => ({ ...a, status_adocao: a.status_adocao || 'disponivel' }))

  const { supabase } = await import('@/lib/supabase')
  const { data: publicos } = await supabase.from('ccz_animais').select('*')

  checar('Nenhum animal existente desaparece do portal após a migração',
    publicos.length === db.ccz_animais.length, `portal=${publicos.length} total=${db.ccz_animais.length}`)
  checar('Fotos e descrições dos animais existentes continuam intactas',
    db.ccz_animais.every((a) => a.foto && a.descricao))
  checar('Registro antigo sem status é exibido como disponível (não some)',
    publicos.some((a) => a.id === ID_LEGADO))
}

relatorio('Segurança e concorrência (simulados) — status de adoção do CCZ')
