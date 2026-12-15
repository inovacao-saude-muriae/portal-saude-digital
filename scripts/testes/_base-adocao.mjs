// ═══════════════════════════════════════════════════════════════════════════
// Portal Saúde Digital — testes de INTEGRAÇÃO (simulados) do status de adoção
// ─────────────────────────────────────────────────────────────────────────
// Executa as ROTAS REAIS do projeto (/api/animais e /api/adocao-solicitacoes)
// contra um banco em memória que imita a API do Supabase.
//
// Uso:  npm run test:adocao
//
// O que é simulado aqui (e por isso NÃO prova o banco):
//   • auth.getUser(token)          → usuários fictícios, um por cargo
//   • from(tabela).select/...      → ccz_animais, historico, solicitacoes
//   • rpc('ccz_alterar_status_adocao') e rpc('ccz_abrir_solicitacao_adocao')
//     → versões em JavaScript que copiam o comportamento das funções SQL
//       (trava por animal, transação, histórico)
//   • RLS: aplicada por uma camada que simula as políticas (testes de RLS)
//
// O que NÃO é simulado: as rotas, o módulo de autenticação e as regras de
// negócio da API. Qualquer mudança de regra quebra este teste.
//
// Os testes com um Supabase REAL (SQL, RLS de verdade, concorrência de
// verdade) estão em supabase/testes/ e só rodam com SUPABASE_TESTE_* definidos.
// ═══════════════════════════════════════════════════════════════════════════

import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'

process.env.TESTE_NEXT_SERVER = new URL('../../node_modules/next/server.js', import.meta.url).href
process.env.TESTE_SRC = fileURLToPath(new URL('../../src', import.meta.url)).replace(/\\/g, '/')

// ── resultados ──────────────────────────────────────────────────────────────
let ok = 0
const falhas = []
const resultados = []

function checar(...args) {
  const booleano = args.filter((a) => typeof a === 'boolean')
  const textos = args.filter((a) => typeof a === 'string')
  const condicao = booleano[0] === true
  const numero = typeof args[0] === 'number' ? args[0] : ''
  const descricao = booleano.length === 1 ? textos[0] : textos[0]
  const detalhe = booleano.length === 1 ? '' : (textos[1] || '')
  const prefixo = numero ? `[${numero}] ` : ''
  const linha = `  ${condicao ? 'OK  ' : 'FALHA'} ${prefixo}${descricao}${!condicao && detalhe ? ` — ${detalhe}` : ''}`
  resultados.push(linha)
  if (condicao) ok += 1
  else falhas.push(linha)
}

// ── banco em memória ────────────────────────────────────────────────────────
const db = {
  ccz_animais: [],
  ccz_animais_status_historico: [],
  adocao_solicitacoes: [],
  profiles: []
}

const USUARIOS = {
  'token-ccz': { id: 'u-ccz', email: 'ccz@muriae.gov.br', cargo: 'ccz', nome: 'Maria CCZ' },
  'token-admin': { id: 'u-admin', email: 'admin@muriae.gov.br', cargo: 'admin', nome: 'João Admin' },
  'token-master': { id: 'u-master', email: 'master@muriae.gov.br', cargo: 'master', nome: 'Rita Master' },
  'token-gestor': { id: 'u-gestor', email: 'gestor@muriae.gov.br', cargo: 'gestor', nome: 'Paulo Gestor' },
  'token-comunicacao': { id: 'u-com', email: 'comunicacao@muriae.gov.br', cargo: 'comunicacao', nome: 'Ana Comunicação' },
  'token-zoonoses': { id: 'u-zoo', email: 'zoonoses@muriae.gov.br', cargo: 'zoonoses', nome: 'Zé Zoonoses' },
  'token-veterinario': { id: 'u-vet', email: 'vet@muriae.gov.br', cargo: 'veterinario', nome: 'Vera Vet' },
  'token-sem-perfil': { id: 'u-sem', email: 'sem@muriae.gov.br', cargo: null, nome: 'Sem Perfil' }
}

