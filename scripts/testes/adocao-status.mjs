// ═══════════════════════════════════════════════════════════════════════════
// TESTES DE INTEGRAÇÃO (SIMULADOS) — rotas reais + banco em memória
// ─────────────────────────────────────────────────────────────────────────
// Uso:  npm run test:adocao
//
// Estes testes executam o código real das rotas (/api/animais e
// /api/adocao-solicitacoes) e do módulo de autenticação. O banco, a função
// SQL e o RLS são simulados em JavaScript (ver _base-adocao.mjs).
//
// Eles provam: as regras da API, a validação de sessão/cargo, os códigos de
// resposta, a sequência do histórico e o contrato das funções do banco.
// Eles NÃO provam: as políticas RLS reais, a atomicidade real do PostgreSQL,
// a concorrência real de transações. Isso está em supabase/testes/ e só roda
// contra uma instância real de teste (npm run test:adocao:real).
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

// ── 1. Cadastro de um novo animal disponível ───────────────────────────────
{
  const { statusHttp, corpo } = await ler(
    await rotaAnimais.POST(
      requisicao({
        metodo: 'POST',
        token: 'token-ccz',
        corpo: {
          nome: 'Luna',
          especie: 'Gato',
          sexo: 'femea',
          filhote: true,
          descricao: 'Resgatada, vermifugada.',
          foto: 'SEM_FOTO'
        }
      })
    )
  )
  const criado = db.ccz_animais.find((a) => a.nome === 'Luna')
  checar(1, 'Cadastro de animal novo nasce com status "disponivel"',
    statusHttp === 200 && corpo.status === 'success' && criado?.status_adocao === 'disponivel',
    `http=${statusHttp} ${corpo.message || ''}`)
}

const ID_LUNA = db.ccz_animais.find((a) => a.nome === 'Luna').id

// ── 2. Exibição no portal público ──────────────────────────────────────────
{
  const { statusHttp, corpo } = await ler(await rotaAnimais.GET(requisicao()))
  const nomes = (corpo.animais || []).map((a) => a.nome)
  checar(2, 'Portal público lista o animal disponível',
    statusHttp === 200 && nomes.includes('Luna') && nomes.includes('Paçoca'),
    `lista=${nomes.join(',')}`)
}

// ── 3. Marcação como adotado ───────────────────────────────────────────────
{
  const { statusHttp, corpo } = await ler(
    await rotaAnimais.PATCH(
      requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_LUNA, status: 'adotado' } })
    )
  )
  const noBanco = db.ccz_animais.find((a) => a.id === ID_LUNA)
  checar(3, 'PATCH marca como adotado, grava data/hora e o usuário responsável',
    statusHttp === 200 &&
      corpo.animal?.status_adocao === 'adotado' &&
      !!noBanco.data_adocao &&
      noBanco.adotado_por === 'u-ccz',
    `http=${statusHttp} status=${noBanco?.status_adocao} por=${noBanco?.adotado_por}`)
}

// ── 4. Remoção da exibição pública ─────────────────────────────────────────
{
  const lista = await ler(await rotaAnimais.GET(requisicao()))
  const nomes = (lista.corpo.animais || []).map((a) => a.nome)
  const individual = await ler(
    await rotaAnimais.GET(requisicao({ url: `http://localhost/api/animais?id=${ID_LUNA}` }))
  )
  checar(4, 'Animal adotado some da listagem e da consulta individual pública',
    !nomes.includes('Luna') && individual.statusHttp === 404,
    `lista=${nomes.join(',')} individual=${individual.statusHttp}`)
}

