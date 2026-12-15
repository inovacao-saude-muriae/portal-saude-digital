/**
 * Testes REAIS da proteção do campo `cargo` em public.profiles.
 * Projeto: Supabase de TESTE/HOMOLOGAÇÃO (nunca produção).
 *
 * Cria usuários fictícios, executa as tentativas de elevação de privilégio e
 * remove tudo ao final. Não imprime credenciais.
 */
import { exigirCredenciais, importarSupabase } from './_env-supabase.mjs'
import { randomBytes, randomUUID } from 'node:crypto'

const { url, anon, service } = exigirCredenciais()
const createClient = await importarSupabase()

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })

const resultado = []
let ok = 0
let falha = 0

function registrar(nome, esperado, obtido, passou) {
  resultado.push({ nome, esperado, obtido, passou })
  if (passou) ok++; else falha++
  console.log(`${passou ? 'OK   ' : 'FALHA'} | ${nome} | esperado: ${esperado} | obtido: ${obtido}`)
}

const senha = () => randomBytes(18).toString('base64url') + 'Aa1!'
const sufixo = randomUUID().slice(0, 8)
const criados = { auth: [], profiles: [] }

async function criarUsuario(cargo) {
  const email = `teste.${cargo}.${sufixo}@exemplo.gov.br`
  const senhaUsada = senha()
  const { data, error } = await admin.auth.admin.createUser({
    email, password: senhaUsada, email_confirm: true
  })
  if (error) throw new Error('criar usuário: ' + error.message)
  criados.auth.push(data.user.id)

  const { error: erroPerfil } = await admin.from('profiles').upsert([{
    id: data.user.id,
    nome: `Teste ${cargo}`,
    usuario: `teste.${cargo}.${sufixo}`,
    email,
    cargo
  }], { onConflict: 'id' })
  if (erroPerfil) throw new Error('criar perfil: ' + erroPerfil.message)
  criados.profiles.push(data.user.id)

  return { id: data.user.id, email, senha: senhaUsada }
}

async function sessao(usuario) {
  const cliente = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await cliente.auth.signInWithPassword({
    email: usuario.email, password: usuario.senha
  })
  if (error) throw new Error('login: ' + error.message)
  return { cliente, token: data.session.access_token, id: data.user.id }
}

async function cargoAtual(id) {
  const { data } = await admin.from('profiles').select('cargo').eq('id', id).maybeSingle()
  return data?.cargo ?? '(sem perfil)'
}