// Lista de cargos autorizados, lida do módulo real (sem carregar o supabase-js).
const raiz = new URL('../../', import.meta.url)
const fonteAuth = await readFile(new URL('src/lib/authAdmin.js', raiz), 'utf8')
const CARGOS_CCZ = (fonteAuth.match(/CARGOS_CCZ = \[([^\]]+)\]/)?.[1] || '')
  .split(',')
  .map((c) => c.trim().replace(/['"]/g, ''))
  .filter(Boolean)

let proximoIdHistorico = 1
let proximoIdSolicitacao = 1

// Controles de simulação -----------------------------------------------------
const sim = {
  falharHistorico: false, // força erro ao gravar o histórico (transação)
  travas: new Set(), // animais travados (simula SELECT ... FOR UPDATE)
  esperaTravaMs: 0 // atraso artificial para forçar concorrência real
}

class Consulta {
  constructor(tabela, contexto = 'service') {
    this.tabela = tabela
    this.contexto = contexto
    this.modo = 'select'
    this.filtros = []
    this.ordem = null
    this.registro = null
    this.registros = null
    this.colunas = '*'
  }

  select(colunas = '*') {
    this.colunas = colunas
    return this
  }

  // Aplica a lista de colunas pedida (como o PostgREST devolve só o que foi
  // selecionado). '*' devolve tudo.
  _projetar(linhas) {
    if (!this.colunas || this.colunas === '*') return linhas
    const campos = String(this.colunas).split(',').map((c) => c.trim()).filter(Boolean)
    return linhas.map((linha) => {
      const novo = {}
      campos.forEach((campo) => {
        if (campo in linha) novo[campo] = linha[campo]
      })
      return novo
    })
  }

  order(coluna, { ascending = true } = {}) {
    this.ordem = { coluna, ascending }
    return this
  }

  eq(coluna, valor) {
    this.filtros.push([coluna, valor])
    return this
  }

  update(alteracoes) {
    this.modo = 'update'
    this.registro = alteracoes
    return this
  }

  insert(registros) {
    this.modo = 'insert'
    this.registros = registros
    return this
  }

  delete() {
    this.modo = 'delete'
    return this
  }

  // RLS simulada: aplicada somente quando quem consulta é a chave pública.
  _visiveis(linhas) {
    if (this.contexto !== 'anon') return linhas
    if (this.tabela === 'ccz_animais') {
      return linhas.filter((l) => (l.status_adocao || 'disponivel') === 'disponivel')
    }
    if (this.tabela === 'ccz_animais_status_historico') return []
    if (this.tabela === 'adocao_solicitacoes') return []
    return linhas
  }

  _linhas() {
    if (!db[this.tabela]) db[this.tabela] = []
    const filtradas = db[this.tabela].filter((linha) =>
      this.filtros.every(([coluna, valor]) => String(linha[coluna]) === String(valor))
    )
    let linhas = this._visiveis(filtradas)
    if (this.ordem) {
      const { coluna, ascending } = this.ordem
      linhas = [...linhas].sort((a, b) => {
        const va = a[coluna] ?? ''
        const vb = b[coluna] ?? ''
        return ascending
          ? String(va).localeCompare(String(vb))
          : String(vb).localeCompare(String(va))
      })
    }
    return linhas
  }

  _executar() {
    // Escrita pela chave pública: recusada, como no banco depois da migração.
    if (this.contexto === 'anon' && this.modo !== 'select') {
      return { data: null, error: { message: 'permission denied for table ' + this.tabela } }
    }

    if (this.modo === 'select') {
      return { data: this._projetar(this._linhas().map((l) => ({ ...l }))), error: null }
    }

    if (this.modo === 'update') {
      const alvo = this._linhas()
      alvo.forEach((linha) => Object.assign(linha, this.registro))
      return { data: alvo.length === 1 ? { ...alvo[0] } : alvo.map((l) => ({ ...l })), error: null }
    }

    if (this.modo === 'delete') {
      const alvo = this._linhas()
      db[this.tabela] = db[this.tabela].filter((l) => !alvo.includes(l))
      return { data: null, error: null }
    }

    if (this.modo === 'insert') {
      const criados = this.registros.map((registro) => {
        const novo = { ...registro }
        if (this.tabela === 'ccz_animais_status_historico') novo.id = proximoIdHistorico++
        if (this.tabela === 'adocao_solicitacoes') novo.id = proximoIdSolicitacao++
        novo.created_at = novo.created_at || new Date().toISOString()
        db[this.tabela].push(novo)
        return { ...novo }
      })
      return { data: criados.length === 1 ? criados[0] : criados, error: null }
    }

    return { data: null, error: null }
  }

  maybeSingle() {
    const { data, error } = this._executar()
    if (error) return { data: null, error }
    const linhas = Array.isArray(data) ? data : [data]
    return { data: linhas[0] ?? null, error: null }
  }

  single() {
    return this.maybeSingle()
  }

  then(resolver, rejeitar) {
    try {
      resolver(this._executar())
    } catch (erro) {
      rejeitar(erro)
    }
  }
}

// ── funções SQL simuladas (mesmo contrato das funções do banco) ─────────────
async function rpcSimulado(nome, params, contexto) {
  if (contexto === 'anon' && nome === 'ccz_alterar_status_adocao') {
    return { data: null, error: { message: 'permission denied for function' } }
  }

  if (nome === 'ccz_alterar_status_adocao') {
    const { p_animal_id, p_novo_status, p_motivo } = params
    const usuario = contextoAtual.usuario
    if (!usuario) {
      return { data: { ok: false, codigo: 'NAO_AUTENTICADO', mensagem: 'Sessão não identificada.' }, error: null }
    }
    if (!CARGOS_CCZ.includes(usuario.cargo)) {
      return { data: { ok: false, codigo: 'SEM_PERMISSAO', mensagem: 'Sem permissão.' }, error: null }
    }
    if (!['disponivel', 'adotado'].includes(p_novo_status)) {
      return { data: { ok: false, codigo: 'STATUS_INVALIDO', mensagem: 'Status inválido.' }, error: null }
    }

    // Trava de linha (FOR UPDATE): espera o animal sair da trava.
    while (sim.travas.has(p_animal_id)) {
      await new Promise((r) => setTimeout(r, 5))
    }
    sim.travas.add(p_animal_id)
    try {
      if (sim.esperaTravaMs) await new Promise((r) => setTimeout(r, sim.esperaTravaMs))

      const animal = db.ccz_animais.find((a) => String(a.id) === String(p_animal_id))
      if (!animal) {
        return { data: { ok: false, codigo: 'NAO_ENCONTRADO', mensagem: 'Animal não encontrado.' }, error: null }
      }
      const anterior = animal.status_adocao || 'disponivel'
      if (anterior === p_novo_status) {
        return {
          data: { ok: false, codigo: 'MESMO_STATUS', mensagem: 'Já está com este status.', status_atual: anterior },
          error: null
        }
      }

      // Transação: histórico antes da alteração; se falhar, nada muda.
      if (sim.falharHistorico) {
        return { data: null, error: { message: 'falha simulada ao gravar o histórico' } }
      }

      const historico = {
        id: proximoIdHistorico++,
        animal_id: animal.id,
        animal_nome: animal.nome,
        status_anterior: anterior,
        status_novo: p_novo_status,
        origem: 'admin',
        motivo: p_motivo || null,
        usuario_id: usuario.id,
        usuario_nome: usuario.nome,
        criado_em: new Date().toISOString()
      }
      db.ccz_animais_status_historico.push(historico)

      animal.status_adocao = p_novo_status
      animal.data_adocao = p_novo_status === 'adotado' ? new Date().toISOString() : null
      animal.adotado_por = p_novo_status === 'adotado' ? usuario.id : null
      animal.status_alterado_em = new Date().toISOString()

      return {
        data: {
          ok: true,
          codigo: 'ALTERADO',
          mensagem: p_novo_status === 'adotado' ? 'Animal marcado como adotado.' : 'Animal disponibilizado novamente para adoção.',
          animal_id: animal.id,
          status_anterior: anterior,
          status_novo: p_novo_status,
          historico_id: historico.id
        },
        error: null
      }
    } finally {
      sim.travas.delete(p_animal_id)
    }
  }

  if (nome === 'ccz_abrir_solicitacao_adocao') {
    const { p_animal_id, p_animal_nome, p_nome, p_cpf, p_email, p_telefone, p_mensagem } = params
    if (!p_nome || !p_cpf) {
      return { data: { ok: false, codigo: 'DADOS_INVALIDOS', mensagem: 'Nome e CPF são obrigatórios.' }, error: null }
    }

    while (sim.travas.has(p_animal_id)) {
      await new Promise((r) => setTimeout(r, 5))
    }
    sim.travas.add(p_animal_id)
    try {
      const animal = db.ccz_animais.find((a) => String(a.id) === String(p_animal_id))
      if (!animal) {
        return { data: { ok: false, codigo: 'NAO_ENCONTRADO', mensagem: 'Animal não encontrado.' }, error: null }
      }
      if ((animal.status_adocao || 'disponivel') === 'adotado') {
        return { data: { ok: false, codigo: 'INDISPONIVEL', mensagem: 'Este animal já foi adotado.' }, error: null }
      }
      const solicitacao = {
        id: proximoIdSolicitacao++,
        animal_id: p_animal_id,
        animal_nome: p_animal_nome || null,
        nome: p_nome,
        cpf: p_cpf,
        email: p_email || null,
        telefone: p_telefone || null,
        mensagem: p_mensagem || null,
        status: 'nova',
        created_at: new Date().toISOString()
      }
      db.adocao_solicitacoes.push(solicitacao)
      return { data: { ok: true, codigo: 'CRIADA', mensagem: 'Solicitação registrada com sucesso.', solicitacao_id: solicitacao.id }, error: null }
    } finally {
      sim.travas.delete(p_animal_id)
    }
  }

  return { data: null, error: { message: 'função desconhecida: ' + nome } }
}

function criarCliente(contexto) {
  return {
    contexto,
    from(tabela) {
      return new Consulta(tabela, contexto === 'anon' ? 'anon' : 'service')
    },
    rpc(nome, params) {
      return rpcSimulado(nome, params, contexto)
    },
    auth: {
      async getUser(token) {
        const usuario = USUARIOS[token]
        if (!usuario) return { data: { user: null }, error: { message: 'invalid JWT' } }
        return { data: { user: { id: usuario.id, email: usuario.email } }, error: null }
      }
    },
    storage: {
      from() {
        return {
          async upload() {
            return { error: null }
          },
          getPublicUrl() {
            return { data: { publicUrl: 'https://exemplo.supabase.co/foto.jpg' } }
          }
        }
      }
    }
  }
}

const clientePublico = criarCliente('anon')
const clienteServico = criarCliente('service')

// O contexto do servidor muda por requisição (a função SQL usa auth.uid()).
// A rota valida o token e a função simulada recebe o usuário pelo contexto.
const contextoAtual = { usuario: null }

// ── mocks dos módulos do projeto ────────────────────────────────────────────
const fonteMocks = `
const publico = globalThis.__clientePublico
const servico = globalThis.__clienteServico
export const supabase = publico
export function getSupabaseAdmin() { return servico }
`

const fonteHook = `
import { pathToFileURL, fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
export async function resolve(especificador, contexto, proximo) {
  if (especificador === 'next/server') {
    return { url: process.env.TESTE_NEXT_SERVER, shortCircuit: true }
  }
  if (especificador.includes('lib/supabaseAdmin')) {
    return { url: 'mock:supabaseAdmin', shortCircuit: true }
  }
  if (especificador.includes('lib/supabase')) {
    return { url: 'mock:supabase', shortCircuit: true }
  }
  if (especificador.startsWith('@/')) {
    const relativo = especificador.slice(2)
    const candidatos = [relativo + '.js', relativo + '.jsx', relativo + '/index.js']
    for (const candidato of candidatos) {
      const url = pathToFileURL(process.env.TESTE_SRC + '/' + candidato).href
      if (existsSync(fileURLToPath(url))) {
        return { url, shortCircuit: true }
      }
    }
    throw new Error('Não foi possível resolver o alias ' + especificador)
  }
  if (/@supabase\\/supabase-js$/.test(especificador)) {
    return { url: 'mock:supabasejs', shortCircuit: true }
  }
  return proximo(especificador, contexto)
}
`

register(
  `data:text/javascript,${encodeURIComponent(`
    ${fonteHook}
    export async function load(url, contexto, proximo) {
      if (url === 'mock:supabase') {
        return { format: 'module', source: ${JSON.stringify(fonteMocks)}, shortCircuit: true }
      }
      if (url === 'mock:supabaseAdmin') {
        return { format: 'module', source: ${JSON.stringify(fonteMocks)}, shortCircuit: true }
      }
      if (url === 'mock:supabasejs') {
        return { format: 'module', source: 'export function createClient() { return globalThis.__clientePublico }', shortCircuit: true }
      }
      return proximo(url, contexto)
    }
  `)}`,
  import.meta.url
)

globalThis.__clientePublico = clientePublico
globalThis.__clienteServico = clienteServico

// ── importação das rotas reais ──────────────────────────────────────────────
const rotasAnimais = await import(new URL('src/app/api/animais/route.js', raiz).href)
const rotasSolicitacoes = await import(new URL('src/app/api/adocao-solicitacoes/route.js', raiz).href)

// ── utilitários ─────────────────────────────────────────────────────────────
function requisicao({ url = 'http://localhost/api/animais', metodo = 'GET', token, corpo } = {}) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (corpo !== undefined) headers['content-type'] = 'application/json'
  // Define o contexto de sessão que a função SQL simulada enxerga (auth.uid()).
  contextoAtual.usuario = token ? USUARIOS[token] || null : null
  // Objeto simples com a mesma interface que as rotas usam (headers.get e
  // url). O Request do Node reescreve o cabeçalho authorization ao remover o
  // header 'host', então não é confiável para testar Bearer token.
  const cabecalhos = {
    get(nome) {
      return headers[String(nome).toLowerCase()] ?? null
    }
  }
  return {
    url,
    method: metodo,
    headers: cabecalhos,
    async json() {
      return corpo
    }
  }
}

async function ler(resposta) {
  return { statusHttp: resposta.status, corpo: await resposta.json() }
}

const ANIMAL_COMPLETO = {
  id: '1700000000000123',
  id_animal: 'CCZ-TESTE-01',
  nome: 'Paçoca',
  especie: 'Cachorro',
  sexo: 'macho',
  filhote: false,
  descricao: 'Vacinado, castrado e dócil.',
  foto: 'https://exemplo.supabase.co/storage/v1/object/public/ccz/pacoca.jpg',
  created_at: '2026-12-01T10:00:00.000Z',
  status_adocao: 'disponivel',
  data_adocao: null,
  adotado_por: null
}

function semear() {
  sim.falharHistorico = false
  sim.travas.clear()
  sim.esperaTravaMs = 0
  proximoIdHistorico = 1
  proximoIdSolicitacao = 1

  db.profiles = Object.values(USUARIOS).map((u) => ({
    id: u.id,
    nome: u.nome,
    usuario: u.email.split('@')[0],
    email: u.email,
    cargo: u.cargo
  }))

  db.ccz_animais = [
    { ...ANIMAL_COMPLETO },
    {
      ...ANIMAL_COMPLETO,
      id: '1700000000000999',
      id_animal: 'CCZ-LEGADO',
      nome: 'Bolinha',
      especie: 'Gato',
      sexo: 'femea',
      created_at: '2026-11-20T10:00:00.000Z'
    }
  ]
  db.ccz_animais_status_historico = []
  db.adocao_solicitacoes = []
}

semear()

const rotaAnimais = rotasAnimais
const rotaSolicitacoes = rotasSolicitacoes
const ID_PACOCA = '1700000000000123'
const ID_LEGADO = '1700000000000999'

export {
  db,
  USUARIOS,
  CARGOS_CCZ,
  sim,
  contextoAtual,
  rotaAnimais,
  rotaSolicitacoes,
  ID_PACOCA,
  ID_LEGADO,
  ANIMAL_COMPLETO,
  requisicao,
  ler,
  semear,
  checar,
  resultados,
  ok,
  falhas
}

export function relatorio(titulo) {
  console.log(`\n── ${titulo} ──\n`)
  resultados.forEach((linha) => console.log(linha))
  console.log(`\n${ok} OK / ${falhas.length} FALHA\n`)
  if (falhas.length > 0) process.exitCode = 1
}