// ── 5. Preservação do cadastro e das fotos ─────────────────────────────────
{
  const noBanco = db.ccz_animais.find((a) => a.id === ID_LUNA)
  checar(5, 'Nome, espécie, sexo, idade, descrição e foto intactos após a adoção',
    noBanco.nome === 'Luna' &&
      noBanco.especie === 'Gato' &&
      noBanco.sexo === 'femea' &&
      noBanco.filhote === true &&
      noBanco.descricao === 'Resgatada, vermifugada.' &&
      noBanco.foto === 'SEM_FOTO')

  const pacoca = db.ccz_animais.find((a) => a.id === ANIMAL_COMPLETO.id)
  checar(5, 'Foto existente do animal não é tocada pela mudança de status',
    pacoca.foto === ANIMAL_COMPLETO.foto)
}

// ── 6. Painel administrativo enxerga o adotado ─────────────────────────────
{
  const { statusHttp, corpo } = await ler(
    await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais?admin=1', token: 'token-ccz' }))
  )
  const luna = (corpo.animais || []).find((a) => a.id === ID_LUNA)
  checar(6, 'Painel administrativo continua vendo o animal adotado',
    statusHttp === 200 && luna?.status_adocao === 'adotado')
}

// ── 7. Edição do cadastro de um adotado ────────────────────────────────────
{
  const { statusHttp } = await ler(
    await rotaAnimais.POST(
      requisicao({
        metodo: 'POST',
        token: 'token-ccz',
        corpo: {
          action: 'UPDATE',
          id: ID_LUNA,
          nome: 'Luna',
          especie: 'Gato',
          sexo: 'femea',
          filhote: true,
          descricao: 'Descrição atualizada depois da adoção.',
          foto: 'SEM_FOTO'
        }
      })
    )
  )
  const noBanco = db.ccz_animais.find((a) => a.id === ID_LUNA)
  checar(7, 'Editar o cadastro de um adotado altera só os campos do formulário',
    statusHttp === 200 &&
      noBanco.descricao === 'Descrição atualizada depois da adoção.' &&
      noBanco.status_adocao === 'adotado' &&
      !!noBanco.data_adocao,
    `status=${noBanco?.status_adocao}`)
}

