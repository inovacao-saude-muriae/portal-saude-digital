import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { exigirAdministrador } from '@/lib/authAdmin'
import { createClient } from '@supabase/supabase-js'

/**
 * ANIMAIS DO CCZ
 * ==============
 * GET    → lista/consulta animais.
 *          • Público (padrão): devolve APENAS animais disponíveis.
 *          • Administrativo: exige `Authorization: Bearer <token>` de usuário
 *            com cargo autorizado e devolve todos os status (?status= filtra).
 * POST   → cria/atualiza o cadastro. Exige administrador.
 * PATCH  → altera o status de adoção. Exige administrador.
 *          Status + histórico são gravados na MESMA transação pela função
 *          public.ccz_alterar_status_adocao (trava de linha: duplo clique e
 *          requisições simultâneas não geram histórico duplicado).
 * DELETE → remove o cadastro. Exige administrador.
 *
 * O usuário responsável vem SEMPRE da sessão autenticada (o banco usa
 * auth.uid() dentro da função); nenhum id de usuário do corpo é aceito.
 */

const STATUS_DISPONIVEL = 'disponivel'
const STATUS_ADOTADO = 'adotado'

// Campos que o portal publica. A consulta pública pede só estes, para não
// expor colunas internas de controle administrativo.
const CAMPOS_PUBLICOS = 'id, id_animal, nome, especie, sexo, filhote, descricao, foto, created_at'

function respostaErro(status, mensagem, extra = {}) {
  return NextResponse.json({ status: 'error', message: mensagem, ...extra }, { status })
}

/**
 * Extrai o token do cabeçalho, se houver.
 * A ausência de token não é erro: o GET continua sendo público.
 */
function lerToken(request) {
  const cabecalho = request.headers.get('authorization') || ''
  return cabecalho.toLowerCase().startsWith('bearer ')
    ? cabecalho.slice(7).trim()
    : ''
}

// A rota lê a sessão e o banco a cada chamada: nunca pode ser cacheada
// (um animal marcado como adotado precisa sair do portal na hora).
export const dynamic = 'force-dynamic'
export const revalidate = 0

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    const statusSolicitado = (searchParams.get('status') || '').toLowerCase()

    // O modo administrativo exige token: ?admin=1 sem token continua público.
    const querAdministrativo = !!lerToken(request)

    let cliente = supabase
    let filtroStatus = STATUS_DISPONIVEL
    let campos = CAMPOS_PUBLICOS
    // A chave pública só tem SELECT nas colunas da lista CAMPOS_PUBLICOS.
    // Filtrar por status_adocao (coluna interna) com essa chave dá
    // "permission denied": o filtro é aplicado no servidor.
    let filtrarNoServidor = false

    if (querAdministrativo) {
      const { usuario, erro } = await exigirAdministrador(request)
      if (erro) return erro
      // Usuário autorizado enxerga todos; pode restringir por ?status=
      cliente = getSupabaseAdmin()
      campos = '*'
      filtroStatus =
        statusSolicitado === STATUS_ADOTADO || statusSolicitado === STATUS_DISPONIVEL
          ? statusSolicitado
          : null
      console.info(`GET animais (admin) por ${usuario.nome}`)
    } else {
      // Visita: o portal mostra apenas os disponíveis. A RLS e o GRANT não
      // deixam a chave pública ler status_adocao, então buscamos os registros
      // com a chave pública e descartamos os adotados no servidor.
      filtrarNoServidor = true
    }

    if (!id) {
      let consulta = cliente
        .from('ccz_animais')
        .select(campos)
        .order('created_at', { ascending: false })

      if (filtroStatus && !filtrarNoServidor) consulta = consulta.eq('status_adocao', filtroStatus)

      const { data: animais, error } = await consulta

      if (error) {
        console.error('Erro ao buscar animais:', error)
        return respostaErro(500, 'Erro ao buscar animais', { error: error.message })
      }

      const lista = (animais || [])
        // Na visita, o status não vem do banco (sem permissão de coluna):
        // o filtro por status é aplicado aqui, no servidor.
        .filter((a) => !filtrarNoServidor || !filtroStatus || (a.status_adocao || STATUS_DISPONIVEL) === filtroStatus)
        .map((a) => ({
          ...a,
          // Registros anteriores à migração não têm a coluna: são disponíveis.
          status_adocao: a.status_adocao || STATUS_DISPONIVEL
        }))

      return NextResponse.json({ status: 'success', animais: lista })
    }

    let consultaId = cliente
      .from('ccz_animais')
      .select(campos)
      .eq('id', id)

    if (filtroStatus && !filtrarNoServidor) consultaId = consultaId.eq('status_adocao', filtroStatus)

    const { data: animal, error } = await consultaId.maybeSingle()

    if (error) {
      console.error('Erro ao buscar animal:', error)
      return respostaErro(404, 'Animal não encontrado', { error: error.message })
    }

    if (animal && !animal.status_adocao) animal.status_adocao = STATUS_DISPONIVEL

    // Visita: animal adotado não aparece no portal público (404, como antes).
    if (animal && filtrarNoServidor && filtroStatus && animal.status_adocao !== filtroStatus) {
      return respostaErro(404, 'Animal não encontrado ou indisponível para adoção.')
    }

    if (!animal) {
      // Adotado não é "erro de servidor": é registro fora do portal público.
      return respostaErro(404, 'Animal não encontrado ou indisponível para adoção.')
    }

    return NextResponse.json({ status: 'success', animal })
  } catch (error) {
    console.error('Erro no GET animais:', error)
    return respostaErro(500, 'Erro interno do servidor', { error: error.message })
  }
}

