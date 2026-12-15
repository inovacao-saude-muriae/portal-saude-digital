import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'

/**
 * AUTENTICAÇÃO E AUTORIZAÇÃO DE ADMINISTRADOR NO SERVIDOR
 * ========================================================
 * O painel guarda o access_token do Supabase Auth no localStorage; este módulo
 * é o único ponto que transforma esse token em identidade confiável, porque a
 * verificação acontece no servidor:
 *
 *   1. Lê o cabeçalho `Authorization: Bearer <access_token>`.
 *   2. Pergunta ao Supabase Auth quem é o dono do token (auth.getUser).
 *   3. Lê o perfil do usuário (tabela `profiles`) para descobrir o cargo.
 *   4. Só aceita cargos com permissão administrativa.
 *
 * Qualquer falha resulta em 401 (sem token/inválido) ou 403 (cargo sem
 * permissão). Nunca confie em cargo vindo do corpo da requisição.
 *
 * A lista de cargos abaixo espelha a função public.ccz_cargo_autorizado()
 * do banco (supabase/supabase-adocao-status.sql): as duas precisam mudar
 * juntas.
 */

// Cargos que existem no sistema e podem operar o módulo do CCZ.
export const CARGOS_CCZ = ['admin', 'master', 'gestor', 'ccz']

// Cargos que o sistema conhece. Não autorizam o CCZ, mas existem nos usuários.
export const CARGOS_CONHECIDOS = [...CARGOS_CCZ, 'comunicacao', 'imprensa', 'home', 'carrossel', 'noticias', 'eventos']

function respostaErro(status, mensagem) {
  return NextResponse.json({ status: 'error', message: mensagem }, { status })
}

/**
 * Valida o token e devolve o usuário administrativo.
 *
 * @param {Request} request
 * @param {string[]} cargosPermitidos
 * @returns {Promise<{usuario: {id: string, nome: string, usuario: string, email: string, cargo: string}} | {erro: NextResponse}>}
 */
export async function exigirAdministrador(request, cargosPermitidos = CARGOS_CCZ) {
  const cabecalho = request.headers.get('authorization') || ''
  const token = cabecalho.toLowerCase().startsWith('bearer ')
    ? cabecalho.slice(7).trim()
    : ''

  if (!token) {
    return { erro: respostaErro(401, 'Autenticação necessária.') }
  }

  let admin
  try {
    admin = getSupabaseAdmin()
  } catch (erro) {
    console.error('Configuração ausente para validar sessão:', erro.message)
    return { erro: respostaErro(500, 'Configuração do servidor incompleta.') }
  }

  // 1. Quem é o dono do token? (valida assinatura, expiração e projeto)
  const { data: authData, error: authError } = await admin.auth.getUser(token)

  if (authError || !authData?.user) {
    return { erro: respostaErro(401, 'Sessão inválida ou expirada.') }
  }

  const authUser = authData.user

  // 2. Qual o cargo do perfil? O cargo só vale se vier do banco.
  const { data: perfil, error: perfilError } = await admin
    .from('profiles')
    .select('id, nome, usuario, email, cargo')
    .eq('id', authUser.id)
    .maybeSingle()

  if (perfilError) {
    console.error('Erro ao ler perfil do usuário:', perfilError)
    return { erro: respostaErro(500, 'Não foi possível validar o perfil do usuário.') }
  }

  const cargo = String(perfil?.cargo || '').toLowerCase().trim()

  if (!perfil || !cargosPermitidos.includes(cargo)) {
    return { erro: respostaErro(403, 'Seu usuário não tem permissão para esta operação.') }
  }

  return {
    usuario: {
      id: authUser.id,
      nome: perfil.nome || authUser.email || 'Usuário',
      usuario: perfil.usuario || '',
      email: perfil.email || authUser.email || '',
      cargo
    }
  }
}
