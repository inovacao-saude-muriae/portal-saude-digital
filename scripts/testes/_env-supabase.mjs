/**
 * Carrega as credenciais do projeto Supabase de TESTE sem imprimir valores.
 *
 * Ordem de busca:
 *   1. Variáveis de ambiente já definidas (SUPABASE_TESTE_URL etc.)
 *   2. Arquivo indicado em PORTAL_SAUDE_ENV
 *   3. C:/Users/<usuario>/.portal-saude-teste.env
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function lerArquivo(caminho) {
  if (!caminho || !fs.existsSync(caminho)) return {}
  const dados = {}
  for (const linha of fs.readFileSync(caminho, 'utf8').split(/\r?\n/)) {
    const t = linha.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i < 0) continue
    const chave = t.slice(0, i).trim()
    let valor = t.slice(i + 1).trim()
    if ((valor.startsWith('"') && valor.endsWith('"')) ||
        (valor.startsWith("'") && valor.endsWith("'"))) {
      valor = valor.slice(1, -1)
    }
    dados[chave] = valor
  }
  return dados
}

const candidatos = [
  process.env.PORTAL_SAUDE_ENV,
  path.join(os.homedir(), '.portal-saude-teste.env')
].filter(Boolean)

let arquivo = {}
for (const c of candidatos) {
  arquivo = lerArquivo(c)
  if (arquivo.SUPABASE_TESTE_URL) break
}

export const SUPABASE_TESTE = {
  url: process.env.SUPABASE_TESTE_URL || arquivo.SUPABASE_TESTE_URL || '',
  anon: process.env.SUPABASE_TESTE_ANON_KEY || arquivo.SUPABASE_TESTE_ANON_KEY || '',
  service: process.env.SUPABASE_TESTE_SERVICE_KEY || arquivo.SUPABASE_TESTE_SERVICE_KEY || ''
}

export function exigirCredenciais() {
  const faltando = []
  if (!SUPABASE_TESTE.url) faltando.push('SUPABASE_TESTE_URL')
  if (!SUPABASE_TESTE.anon) faltando.push('SUPABASE_TESTE_ANON_KEY')
  if (!SUPABASE_TESTE.service) faltando.push('SUPABASE_TESTE_SERVICE_KEY')
  if (faltando.length) {
    throw new Error(
      'Credenciais ausentes: ' + faltando.join(', ') +
      '. Defina em C:/Users/<usuario>/.portal-saude-teste.env ou em PORTAL_SAUDE_ENV.'
    )
  }
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_TESTE.url)) {
    throw new Error('SUPABASE_TESTE_URL não parece um projeto Supabase válido.')
  }
  return SUPABASE_TESTE
}

export async function importarSupabase() {
  if (!globalThis.WebSocket) {
    const ws = await import('next/dist/compiled/ws/index.js')
    globalThis.WebSocket = ws.default || ws.WebSocket
  }
  const { createClient } = await import('@supabase/supabase-js')
  return createClient
}