// ---------------------------------------------------------------------------
// POST — criar ou atualizar o cadastro (administrativo)
// ---------------------------------------------------------------------------
export async function POST(request) {
  const { erro } = await exigirAdministrador(request)
  if (erro) return erro

  try {
    const body = await request.json()
    const { action, id, ...animalData } = body

    // Atenção: status_adocao, data_adocao e adotado_por NÃO entram aqui.
    // A edição do cadastro nunca mexe no status de adoção.
    const payload = {
      nome: animalData.nome,
      especie: animalData.especie || 'Cachorro',
      sexo: animalData.sexo || 'macho',
      filhote: !!animalData.filhote,
      descricao: animalData.descricao || '',
      foto: animalData.foto || ''
    }

    const admin = getSupabaseAdmin()

    if (action === 'UPDATE' && id) {
      const { data: animal, error } = await admin
        .from('ccz_animais')
        .update(payload)
        .eq('id', id)
        .select()
        .single()

      if (error) {
        console.error('Erro ao atualizar animal:', error)
        return respostaErro(500, 'Erro ao atualizar animal', { error: error.message })
      }

      return NextResponse.json({
        status: 'success',
        message: 'Animal atualizado com sucesso',
        animal
      })
    }

    // ID único (ms + sufixo aleatório) evita colisão de chave quando
    // dois animais são criados no mesmo segundo.
    payload.id = `${Date.now()}${Math.floor(Math.random() * 1000)}`
    payload.status_adocao = STATUS_DISPONIVEL

    const { data: animal, error } = await admin
      .from('ccz_animais')
      .insert([payload])
      .select()
      .single()

    if (error) {
      console.error('Erro ao criar animal:', error)
      return respostaErro(500, 'Erro ao criar animal', { error: error.message })
    }

    return NextResponse.json({
      status: 'success',
      message: 'Animal cadastrado com sucesso',
      animal
    })
  } catch (error) {
    console.error('Erro no POST animais:', error)
    return respostaErro(500, 'Erro interno do servidor', { error: error.message })
  }
}