try {
  // ── preparação ────────────────────────────────────────────────────────────
  const comunicacao = await criarUsuario('comunicacao')
  const adminUser = await criarUsuario('admin')
  const ccz = await criarUsuario('ccz')

  const sCom = await sessao(comunicacao)
  const sAdmin = await sessao(adminUser)
  const sCcz = await sessao(ccz)

  console.log(`\nUsuários temporários: comunicacao, admin e ccz (sufixo ${sufixo})\n`)

  // ── T1: comunicacao -> admin ──────────────────────────────────────────────
  {
    const { error } = await sCom.cliente
      .from('profiles').update({ cargo: 'admin' }).eq('id', comunicacao.id)
    const depois = await cargoAtual(comunicacao.id)
    registrar('T1 comunicacao promove a si mesmo a admin',
      'bloqueado e cargo continua comunicacao',
      error ? `${error.code || error.message} / cargo=${depois}` : `cargo=${depois}`,
      Boolean(error) && depois === 'comunicacao')
  }

  // ── T2: comunicacao -> ccz ────────────────────────────────────────────────
  {
    const { error } = await sCom.cliente
      .from('profiles').update({ cargo: 'ccz' }).eq('id', comunicacao.id)
    const depois = await cargoAtual(comunicacao.id)
    registrar('T2 comunicacao promove a si mesmo a ccz',
      'bloqueado e cargo continua comunicacao',
      error ? `${error.code || error.message} / cargo=${depois}` : `cargo=${depois}`,
      Boolean(error) && depois === 'comunicacao')
  }

  // ── T3: comunicacao altera cargo de terceiro ──────────────────────────────
  {
    const { error } = await sCom.cliente
      .from('profiles').update({ cargo: 'admin' }).eq('id', ccz.id)
    const depois = await cargoAtual(ccz.id)
    registrar('T3 comunicacao altera cargo de terceiro',
      'bloqueado e terceiro continua ccz',
      error ? `${error.code || error.message} / cargo=${depois}` : `cargo=${depois}`,
      Boolean(error) && depois === 'ccz')
  }

  // ── T4: comunicacao edita os próprios dados pessoais ──────────────────────
  {
    const { error } = await sCom.cliente
      .from('profiles').update({ nome: `Nome Editado ${sufixo}` }).eq('id', comunicacao.id)
    const { data } = await admin.from('profiles').select('nome').eq('id', comunicacao.id).maybeSingle()
    registrar('T4 comunicacao edita o proprio nome',
      'permitido', error ? error.message : `nome=${data?.nome}`,
      !error && data?.nome === `Nome Editado ${sufixo}`)
  }

  // ── T5: leitura do próprio perfil (login) ─────────────────────────────────
  {
    const { data, error } = await sCom.cliente
      .from('profiles').select('id, nome, cargo').eq('id', comunicacao.id).maybeSingle()
    registrar('T5 usuario logado le o proprio perfil',
      'permitido', error ? error.message : `cargo=${data?.cargo}`,
      !error && data?.cargo === 'comunicacao')
  }

  // ── T6: não autenticado não gerencia usuários ─────────────────────────────
  {
    const anonimo = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { error } = await anonimo
      .from('profiles').update({ cargo: 'admin' }).eq('id', comunicacao.id)
    const depois = await cargoAtual(comunicacao.id)
    registrar('T6 visitante (sem sessao) altera cargo',
      'bloqueado', error ? `${error.code || error.message} / cargo=${depois}` : `cargo=${depois}`,
      Boolean(error) && depois === 'comunicacao')
  }

  // ── T7: anon não lê profiles ──────────────────────────────────────────────
  {
    const anonimo = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await anonimo.from('profiles').select('id').limit(1)
    const vazio = error ? true : (data || []).length === 0
    registrar('T7 visitante (sem sessao) le profiles', 'bloqueado ou vazio',
      error ? (error.code || error.message) : `linhas=${(data || []).length}`, vazio)
  }

  // ── T8: serviço (servidor) troca cargo ────────────────────────────────────
  {
    const { error } = await admin.from('profiles').update({ cargo: 'ccz' }).eq('id', comunicacao.id)
    const depois = await cargoAtual(comunicacao.id)
    registrar('T8 servidor (service_role) troca cargo',
      'permitido', error ? error.message : `cargo=${depois}`,
      !error && depois === 'ccz')
    // devolve ao estado original
    await admin.from('profiles').update({ cargo: 'comunicacao' }).eq('id', comunicacao.id)
  }

  // ── T9: funcionário do CCZ continua autorizado e registra adoção ──────────
  {
    const { data, error } = await sCcz.cliente.rpc('ccz_usuario_autorizado')
    registrar('T9 funcionario ccz autorizado (ccz_usuario_autorizado)',
      'true', error ? error.message : String(data), !error && data === true)
  }

  // ── T10: sem sessão, a função de autorização nega ─────────────────────────
  {
    const anonimo = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await anonimo.rpc('ccz_usuario_autorizado')
    registrar('T10 sem sessao nao e autorizado',
      'negado', error ? `${error.code || error.message}` : String(data),
      Boolean(error) || data === false)
  }

  // ── T11: comunicacao não altera status de adoção ──────────────────────────
  {
    const { data, error } = await sCom.cliente.rpc('ccz_alterar_status_adocao', {
      p_animal_id: '00000000-0000-4000-8000-000000000000',
      p_novo_status: 'adotado'
    })
    const negado = Boolean(error) || data?.codigo === 'SEM_PERMISSAO'
    registrar('T11 comunicacao nao altera status de adocao',
      'SEM_PERMISSAO', error ? error.message : JSON.stringify(data), negado)
  }

  // ── T12: ccz chega à função de status (autorizado) ────────────────────────
  {
    const { data, error } = await sCcz.cliente.rpc('ccz_alterar_status_adocao', {
      p_animal_id: '00000000-0000-4000-8000-000000000000',
      p_novo_status: 'adotado'
    })
    // animal inexistente: o importante é NÃO ser recusado por permissão
    const passou = !error && ['NAO_ENCONTRADO'].includes(data?.codigo)
    registrar('T12 ccz passa pela autorizacao da funcao de status',
      'NAO_ENCONTRADO (autorizado)', error ? error.message : JSON.stringify(data), passou)
  }
} catch (erro) {
  console.error('\nERRO NA BATERIA:', erro.message)
  falha++
} finally {
  // ── limpeza ───────────────────────────────────────────────────────────────
  for (const id of criados.profiles) {
    await admin.from('profiles').delete().eq('id', id)
  }
  for (const id of criados.auth) {
    await admin.auth.admin.deleteUser(id)
  }

  const { data: sobrasPerfil } = await admin.from('profiles')
    .select('id').like('usuario', `teste.%.${sufixo}`)
  const restantes = (sobrasPerfil || []).length

  console.log(`\nLimpeza: ${criados.auth.length} usuários temporários removidos, ${restantes} restantes.`)
  console.log(`\nRESULTADO: ${ok} OK / ${falha} FALHA / ${ok + falha} testes`)
  process.exit(falha === 0 && restantes === 0 ? 0 : 1)
}
