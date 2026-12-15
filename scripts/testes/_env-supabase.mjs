// ═══════════════════════════════════════════════════════════════════════════
// CARREGAMENTO DAS CREDENCIAIS DO SUPABASE DE HOMOLOGAÇÃO
// ---------------------------------------------------------------------------
// Ordem de procura:
//   1. variáveis já definidas no ambiente do processo;
//   2. arquivo externo ao repositório (padrão: C:/Users/<usuário>/.portal-saude-teste.env).
// Nenhum valor é impresso: os testes só recebem os objetos já configurados.
//
// Se o arquivo não existir, cai no modo "chave de servidor" (service_role), que
// prova a RLS, mas NÃO prova a autorização de um funcionário autenticado — e os
// testes dizem isso na saída, em vez de dar a autorização como comprovada.
// ═══════════════════════════════════════════════════════════════════════════

import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Node 20 não tem WebSocket nativo e o cliente Realtime do Supabase aborta ao
// ser criado sem ele. Os testes usam só PostgREST e Auth.
if (typeof globalThis.WebSocket === 'undefined') {
  const require = createRequire(import.meta.url)
  const ws = require('next/dist/compiled/ws')
  globalThis.WebSocket = ws.WebSocket || ws.default || ws
}

const ARQUIVO_PADRAO = join(homedir(), '.portal-saude-teste.env')

function lerArquivo(caminho) {
  const valores = {}
  if (!caminho || !existsSync(caminho)) return valores

  const conteudo = readFileSync(caminho, 'utf8')
  for (const linha of conteudo.split(/\r?\n/)) {
    const limpa = linha.trim()
    if (!limpa || limpa.startsWith('#')) continue
    const semExport = limpa.startsWith('export ') ? limpa.slice(7).trim() : limpa
    const igual = semExport.indexOf('=')
    if (igual < 1) continue
    const nome = semExport.slice(0, igual).trim()
    let valor = semExport.slice(igual + 1).trim()
    if (
      (valor.startsWith('"') && valor.endsWith('"')) ||
      (valor.startsWith("'") && valor.endsWith("'"))
    ) {
      valor = valor.slice(1, -1)
    }
    valores[nome] = valor
  }
  return valores
}

/**
 * Devolve as credenciais do projeto de teste, sem imprimir nenhuma delas.
 * @returns {{url: string, anon: string, service: string, temSenha: boolean,
 *            temServico: boolean, origem: 'ambiente'|'arquivo'|'misto'|'ausente',
 *            arquivo: string|null}}
 */
export function carregarCredenciaisTeste() {
  const arquivo = process.env.PORTAL_SAUDE_ENV || ARQUIVO_PADRAO
  const doArquivo = lerArquivo(arquivo)

  const pegar = (nome) => process.env[nome] || doArquivo[nome] || ''

  const url = pegar('SUPABASE_TESTE_URL')
  const anon = pegar('SUPABASE_TESTE_ANON_KEY')
  const service = pegar('SUPABASE_TESTE_SERVICE_KEY')
  const senha = pegar('SUPABASE_TESTE_SENHA')

  const doAmbiente = ['SUPABASE_TESTE_URL', 'SUPABASE_TESTE_ANON_KEY', 'SUPABASE_TESTE_SERVICE_KEY']
    .filter((n) => !!process.env[n]).length
  const origem = doAmbiente === 3 ? 'ambiente' : doAmbiente === 0 && (url || anon || service) ? 'arquivo' : (url || anon || service) ? 'misto' : 'ausente'

  return {
    url,
    anon,
    service,
    senha,
    temSenha: !!senha,
    temServico: !!service,
    origem,
    arquivo: existsSync(arquivo) ? arquivo : null
  }
}
