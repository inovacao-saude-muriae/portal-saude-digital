/**
 * Regressão: a identidade do funcionário precisa chegar em auth.uid()
 * dentro de ccz_alterar_status_adocao.
 *
 * Cenário do bug em produção: a API validava a sessão, mas chamava a RPC sem
 * repassar o token do funcionário — a função rodava com a identidade do
 * service_role e respondia NAO_AUTENTICADO, que a tela traduzia como
 * "Sua sessão expirou".
 */
import { carregarCredenciaisTeste } from './_env-supabase.mjs'
import { createClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'

const c = carregarCredenciaisTeste()
const admin = createClient(c.url, c.service, { auth: { persistSession: false } })
const pub = createClient(c.url, c.anon, { auth: { persistSession: false } })
const loginClient = createClient(c.url, c.anon, { auth: { persistSession: false } })

let ok = 0, falha = 0
const checar = (nome, esperado, obtido, passou) => {
  if (passou) ok++; else falha++
  console.log(`${passou ? 'OK   ' : 'FALHA'} | ${nome} | esperado ${esperado} | obtido ${obtido}`)
}

// 1. Funcionário de teste (criado agora, removido no fim). O cargo só pode ser
//    definido depois: a trigger de criação grava sempre 'comunicacao'.
const SENHA = 'Teste#' + randomUUID().slice(0, 8)
const email = `ccz.teste.${randomUUID().slice(0, 8)}@exemplo.gov.br`
const criado = await admin.auth.admin.createUser({ email, password: SENHA, email_confirm: true })
if (criado.error) { console.error('criar usuário:', criado.error.message); process.exit(1) }
const uid = criado.data.user.id
const upPerfil = await admin.from('profiles').upsert({ id: uid, nome: 'Funcionário CCZ Teste', usuario: 'ccz.' + randomUUID().slice(0, 8), email, cargo: 'ccz' })
if (upPerfil.error) { console.error('perfil:', upPerfil.error.message); process.exit(1) }
const confere = await admin.from('profiles').select('cargo').eq('id', uid).maybeSingle()
console.log('funcionário de teste:', email, '| cargo no banco:', confere.data?.cargo)

const login = await loginClient.auth.signInWithPassword({ email, password: SENHA })
if (login.error) { console.error('login:', login.error.message); process.exit(1) }
const token = login.data.session.access_token

// 2. Animal temporário
const id = randomUUID()
await admin.from('ccz_animais').insert([{
  id, id_animal: 'TESTE-RPC', nome: 'Animal de teste', especie: 'Cachorro',
  sexo: 'macho', filhote: false, descricao: 'teste', foto: '', status_adocao: 'disponivel'
}])

try {
  // 3. Cenário do bug: RPC SEM o token do funcionário (identidade = service_role)
  const semToken = await admin.rpc('ccz_alterar_status_adocao',
    { p_animal_id: id, p_novo_status: 'adotado', p_motivo: null })
  checar('RPC sem token do funcionário', 'NAO_AUTENTICADO',
    semToken.data?.codigo || semToken.error?.message || '-',
    semToken.data?.codigo === 'NAO_AUTENTICADO')

  // 4. Cenário corrigido: o funcionário chama a RPC com a própria sessão
  //    (chave pública + Authorization do usuário). É o que a API faz agora.
  const clienteFuncionario = createClient(c.url, c.anon, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } }
  })
  const comToken = await clienteFuncionario.rpc('ccz_alterar_status_adocao',
    { p_animal_id: id, p_novo_status: 'adotado', p_motivo: null })
  checar('RPC com o token do funcionário', 'ok=true',
    comToken.error ? comToken.error.message : JSON.stringify(comToken.data),
    !comToken.error && comToken.data?.ok === true)

  // 5. auth.uid() identificou o funcionário?
  const { data: animal } = await admin.from('ccz_animais')
    .select('status_adocao, adotado_por, data_adocao').eq('id', id).maybeSingle()
  checar('responsável gravado', uid, animal?.adotado_por,
    String(animal?.adotado_por) === String(uid))
  checar('status gravado', 'adotado', animal?.status_adocao, animal?.status_adocao === 'adotado')
  checar('data de adoção gravada', 'preenchida', animal?.data_adocao ? 'preenchida' : 'nula', !!animal?.data_adocao)

  // 6. Histórico com o nome do funcionário
  const { data: hist } = await admin.from('ccz_animais_status_historico')
    .select('usuario_id, usuario_nome, status_anterior, status_novo, origem')
    .eq('animal_id', id).order('id', { ascending: false }).limit(1)
  const h = hist?.[0]
  checar('histórico: usuário', uid, h?.usuario_id, String(h?.usuario_id) === String(uid))
  checar('histórico: transição', 'disponivel→adotado', `${h?.status_anterior}→${h?.status_novo}`,
    h?.status_anterior === 'disponivel' && h?.status_novo === 'adotado')
  checar('histórico: origem', 'admin', h?.origem, h?.origem === 'admin')

  // 7. Animal sai da listagem pública
  const r1 = await pub.from('ccz_animais').select('id').eq('id', id)
  checar('fora da leitura pública (anon)', '0 linhas', `${r1.data?.length ?? '-'}`,
    !r1.error && (r1.data || []).length === 0)

  // 8. A rota HTTP real: PATCH /api/animais com a sessão do funcionário.
  //    O animal volta a ficar disponível para o teste exercitar a transição.
  const preparoRpc = await clienteFuncionario.rpc('ccz_alterar_status_adocao',
    { p_animal_id: id, p_novo_status: 'disponivel', p_motivo: 'preparo do teste HTTP' })
  if (preparoRpc.error || !preparoRpc.data?.ok) {
    console.log('   preparo falhou:', JSON.stringify(preparoRpc.data ?? preparoRpc.error?.message))
  }
  const { data: preparo } = await admin.from('ccz_animais').select('status_adocao').eq('id', id).maybeSingle()
  console.log('   estado antes do teste HTTP:', preparo?.status_adocao)
  //    (sobe o servidor com as variáveis do projeto de teste)
  const { spawn } = await import('node:child_process')
  const fs = await import('node:fs')
  const antes = fs.existsSync('.env.local') ? fs.readFileSync('.env.local') : ''
  fs.writeFileSync('.env.local', [
    'NEXT_PUBLIC_SUPABASE_URL=' + c.url,
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' + c.anon,
    'SUPABASE_SERVICE_ROLE_KEY=' + c.service,
    'NEXT_PUBLIC_SITE_NAME=Teste', ''
  ].join('\n'))
  const srv = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '3141'], { stdio: 'ignore' })
  try {
    await new Promise((r) => setTimeout(r, 22000))
    const base = 'http://127.0.0.1:3141'
    const semSessao = await fetch(base + '/api/animais', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status: 'adotado' })
    })
    checar('PATCH sem sessão', '401', semSessao.status, semSessao.status === 401)

    const comSessao = await fetch(base + '/api/animais', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id, status: 'adotado' })
    })
    const corpo = await comSessao.json()
    checar('PATCH com sessão', '200', comSessao.status, comSessao.status === 200 && corpo.status === 'success')
    checar('PATCH devolve o responsável', uid, corpo.animal?.adotado_por,
      String(corpo.animal?.adotado_por) === String(uid))
  } finally {
    srv.kill()
    fs.writeFileSync('.env.local', antes)
  }

  // 9. Volta a ser disponível
  const volta = await clienteFuncionario.rpc('ccz_alterar_status_adocao',
    { p_animal_id: id, p_novo_status: 'disponivel', p_motivo: 'teste de regressão' })
  checar('disponibilizar novamente', 'ok=true',
    volta.error ? volta.error.message : `ok=${volta.data?.ok}`,
    !volta.error && volta.data?.ok === true)

  const { data: depois } = await admin.from('ccz_animais')
    .select('status_adocao, adotado_por, data_adocao').eq('id', id).maybeSingle()
  checar('adotado_por limpo', 'null', depois?.adotado_por ?? 'null', depois?.adotado_por === null)
  checar('data_adocao limpa', 'null', depois?.data_adocao ?? 'null', depois?.data_adocao === null)
} finally {
  await admin.from('ccz_animais_status_historico').delete().eq('animal_id', id)
  await admin.from('ccz_animais').delete().eq('id', id)
  await loginClient.auth.signOut()
  await admin.from('profiles').delete().eq('id', uid)
  await admin.auth.admin.deleteUser(uid)
  console.log('\nRESULTADO:', `${ok} OK / ${falha} FALHA / ${ok + falha} testes`)
  process.exit(falha === 0 ? 0 : 1)
}
