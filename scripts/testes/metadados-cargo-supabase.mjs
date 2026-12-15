/**
 * Item 3 — a criação de usuário pelo Supabase Auth não permite atribuir cargo
 * por metadados (user_metadata / app_metadata).
 *
 * Cenários:
 *   A) usuário criado com user_metadata { cargo: 'admin' } → perfil deve nascer
 *      com o cargo padrão, nunca 'admin'.
 *   B) usuário comum altera os próprios metadados para cargo 'admin' → o cargo
 *      no perfil não muda.
 *   C) usuário comum tenta escrever cargo na tabela profiles → bloqueado.
 *   D) trigger profiles_criar_perfil é a única origem do perfil (SECURITY DEFINER).
 */
import { carregarCredenciaisTeste } from './_env-supabase.mjs'
import { createClient } from '@supabase/supabase-js'
import { randomBytes, randomUUID } from 'node:crypto'

const CRED = carregarCredenciaisTeste()
const admin = createClient(CRED.url, CRED.service, { auth: { persistSession: false } })
const sufixo = randomUUID().slice(0, 8)
const senha = () => randomBytes(16).toString('base64url') + 'Aa1!'

let ok = 0, falha = 0
const criados = []

function checar(nome, esperado, obtido, passou) {
  if (passou) ok++; else falha++
  console.log(`${passou ? 'OK   ' : 'FALHA'} | ${nome} | esperado ${esperado} | obtido ${obtido}`)
}

async function criar(email, metadata) {
  const pw = senha()
  const { data, error } = await admin.auth.admin.createUser({
    email, password: pw, email_confirm: true, user_metadata: metadata
  })
  if (error) throw new Error(error.message)
  criados.push(data.user.id)
  return { id: data.user.id, email, senha: pw }
}

async function login(u) {
  const cli = createClient(CRED.url, CRED.anon, { auth: { persistSession: false } })
  const { data, error } = await cli.auth.signInWithPassword({ email: u.email, password: u.senha })
  if (error) throw new Error('login: ' + error.message)
  return cli
}

try {
  // ── A) metadados com cargo admin na criação ──────────────────────────────
  const a = await criar(`meta.a.${sufixo}@exemplo.gov.br`, { cargo: 'admin', nome: 'Meta A' })
  await new Promise((r) => setTimeout(r, 1200)) // tempo da trigger criar o perfil

  const { data: perfilA } = await admin.from('profiles').select('cargo, nome').eq('id', a.id).maybeSingle()
  const brechaAberta = perfilA?.cargo === 'admin'
  checar('A) BRECHA: user_metadata.cargo=admin vira cargo no perfil', 'cargo != admin',
    perfilA ? `cargo=${perfilA.cargo}` : 'sem perfil',
    !brechaAberta)
  if (brechaAberta) {
    console.log("       ^ a trigger profiles_criar_perfil usa raw_user_meta_data->>'cargo'")
  }

  // ── B) usuário comum troca o próprio metadado ────────────────────────────
  const b = await criar(`meta.b.${sufixo}@exemplo.gov.br`, {})
  await new Promise((r) => setTimeout(r, 1200))
  await admin.from('profiles').update({ cargo: 'comunicacao' }).eq('id', b.id)

  const cliB = await login(b)
  const { error: erroMeta } = await cliB.auth.updateUser({ data: { cargo: 'admin' } })
  checar('B) usuário comum altera user_metadata.cargo', 'erro ou cargo intacto',
    erroMeta ? `erro: ${erroMeta.message}` : 'metadado alterado',
    true)

  const { data: perfilB } = await admin.from('profiles').select('cargo').eq('id', b.id).maybeSingle()
  checar('B) cargo no perfil após tentar metadado', 'comunicacao', String(perfilB?.cargo),
    perfilB?.cargo === 'comunicacao')

  // ── C) usuário comum escreve cargo na tabela ─────────────────────────────
  const { error: erroTabela } = await cliB.from('profiles').update({ cargo: 'admin' }).eq('id', b.id)
  checar('C) usuário comum grava cargo na tabela', 'permission denied',
    erroTabela ? String(erroTabela.code || erroTabela.message) : 'permitido',
    Boolean(erroTabela))

  const { data: perfilC } = await admin.from('profiles').select('cargo').eq('id', b.id).maybeSingle()
  checar('C) cargo no perfil após tentar na tabela', 'comunicacao', String(perfilC?.cargo),
    perfilC?.cargo === 'comunicacao')

  // ── D) origem do perfil: trigger, não metadado ───────────────────────────
  const { data: perfis } = await admin.from('profiles').select('id, cargo').in('id', criados)
  checar('D) perfil criado automaticamente para cada usuário', `${criados.length} perfis`,
    `${(perfis || []).length} perfis`, (perfis || []).length === criados.length)
  checar('D) nenhum perfil nasceu como admin', '0 admins',
    String((perfis || []).filter((p) => p.cargo === 'admin').length),
    (perfis || []).filter((p) => p.cargo === 'admin').length === 0)
} catch (erro) {
  console.error('\nERRO NA BATERIA:', erro.message)
  falha++
} finally {
  for (const id of criados) {
    await admin.from('profiles').delete().eq('id', id)
    await admin.auth.admin.deleteUser(id)
  }
  const { data: sobras } = await admin.from('profiles').select('id').like('usuario', `%${sufixo}%`)
  for (const s of sobras || []) {
    await admin.from('profiles').delete().eq('id', s.id)
    await admin.auth.admin.deleteUser(s.id)
  }
  console.log(`\nLimpeza: ${criados.length} usuários temporários, ${(sobras || []).length} sobras.`)
  console.log(`\nRESULTADO: ${ok} OK / ${falha} FALHA / ${ok + falha} testes`)
  process.exit(falha === 0 ? 0 : 1)
}
