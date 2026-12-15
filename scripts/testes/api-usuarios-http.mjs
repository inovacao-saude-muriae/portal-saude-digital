/**
 * Teste dos quatro métodos HTTP de /api/usuarios com o código NOVO.
 * Sobe o servidor Next em modo produção na porta 3111 apontando para o
 * Supabase de TESTE e verifica 401 / 403 / 200.
 */
import { spawn } from 'node:child_process'
import { carregarCredenciaisTeste } from './_env-supabase.mjs'
import { createClient } from '@supabase/supabase-js'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, unlinkSync, writeFileSync } from 'node:fs'

const CRED = carregarCredenciaisTeste()
const BASE = 'http://127.0.0.1:3111'
const admin = createClient(CRED.url, CRED.service, { auth: { persistSession: false } })

const senha = () => randomBytes(18).toString('base64url') + 'Aa1!'
const sufixo = randomUUID().slice(0, 8)
const criados = { auth: [], profiles: [] }
const resultados = []
let ok = 0, falha = 0

function registrar(nome, esperado, obtido, passou) {
  resultados.push({ nome, esperado, obtido, passou })
  if (passou) ok++; else falha++
  console.log(`${passou ? 'OK   ' : 'FALHA'} | ${nome} | esperado ${esperado} | obtido ${obtido}`)
}

async function criarUsuario(cargo) {
  const email = `http.${cargo}.${sufixo}@exemplo.gov.br`
  const s = senha()
  const { data, error } = await admin.auth.admin.createUser({ email, password: s, email_confirm: true })
  if (error) throw new Error(error.message)
  criados.auth.push(data.user.id)
  await admin.from('profiles').upsert([{
    id: data.user.id, nome: `HTTP ${cargo}`, usuario: `http.${cargo}.${sufixo}`, email, cargo
  }], { onConflict: 'id' })
  criados.profiles.push(data.user.id)
  return { id: data.user.id, email, senha: s }
}

async function token(usuario) {
  const cli = createClient(CRED.url, CRED.anon, { auth: { persistSession: false } })
  const { data, error } = await cli.auth.signInWithPassword({ email: usuario.email, password: usuario.senha })
  if (error) throw new Error('login: ' + error.message)
  return data.session.access_token
}

async function chamar(metodo, { auth, corpo, query } = {}) {
  const url = `${BASE}/api/usuarios${query || ''}`
  const headers = { 'Content-Type': 'application/json' }
  if (auth) headers.Authorization = `Bearer ${auth}`
  const res = await fetch(url, {
    method: metodo,
    headers,
    body: corpo ? JSON.stringify(corpo) : undefined
  })
  let json = null
  const texto = await res.text()
  try { json = texto ? JSON.parse(texto) : null } catch { json = { bruto: texto.slice(0, 200) } }
  if (process.env.DIAG && res.status !== 200) {
    console.log(`   [diag] ${metodo} ${url} -> ${res.status} ${texto.slice(0, 160)}`)
  }
  return { status: res.status, json }
}

// O `next start` lê .env.local. Para apontar o servidor ao projeto de TESTE
// sem tocar no arquivo do desenvolvedor, gravamos um arquivo SEPARADO
// (.env.testes-http) e o carregamos via --env-file. O .env.local fica intacto.
const ENV_TESTE = '.env.testes-http'

// credenciais de TESTE, num arquivo separado (o .env.local não é tocado)
writeFileSync(ENV_TESTE, [
  `NEXT_PUBLIC_SUPABASE_URL=${CRED.url}`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${CRED.anon}`,
  `SUPABASE_SERVICE_ROLE_KEY=${CRED.service}`,
  'NEXT_PUBLIC_SITE_NAME=Portal Saude Digital (teste)',
  ''
].join('\n'), 'utf8')

function limparEnvTeste() {
  try { if (existsSync(ENV_TESTE)) unlinkSync(ENV_TESTE) } catch { /* já removido */ }
}

// sobe o servidor
// `next dev` lê as variáveis do processo em tempo de execução; `next start`
// usa as NEXT_PUBLIC_* embutidas no build, que apontam para o .env.local.
const servidor = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '3111'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: '3111',
    NEXT_PUBLIC_SUPABASE_URL: CRED.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: CRED.anon,
    SUPABASE_SERVICE_ROLE_KEY: CRED.service,
    NEXT_PUBLIC_SITE_NAME: 'Portal Saude Digital (teste)'
  },
  shell: false,
  stdio: ['ignore', 'pipe', 'pipe']
})

let saida = ''
servidor.stdout.on('data', (d) => { saida += d.toString() })
servidor.stderr.on('data', (d) => { saida += d.toString() })

async function esperarServidor() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/api/usuarios`)
      if (r.status) return true
    } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 1000))
  }
  return false
}