// ---------------------------------------------------------------------------
// PATCH — alterar status de adoção (administrativo, atômico)
// ---------------------------------------------------------------------------
export async function PATCH(request) {
  // A sessão é validada UMA vez aqui. O token do funcionário segue junto na
  // chamada da função do banco: é ele que faz auth.uid() identificar quem
  // marcou a adoção (adotado_por e o histórico). Sem repassar o token, a
  // função receberia a sessão do service_role e responderia NAO_AUTENTICADO.
  const { usuario, erro } = await exigirAdministrador(request)
  if (erro) return erro

  const tokenFuncionario = lerToken(request)

  try {
    const body = await request.json()
    const id = body.id ? String(body.id) : ''
    const novoStatus = String(body.status || '').toLowerCase().trim()
    const motivo = body.motivo ? String(body.motivo).slice(0, 500) : null

    if (!id) return respostaErro(400, 'ID do animal é obrigatório.')
    if (novoStatus !== STATUS_ADOTADO && novoStatus !== STATUS_DISPONIVEL) {
      return respostaErro(400, "Status inválido. Use 'adotado' ou 'disponivel'.")
    }

    // Uma única chamada: a função do banco trava a linha do animal, valida a
    // transição, atualiza o status e grava o histórico na mesma transação.
    // Se qualquer passo falhar, NADA é consolidado.
    //
    // A função usa auth.uid(): quem chama precisa ser o PRÓPRIO funcionário.
    // O cliente é criado com a chave pública e a sessão do funcionário (o
    // cliente de serviço ignora o Authorization e a função responderia
    // "Sessão não identificada"). A autorização do cargo já foi conferida
    // acima, por exigirAdministrador.
    const clienteFuncionario = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { headers: { Authorization: `Bearer ${tokenFuncionario}` } }
      }
    )

    const { data: resultado, error: erroRpc } = await clienteFuncionario.rpc(
      'ccz_alterar_status_adocao',
      { p_animal_id: id, p_novo_status: novoStatus, p_motivo: motivo }
    )

    if (erroRpc) {
      console.error('Erro na função ccz_alterar_status_adocao:', erroRpc)
      return respostaErro(500, 'Erro ao alterar o status de adoção', {
        error: erroRpc.message
      })
    }

    const r = resultado || {}

    if (!r.ok) {
      switch (r.codigo) {
        case 'NAO_ENCONTRADO':
          return respostaErro(404, 'Animal não encontrado.')
        case 'MESMO_STATUS':
          return respostaErro(409, 'O animal já está com este status.', {
            statusAtual: r.status_atual
          })
        case 'STATUS_INVALIDO':
          return respostaErro(400, "Status inválido. Use 'adotado' ou 'disponivel'.")
        case 'NAO_AUTENTICADO':
          // A sessão foi validada antes da chamada: chegar aqui significa que
          // a identidade não foi repassada à função do banco. É erro do
          // servidor, não sessão do usuário — não pode virar 401 na tela.
          console.error('ccz_alterar_status_adocao não recebeu a identidade do funcionário.')
          return respostaErro(500, 'Não foi possível registrar a operação. Tente novamente.')
        case 'SEM_PERMISSAO':
          return respostaErro(403, 'Seu usuário não tem permissão para esta operação.')
        default:
          return respostaErro(400, r.mensagem || 'Não foi possível alterar o status.')
      }
    }

    // Estado final para a tela (o histórico já está gravado).
    const admin = getSupabaseAdmin()
    const { data: animal } = await admin
      .from('ccz_animais')
      .select('*')
      .eq('id', id)
      .maybeSingle()

    return NextResponse.json({
      status: 'success',
      message: r.mensagem,
      animal,
      statusAnterior: r.status_anterior,
      statusNovo: r.status_novo,
      historicoId: r.historico_id,
      historicoRegistrado: true
    })
  } catch (error) {
    console.error('Erro no PATCH animais:', error)
    return respostaErro(500, 'Erro interno do servidor', { error: error.message })
  }
}

// ---------------------------------------------------------------------------
// DELETE — remover animal (administrativo)
// ---------------------------------------------------------------------------
export async function DELETE(request) {
  const { erro } = await exigirAdministrador(request)
  if (erro) return erro

  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) return respostaErro(400, 'ID do animal é obrigatório.')

    const admin = getSupabaseAdmin()

    const { error } = await admin
      .from('ccz_animais')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Erro ao deletar animal:', error)
      return respostaErro(500, 'Erro ao deletar animal', { error: error.message })
    }

    return NextResponse.json({
      status: 'success',
      message: 'Animal removido com sucesso'
    })
  } catch (error) {
    console.error('Erro no DELETE animais:', error)
    return respostaErro(500, 'Erro interno do servidor', { error: error.message })
  }
}