// ── 8. Filtros administrativos ─────────────────────────────────────────────
{
  const todos = await ler(await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais?admin=1', token: 'token-ccz' })))
  const disponiveis = await ler(await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais?admin=1&status=disponivel', token: 'token-ccz' })))
  const adotados = await ler(await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais?admin=1&status=adotado', token: 'token-ccz' })))
  const nomesAdotados = (adotados.corpo.animais || []).map((a) => a.nome)
  const nomesDisponiveis = (disponiveis.corpo.animais || []).map((a) => a.nome)
  checar(8, 'Filtros todos/disponíveis/adotados devolvem as contagens certas',
    todos.corpo.animais?.length === 3 &&
      nomesAdotados.length === 1 && nomesAdotados[0] === 'Luna' &&
      !nomesDisponiveis.includes('Luna') &&
      nomesDisponiveis.length === 2,
    `todos=${todos.corpo.animais?.length} disponiveis=${nomesDisponiveis.join(',')} adotados=${nomesAdotados.join(',')}`)
}

// ── 12. Solicitação para animal adotado ────────────────────────────────────
{
  const { statusHttp } = await ler(
    await rotaSolicitacoes.POST(
      requisicao({
        url: 'http://localhost/api/adocao-solicitacoes',
        metodo: 'POST',
        corpo: { animalId: ID_LUNA, animalNome: 'Luna', nome: 'Fulano de Tal', cpf: '000.000.000-00' }
      })
    )
  )
  checar(12, 'Solicitação para animal adotado é recusada mesmo por acesso direto à API',
    statusHttp === 409 && db.adocao_solicitacoes.length === 0,
    `http=${statusHttp} gravadas=${db.adocao_solicitacoes.length}`)
}

// ── 12b. Solicitação para animal disponível ────────────────────────────────
{
  const { statusHttp } = await ler(
    await rotaSolicitacoes.POST(
      requisicao({
        url: 'http://localhost/api/adocao-solicitacoes',
        metodo: 'POST',
        corpo: {
          animalId: ID_PACOCA,
          animalNome: 'Paçoca',
          nome: 'Ciclano',
          cpf: '111.111.111-11',
          telefone: '(32) 99999-0000',
          rua: 'Rua A',
          numero: '10',
          bairro: 'Centro',
          cidade: 'Muriaé',
          cep: '36880-000'
        }
      })
    )
  )
  const gravada = db.adocao_solicitacoes[0]
  checar(12, 'Solicitação para animal disponível continua sendo aceita',
    statusHttp === 200 && db.adocao_solicitacoes.length === 1)
  checar(12, 'Endereço do formulário é preservado na solicitação (sem perder dados)',
    !!gravada?.mensagem && gravada.mensagem.includes('Rua A') && gravada.mensagem.includes('Muriaé'),
    gravada?.mensagem || 'sem endereço')
  checar(12, 'Solicitação não aceita animal sem id (evita registro órfão)',
    (await ler(await rotaSolicitacoes.POST(
      requisicao({ url: 'http://localhost/api/adocao-solicitacoes', metodo: 'POST', corpo: { nome: 'X', cpf: '1' } })
    ))).statusHttp === 400)
}

// ── 9. Disponibilização novamente ──────────────────────────────────────────
{
  const { statusHttp } = await ler(
    await rotaAnimais.PATCH(
      requisicao({ metodo: 'PATCH', token: 'token-admin', corpo: { id: ID_LUNA, status: 'disponivel' } })
    )
  )
  const noBanco = db.ccz_animais.find((a) => a.id === ID_LUNA)
  checar(9, 'PATCH "disponivel" devolve o animal à adoção e limpa data/usuário',
    statusHttp === 200 &&
      noBanco.status_adocao === 'disponivel' &&
      noBanco.data_adocao === null &&
      noBanco.adotado_por === null,
    `status=${noBanco?.status_adocao} data=${noBanco?.data_adocao}`)
}

// ── 10. Retorno à página pública ───────────────────────────────────────────
{
  const lista = await ler(await rotaAnimais.GET(requisicao()))
  const nomes = (lista.corpo.animais || []).map((a) => a.nome)
  checar(10, 'Animal volta a aparecer no portal público', nomes.includes('Luna'), `lista=${nomes.join(',')}`)
}

// ── 11. Bloqueio por falta de autorização ──────────────────────────────────
{
  const semToken = await ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', corpo: { id: ID_LUNA, status: 'adotado' } })))
  const tokenInvalido = await ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-falso', corpo: { id: ID_LUNA, status: 'adotado' } })))
  const cargoSemPermissao = await ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-comunicacao', corpo: { id: ID_LUNA, status: 'adotado' } })))
  const semPerfil = await ler(await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-sem-perfil', corpo: { id: ID_LUNA, status: 'adotado' } })))
  const adminLista = await ler(await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais?admin=1', token: 'token-falso' })))
  const noBanco = db.ccz_animais.find((a) => a.id === ID_LUNA)

  checar(11, 'Sem token → 401; token inválido → 401; cargo sem permissão → 403; sem perfil → 403',
    semToken.statusHttp === 401 &&
      tokenInvalido.statusHttp === 401 &&
      cargoSemPermissao.statusHttp === 403 &&
      semPerfil.statusHttp === 403,
    `sem=${semToken.statusHttp} invalido=${tokenInvalido.statusHttp} cargo=${cargoSemPermissao.statusHttp} semPerfil=${semPerfil.statusHttp}`)

  checar(11, 'Tentativas não autorizadas não alteram o status nem expõem a lista administrativa',
    noBanco.status_adocao === 'disponivel' && noBanco.data_adocao === null && adminLista.statusHttp === 401,
    `status=${noBanco.status_adocao} lista=${adminLista.statusHttp}`)

  const listaPublicaSemToken = await ler(await rotaAnimais.GET(requisicao({ url: 'http://localhost/api/animais?admin=1' })))
  checar(11, 'Pedir ?admin=1 sem token continua devolvendo só os disponíveis',
    listaPublicaSemToken.statusHttp === 200 &&
      (listaPublicaSemToken.corpo.animais || []).every((a) => (a.status_adocao || 'disponivel') === 'disponivel'))
}

// ── 13. Preservação dos registros anteriores ───────────────────────────────
{
  const pacoca = db.ccz_animais.find((a) => a.id === ANIMAL_COMPLETO.id)
  const legado = db.ccz_animais.find((a) => a.id === ID_LEGADO)
  checar(13, 'Animais que já existiam permanecem no banco com todos os campos',
    db.ccz_animais.length === 3 &&
      pacoca.foto === ANIMAL_COMPLETO.foto &&
      legado.nome === 'Bolinha' &&
      legado.descricao === ANIMAL_COMPLETO.descricao)
  checar(13, 'Solicitação existente do animal disponível permanece vinculada',
    db.adocao_solicitacoes.length === 1 && db.adocao_solicitacoes[0].animal_id === ID_PACOCA)
}

// ── 14. Reflexo imediato no portal ─────────────────────────────────────────
{
  await rotaAnimais.PATCH(
    requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_PACOCA, status: 'adotado' } })
  )
  const lista = await ler(await rotaAnimais.GET(requisicao({ url: `http://localhost/api/animais?t=${Date.now()}` })))
  const nomes = (lista.corpo.animais || []).map((a) => a.nome)
  checar(14, 'Nova adoção reflete na consulta pública seguinte (sem cache)',
    !nomes.includes('Paçoca') && nomes.includes('Luna'), `lista=${nomes.join(',')}`)
}

// ── 15. Histórico em sucessivos ciclos ─────────────────────────────────────
{
  await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_LUNA, status: 'adotado', motivo: 'Segundo ciclo' } }))
  await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-admin', corpo: { id: ID_LUNA, status: 'disponivel', motivo: 'Devolução' } }))

  const historicoLuna = db.ccz_animais_status_historico.filter((h) => h.animal_id === ID_LUNA)
  const sequencia = historicoLuna.map((h) => `${h.status_anterior ?? '-'}→${h.status_novo}`).join(' | ')
  checar(15, 'Histórico guarda todos os ciclos (adoção, devolução, nova adoção, nova devolução)',
    historicoLuna.length === 4 &&
      sequencia === 'disponivel→adotado | adotado→disponivel | disponivel→adotado | adotado→disponivel',
    sequencia)
  checar(15, 'Cada registro do histórico identifica o usuário responsável',
    historicoLuna.every((h) => !!h.usuario_id && !!h.usuario_nome),
    historicoLuna.map((h) => h.usuario_nome).join(','))
  checar(15, 'Motivo informado é gravado', historicoLuna[3].motivo === 'Devolução')
}

// ── Extras de robustez ─────────────────────────────────────────────────────
{
  const repetido = await ler(
    await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_LUNA, status: 'disponivel' } }))
  )
  checar(0, 'Repetir o mesmo status é recusado com 409 (sem histórico duplicado)',
    repetido.statusHttp === 409 &&
      db.ccz_animais_status_historico.filter((h) => h.animal_id === ID_LUNA).length === 4,
    `http=${repetido.statusHttp}`)

  const invalido = await ler(
    await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: ID_LUNA, status: 'perdido' } }))
  )
  checar(0, 'Status fora dos dois valores aceitos é recusado com 400', invalido.statusHttp === 400, `http=${invalido.statusHttp}`)

  const inexistente = await ler(
    await rotaAnimais.PATCH(requisicao({ metodo: 'PATCH', token: 'token-ccz', corpo: { id: 'nao-existe', status: 'adotado' } }))
  )
  checar(0, 'Animal inexistente devolve 404', inexistente.statusHttp === 404, `http=${inexistente.statusHttp}`)
}

relatorio('Integração simulada — status de adoção do CCZ')