try {
  const subiu = await esperarServidor()
  if (!subiu) {
    console.log('Servidor não subiu. Saída:\n' + saida.slice(-800))
    process.exit(1)
  }
  console.log(`\nServidor em ${BASE}\n`)

  const adm = await criarUsuario('admin')
  const com = await criarUsuario('comunicacao')
  const ccz = await criarUsuario('ccz')
  const tokenAdmin = await token(adm)
  const tokenCom = await token(com)
  const tokenCcz = await token(ccz)

  // ── GET ───────────────────────────────────────────────────────────────────
  {
    const r = await chamar('GET')
    registrar('GET sem token', '401', String(r.status), r.status === 401)
  }
  {
    const r = await chamar('GET', { auth: tokenCom })
    registrar('GET com usuario comunicacao', '403', String(r.status), r.status === 403)
  }
  {
    const r = await chamar('GET', { auth: tokenAdmin })
    const lista = (r.json?.usuarios || []).length
    registrar('GET com administrador', '200', `${r.status} (${lista} perfis)`,
      r.status === 200 && lista > 0)
  }

  // ── POST ──────────────────────────────────────────────────────────────────
  const novoEmail = `http.novo.${sufixo}@exemplo.gov.br`
  {
    const corpo = { nome: 'Novo', usuario: `http.novo.${sufixo}`, email: novoEmail, senha: senha(), cargo: 'comunicacao' }
    const r = await chamar('POST', { corpo })
    registrar('POST sem token', '401', String(r.status), r.status === 401)
  }
  {
    const corpo = { nome: 'Novo', usuario: `http.novo2.${sufixo}`, email: `http.novo2.${sufixo}@exemplo.gov.br`, senha: senha(), cargo: 'admin' }
    const r = await chamar('POST', { auth: tokenCom, corpo })
    registrar('POST com comunicacao tentando criar admin', '403', String(r.status), r.status === 403)
  }
  {
    const corpo = { nome: 'Novo', usuario: `http.novo.${sufixo}`, email: novoEmail, senha: senha(), cargo: 'comunicacao' }
    const r = await chamar('POST', { auth: tokenAdmin, corpo })
    if (r.json?.usuario?.id) criados.auth.push(r.json.usuario.id)
    registrar('POST com administrador', '200', `${r.status} ${r.json?.status || ''}`,
      r.status === 200 && r.json?.status === 'success')
  }

  // ── PUT ───────────────────────────────────────────────────────────────────
  {
    const corpo = { id: com.id, nome: 'Invasor', usuario: `http.inv.${sufixo}`, cargo: 'admin' }
    const r = await chamar('PUT', { corpo })
    registrar('PUT sem token', '401', String(r.status), r.status === 401)
  }
  {
    const corpo = { id: com.id, nome: 'Invasor', usuario: `http.inv.${sufixo}`, cargo: 'admin' }
    const r = await chamar('PUT', { auth: tokenCom, corpo })
    const { data } = await admin.from('profiles').select('cargo').eq('id', com.id).maybeSingle()
    registrar('PUT com comunicacao promovendo a admin', '403 e cargo intacto',
      `${r.status} / cargo=${data?.cargo}`, r.status === 403 && data?.cargo === 'comunicacao')
  }
  {
    const corpo = { id: com.id, nome: 'Editado pelo admin', usuario: `http.com.${sufixo}`, cargo: 'ccz' }
    const r = await chamar('PUT', { auth: tokenAdmin, corpo })
    const { data } = await admin.from('profiles').select('nome, cargo').eq('id', com.id).maybeSingle()
    registrar('PUT com administrador', '200 e cargo ccz',
      `${r.status} / ${data?.cargo}`, r.status === 200 && data?.cargo === 'ccz')
  }

  // ── DELETE ────────────────────────────────────────────────────────────────
  {
    const r = await chamar('DELETE', { query: `?id=${com.id}` })
    registrar('DELETE sem token', '401', String(r.status), r.status === 401)
  }
  {
    const r = await chamar('DELETE', { auth: tokenCcz, query: `?id=${com.id}` })
    const { data } = await admin.from('profiles').select('id').eq('id', com.id).maybeSingle()
    registrar('DELETE com funcionario ccz (sem ser gestor)', '403 e usuario intacto',
      `${r.status} / existe=${Boolean(data)}`, r.status === 403 && Boolean(data))
  }
  {
    const r = await chamar('DELETE', { auth: tokenAdmin, query: `?id=${com.id}` })
    const { data } = await admin.from('profiles').select('id').eq('id', com.id).maybeSingle()
    registrar('DELETE com administrador', '200 e usuario removido',
      `${r.status} / existe=${Boolean(data)}`, r.status === 200 && !data)
  }

  // ── contexto: funcionário ccz continua logando ────────────────────────────
  {
    const r = await chamar('GET', { auth: tokenCcz })
    registrar('GET com funcionario ccz (nao gestor)', '403', String(r.status), r.status === 403)
  }
} catch (erro) {
  console.error('\nERRO NA BATERIA:', erro.message)
  falha++
} finally {
  servidor.kill()
  await new Promise((r) => setTimeout(r, 1500))
  limparEnvTeste()

  for (const id of criados.profiles) await admin.from('profiles').delete().eq('id', id)
  for (const id of criados.auth) await admin.auth.admin.deleteUser(id)
  const { data: sobras } = await admin.from('profiles').select('id').like('usuario', `http.%.${sufixo}`)
  for (const s of sobras || []) {
    await admin.from('profiles').delete().eq('id', s.id)
    await admin.auth.admin.deleteUser(s.id)
  }

  console.log(`\nLimpeza: ${criados.auth.length} usuários temporários, ${(sobras || []).length} sobras.`)
  console.log(`\nRESULTADO: ${ok} OK / ${falha} FALHA / ${ok + falha} testes`)
  process.exit(falha === 0 ? 0 : 1)
}
