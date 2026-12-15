import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { exigirAdministrador } from '@/lib/authAdmin'

// Dados pessoais e sensíveis: a rota nunca é cacheada.
export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * SOLICITAÇÕES DE ADOÇÃO
 * ======================
 * Contêm dados pessoais (nome, CPF, telefone, endereço) → LGPD.
 *
 * GET    → lista (painel). Exige administrador autenticado.
 * POST   → formulário público. A verificação de disponibilidade e a gravação
 *          acontecem na MESMA transação, pela função
 *          public.ccz_abrir_solicitacao_adocao: a chave pública não consegue
 *          inserir direto na tabela e não existe corrida entre a confirmação
 *          da adoção e a chegada de uma solicitação.
 * DELETE → remove (painel). Exige administrador autenticado.
 */

const STATUS_ADOTADO = 'adotado'

function respostaErro(status, mensagem, extra = {}) {
  return NextResponse.json({ status: 'error', message: mensagem, ...extra }, { status })
}

// GET - Lista as solicitações de adoção (usado pelo painel administrativo).
export async function GET(request) {
  const { erro } = await exigirAdministrador(request)
  if (erro) return erro

  try {
    const admin = getSupabaseAdmin()
    const { data: solicitacoes, error } = await admin
      .from('adocao_solicitacoes')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Erro ao buscar solicitações de adoção:', error)
      return respostaErro(500, 'Erro ao buscar solicitações', { error: error.message })
    }

    return NextResponse.json({ status: 'success', solicitacoes: solicitacoes || [] })
  } catch (error) {
    console.error('Erro no GET solicitações de adoção:', error)
    return respostaErro(500, 'Erro interno do servidor', { error: error.message })
  }
}

// POST - Registra uma nova solicitação (formulário público).
export async function POST(request) {
  try {
    const body = await request.json()

    const nome = String(body.nome || '').trim()
    const cpf = String(body.cpf || '').trim()
    const animalId = body.animalId ? String(body.animalId) : null

    if (!nome) return respostaErro(400, 'O nome é obrigatório')
    if (!cpf) return respostaErro(400, 'O CPF é obrigatório')
    if (!animalId) return respostaErro(400, 'Selecione o animal de interesse')

    // O endereço completo do formulário é concatenado na mensagem, porque a
    // tabela só guarda o texto livre (as colunas de endereço nunca existiram).
    const endereco = [
      [body.rua, body.numero].filter(Boolean).join(', '),
      body.bairro,
      [body.cidade, body.cep].filter(Boolean).join(' - ')
    ]
      .filter((parte) => parte && parte.trim())
      .join(' | ')

    const admin = getSupabaseAdmin()

    // Verificação de disponibilidade + gravação na mesma transação,
    // com trava de linha no animal.
    const { data: resultado, error: erroRpc } = await admin.rpc('ccz_abrir_solicitacao_adocao', {
      p_animal_id: animalId,
      p_animal_nome: body.animalNome || null,
      p_nome: nome,
      p_cpf: cpf,
      p_email: body.email || null,
      p_telefone: body.telefone || null,
      p_mensagem: endereco || null
    })

    if (erroRpc) {
      console.error('Erro na função ccz_abrir_solicitacao_adocao:', erroRpc)
      return respostaErro(500, 'Erro ao registrar solicitação', { error: erroRpc.message })
    }

    const r = resultado || {}

    if (!r.ok) {
      switch (r.codigo) {
        case 'NAO_ENCONTRADO':
          return respostaErro(404, 'Animal não encontrado.')
        case 'INDISPONIVEL':
          return respostaErro(409, 'Este animal já foi adotado e não recebe novas solicitações.')
        case 'DADOS_INVALIDOS':
          return respostaErro(400, r.mensagem || 'Dados incompletos.')
        default:
          return respostaErro(400, r.mensagem || 'Não foi possível registrar a solicitação.')
      }
    }

    return NextResponse.json({
      status: 'success',
      message: r.mensagem || 'Solicitação registrada com sucesso',
      solicitacaoId: r.solicitacao_id
    })
  } catch (error) {
    console.error('Erro no POST solicitação de adoção:', error)
    return respostaErro(500, 'Erro interno do servidor', { error: error.message })
  }
}

// DELETE - Remove uma solicitação (usado pelo painel administrativo).
export async function DELETE(request) {
  const { erro } = await exigirAdministrador(request)
  if (erro) return erro

  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) return respostaErro(400, 'ID da solicitação é obrigatório')

    const admin = getSupabaseAdmin()
    const { error } = await admin
      .from('adocao_solicitacoes')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Erro ao deletar solicitação:', error)
      return respostaErro(500, 'Erro ao deletar solicitação', { error: error.message })
    }

    return NextResponse.json({
      status: 'success',
      message: 'Solicitação removida com sucesso'
    })
  } catch (error) {
    console.error('Erro no DELETE solicitação de adoção:', error)
    return respostaErro(500, 'Erro interno do servidor', { error: error.message })
  }
}
