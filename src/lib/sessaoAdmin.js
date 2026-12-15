'use client'

import { supabase } from '@/lib/supabase'

/**
 * Token do usuário administrativo logado.
 * O painel grava o access_token em `auth_token` no login (admin/login).
 * Lido só no navegador — no servidor a identidade vem do próprio token.
 */
export function obterTokenAdmin() {
  if (typeof window === 'undefined') return ''
  return localStorage.getItem('auth_token') || ''
}

/** Cabeçalhos para chamadas administrativas à API. */
export function cabecalhosAdmin(extras = {}) {
  const token = obterTokenAdmin()
  return {
    ...extras,
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  }
}

/**
 * Sessão administrativa pronta para as consultas diretas ao Supabase:
 * - Renova o token quando estiver perto de expirar (evita 401 na marra).
 * - Se não houver sessão renovável, devolve a sessão salva no login,
 *   mantendo o comportamento atual do painel.
 */
export async function obterSessaoAdmin() {
  const { data } = await supabase.auth.getSession()
  if (data?.session) {
    const expiraEm = (data.session.expires_at || 0) * 1000
    if (Date.now() > expiraEm - 60_000) {
      const { data: renovada } = await supabase.auth.refreshSession()
      if (renovada?.session) return renovada.session
    }
    return data.session
  }

  const token = obterTokenAdmin()
  return token ? { access_token: token } : null
}

/**
 * Cabeçalhos para consultas diretas ao Supabase: o token do administrador
 * viaja em `Authorization`, então as políticas de RLS enxergam o usuário.
 */
export async function cabecalhosSupabaseAdmin() {
  const sessao = await obterSessaoAdmin()
  return sessao?.access_token
    ? { Authorization: `Bearer ${sessao.access_token}` }
    : {}
}

/** Verdadeiro quando a API respondeu 401/403 (sessão ou cargo inválidos). */
export function ehErroDePermissao(statusHttp) {
  return statusHttp === 401 || statusHttp === 403
}

export const ROTULO_STATUS = {
  disponivel: 'Disponível para adoção',
  adotado: 'Adotado'
}

/** Normaliza o status vindo do banco (registros antigos chegam sem a coluna). */
export function statusDoAnimal(animal) {
  return animal?.status_adocao === 'adotado' ? 'adotado' : 'disponivel'
}

/** Data/hora de adoção em pt-BR (o banco guarda timestamptz em UTC). */
export function formatarDataAdocao(valor) {
  if (!valor) return ''
  const data = new Date(valor)
  if (Number.isNaN(data.getTime())) return ''
  return data.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}
