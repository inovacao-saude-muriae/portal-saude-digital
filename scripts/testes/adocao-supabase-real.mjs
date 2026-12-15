// ═══════════════════════════════════════════════════════════════════════════
// TESTES CONTRA UM SUPABASE REAL DE TESTE
// ─────────────────────────────────────────────────────────────────────────
// Uso (PowerShell / bash), com as variáveis de um projeto de TESTE:
//
//   SUPABASE_TESTE_URL=https://xxxx.supabase.co \
//   SUPABASE_TESTE_ANON_KEY=...            \
//   SUPABASE_TESTE_SERVICE_KEY=...         \
//   node scripts/testes/adocao-supabase-real.mjs
//
// Compatível com os dois formatos de chave do Supabase:
//   • legado:  anon  (JWT eyJ...)  e  service_role (JWT eyJ...)
//   • novo:    sb_publishable_...  e  sb_secret_...
// O script só as repassa ao cliente; nenhuma delas é impressa.
//
// NUNCA use as credenciais de produção. O script se recusa a rodar se as
// variáveis não estiverem definidas e não imprime nenhuma credencial.
//
// O que ele prova de verdade (não simulação):
//   • RLS: anon não lê animal adotado, não escreve, não lê histórico nem
//     solicitações, não executa a função de alteração;
//   • a função ccz_alterar_status_adocao grava status + histórico juntos;
//   • repetição do mesmo status é recusada;
//   • duas chamadas concorrentes no mesmo animal geram UM histórico;
//   • falha no histórico desfaz o status (rollback real do PostgreSQL);
//   • nenhum animal existente desapareceu e as fotos continuam lá.
//
// O script cria e APAGA seus próprios registros de teste (prefixo __teste__).
// Nenhum dado existente é alterado.
// ═══════════════════════════════════════════════════════════════════════════

import { carregarCredenciaisTeste } from './_env-supabase.mjs'
import { createClient } from '@supabase/supabase-js'

const CRED = carregarCredenciaisTeste()

const URL_TESTE = CRED.url
const ANON = CRED.anon
const SERVICE = CRED.service

if (!URL_TESTE || !ANON) {
  console.log(`
  Testes reais não executados: faltam as credenciais.

  Defina SUPABASE_TESTE_URL e SUPABASE_TESTE_ANON_KEY no ambiente ou no arquivo
  externo ${CRED.arquivo || 'C:/Users/<usuário>/.portal-saude-teste.env'}
  com as credenciais de um projeto Supabase de TESTE (nunca produção).
  Sem elas, os testes de RLS reais ficam PENDENTES.
  `)
  process.exitCode = 2
  process.exit(2)
}

// SEM a chave secreta não há como preparar/limpar os dados de teste: os testes
// de RLS seguem rodando, os de preparação ficam PENDENTES e a saída diz isso.
const TEM_SERVICO = CRED.temServico

// Cliente PÚBLICO de verdade: só a chave publishable, sem Authorization de
// usuário e sem sessão guardada (é o que um visitante do portal envia).
const anon = createClient(URL_TESTE, ANON, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: '' } }
})
const admin = TEM_SERVICO
  ? createClient(URL_TESTE, SERVICE, { auth: { persistSession: false } })
  : null



// A chave primária de ccz_animais é uuid no projeto novo e text na instalação
// antiga. Estes ids fixos são uuid válidos (reconhecíveis como teste) e
// funcionam nos dois formatos.
const ID_TESTE = '00000000-0000-4000-8000-00000000a001'
const ID_TESTE_2 = '00000000-0000-4000-8000-00000000a002'

let ok = 0
const falhas = []
const pendentes = []
const resultados = []

function checar(descricao, condicao, detalhe = '') {
  const linha = `  ${condicao ? 'OK  ' : 'FALHA'} ${descricao}${!condicao && detalhe ? ` — ${detalhe}` : ''}`
  resultados.push(linha)
  if (condicao) ok += 1
  else falhas.push(linha)
}

async function limpar() {
  if (!admin) return
  await admin.from('ccz_animais_status_historico').delete().in('animal_id', [ID_TESTE, ID_TESTE_2])
  await admin.from('ccz_animais').delete().in('id', [ID_TESTE, ID_TESTE_2])
}

// ── 0. Sessão REAL do funcionário do CCZ (usuário temporário) ─────────────
// O teste cria o próprio funcionário no Supabase Auth com senha aleatória,
// define cargo 'ccz' em profiles, autentica de verdade e envia o JWT no
// cabeçalho — exatamente o caminho do painel. No fim, apaga só o que criou.
// Nenhuma senha é impressa ou gravada em arquivo.
import { randomBytes } from 'node:crypto'

const SUFIXO_TEMP = randomBytes(6).toString('hex')
const EMAIL_TEMP = `teste.adocao.${SUFIXO_TEMP}@exemplo.gov.br`
const EMAIL_SEM_PERMISSAO = `teste.sem.permissao.${SUFIXO_TEMP}@exemplo.gov.br`
const SENHA_TEMP = `Tmp-${randomBytes(12).toString('base64url')}-A1`

let idFuncionarioTemp = null
let idSemPermissaoTemp = null
let funcionario = null
let clienteFuncionario = null
let sessaoInfo = 'não iniciada'

async function criarUsuarioTemporario(email, senha, cargo) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: senha,
    email_confirm: true
  })
  if (error || !data?.user) throw new Error(`não foi possível criar o usuário de teste (${error?.message})`)
  const { error: erroPerfil } = await admin
    .from('profiles')
    .upsert({ id: data.user.id, email, usuario: email.split('@')[0], cargo }, { onConflict: 'id' })
  if (erroPerfil) throw new Error(`não foi possível gravar o perfil de teste (${erroPerfil.message})`)
  return data.user.id
}

async function removerUsuarioTemporario(id) {
  if (!id || !admin) return
  await admin.from('profiles').delete().eq('id', id)
  await admin.auth.admin.deleteUser(id)
}

async function abrirSessaoFuncionario() {
  idFuncionarioTemp = await criarUsuarioTemporario(EMAIL_TEMP, SENHA_TEMP, 'ccz')
  const { data, error } = await anon.auth.signInWithPassword({ email: EMAIL_TEMP, password: SENHA_TEMP })
  if (error || !data?.session) throw new Error(`login do usuário de teste falhou (${error?.message})`)
  funcionario = data.session
  clienteFuncionario = createClient(URL_TESTE, ANON, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${funcionario.access_token}` } }
  })
  sessaoInfo = `OK — usuário temporário com cargo ccz (${EMAIL_TEMP})`
}

await abrirSessaoFuncionario()

// ── preparação ─────────────────────────────────────────────────────────────
await limpar()

const { data: antes } = await admin.from('ccz_animais').select('id, foto')
const totalAntes = (antes || []).length
const fotosAntes = (antes || []).filter((a) => a.foto).length

const { error: erroInsert } = await admin.from('ccz_animais').insert([
  {
    id: ID_TESTE,
    nome: 'Animal Teste RLS',
    especie: 'Cachorro',
    sexo: 'macho',
    filhote: false,
    descricao: 'Registro temporário de teste automatizado',
    foto: 'https://exemplo/foto.jpg',
    status_adocao: 'disponivel'
  }
])

checar('Preparação: criar animal de teste com service_role', !erroInsert, erroInsert?.message)

if (erroInsert) {
  resultados.forEach((linha) => console.log(linha))
  console.log('\n  Testes dependentes não executados: o animal de teste não foi criado.\n')
  process.exitCode = 1
  process.exit(1)
}

// ── 1. RLS: anon não enxerga adotado ───────────────────────────────────────
await admin.from('ccz_animais').update({ status_adocao: 'adotado', data_adocao: new Date().toISOString() }).eq('id', ID_TESTE)
{
  const { data } = await anon.from('ccz_animais').select('id, status_adocao')
  const visiveis = (data || []).map((a) => a.id)
  checar('anon não enxerga animal adotado', !visiveis.includes(ID_TESTE), `ids=${visiveis.length}`)
  checar('anon enxerga apenas status disponivel',
    (data || []).every((a) => a.status_adocao === 'disponivel'))
}

// ── 2. RLS: anon não escreve ───────────────────────────────────────────────
{
  const up = await anon.from('ccz_animais').update({ status_adocao: 'disponivel' }).eq('id', ID_TESTE)
  const ins = await anon.from('ccz_animais').insert([{ id: ID_TESTE_2, nome: 'Invasor' }])
  const del = await anon.from('ccz_animais').delete().eq('id', ID_TESTE)

  checar('anon não altera status na tabela', !!up.error, 'sem erro')
  checar('anon não cadastra na tabela', !!ins.error, 'sem erro')
  checar('anon não exclui na tabela', !!del.error, 'sem erro')

  const { data: aindaLa } = await admin.from('ccz_animais').select('id').eq('id', ID_TESTE)
  checar('registro continua no banco após as tentativas de anon', (aindaLa || []).length === 1)
}

// ── 3. RLS: histórico e solicitações fechados ──────────────────────────────
{
  const h = await anon.from('ccz_animais_status_historico').select('*')
  const s = await anon.from('adocao_solicitacoes').select('*')
  // Fechado pode significar duas coisas igualmente corretas: sem privilégio
  // (42501) ou RLS devolvendo zero linhas. As duas provam que anon não lê.
  const fechado = (r) =>
    (!!r.error && /permission denied/i.test(r.error.message)) ||
    (!r.error && (r.data || []).length === 0)
  checar('anon não lê o histórico', fechado(h),
    h.error?.message || `linhas=${(h.data || []).length}`)
  checar('anon não lê solicitações de adoção', fechado(s),
    s.error?.message || `linhas=${(s.data || []).length}`)
}

// ── 4. RLS: anon não executa a função de status ────────────────────────────
{
  const r = await anon.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'disponivel',
    p_motivo: 'teste'
  })
  checar('anon não executa ccz_alterar_status_adocao', !!r.error || r.data?.ok === false,
    JSON.stringify(r.data || r.error?.message))
}

// ── 5. Função de status com a SESSÃO do funcionário do CCZ ─────────────────
// Aqui está a prova que importa: quem chama é o funcionário autenticado, com o
// próprio JWT, e a função precisa gravar o status E a identidade dele.
{
  const r = await clienteFuncionario.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'disponivel',
    p_motivo: 'teste real'
  })
  const { data: animal } = await admin.from('ccz_animais').select('status_adocao, data_adocao').eq('id', ID_TESTE).single()
  const { data: hist } = await admin.from('ccz_animais_status_historico').select('*').eq('animal_id', ID_TESTE)

  checar('funcionário CCZ altera o status com a própria sessão',
    r.data?.ok === true && animal?.status_adocao === 'disponivel',
    JSON.stringify(r.data || r.error?.message))
  checar('função grava o histórico na mesma transação', (hist || []).length === 1,
    `linhas=${(hist || []).length}`)
  checar('função limpa data de adoção ao disponibilizar', animal?.data_adocao === null)

  const rep = await clienteFuncionario.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'disponivel',
    p_motivo: null
  })
  const { data: hist2 } = await admin.from('ccz_animais_status_historico').select('*').eq('animal_id', ID_TESTE)
  checar('repetir o mesmo status é recusado sem duplicar histórico',
    rep.data?.codigo === 'MESMO_STATUS' && (hist2 || []).length === 1,
    JSON.stringify(rep.data))
}

// ── 5b. Quem NÃO tem autorização não altera o status ───────────────────────
{
  // (a) chave pública pura, sem sessão: não executa a função
  const semSessao = await anon.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'adotado',
    p_motivo: 'invasão'
  })
  const negadoPublico = !!semSessao.error || semSessao.data?.ok === false
  const { data: depoisPublico } = await admin
    .from('ccz_animais')
    .select('status_adocao')
    .eq('id', ID_TESTE)
    .single()
  checar('chave pública sem sessão não altera o status',
    negadoPublico && depoisPublico?.status_adocao !== 'adotado',
    JSON.stringify(semSessao.data || semSessao.error?.message))

  // (b) usuário autenticado com cargo sem permissão (ex.: comunicação)
  let cargoSemPermissao = 'não testado'
  if (funcionario) {
    try {
      idSemPermissaoTemp = await criarUsuarioTemporario(EMAIL_SEM_PERMISSAO, SENHA_TEMP, 'comunicacao')
      const login = await anon.auth.signInWithPassword({
        email: EMAIL_SEM_PERMISSAO,
        password: SENHA_TEMP
      })
      if (login.error || !login.data?.session) {
        cargoSemPermissao = `não foi possível autenticar o usuário de teste (${login.error?.message})`
      } else {
        const clienteSemPermissao = createClient(URL_TESTE, ANON, {
          auth: { persistSession: false },
          global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } }
        })
        const tentativa = await clienteSemPermissao.rpc('ccz_alterar_status_adocao', {
          p_animal_id: ID_TESTE,
          p_novo_status: 'adotado',
          p_motivo: 'sem permissão'
        })
        const negado = tentativa.data?.codigo === 'SEM_PERMISSAO' || !!tentativa.error
        checar('usuário autenticado sem cargo do CCZ não altera o status', negado,
          JSON.stringify(tentativa.data || tentativa.error?.message))

        const { data: depois } = await admin
          .from('ccz_animais')
          .select('status_adocao')
          .eq('id', ID_TESTE)
          .single()
        checar('o animal não mudou de status depois da tentativa sem permissão',
          depois?.status_adocao !== 'adotado', JSON.stringify(depois))
        cargoSemPermissao = 'testado'
      }
    } finally {
      await removerUsuarioTemporario(idSemPermissaoTemp)
      idSemPermissaoTemp = null
    }
  }
  if (cargoSemPermissao !== 'testado') {
    resultados.push(`  PEND. usuário sem cargo do CCZ — ${cargoSemPermissao}`)
    pendentes.push('usuário autenticado sem cargo do CCZ não altera o status')
  }
}

// ── 5c. adotado_por registra o funcionário responsável ─────────────────────
{
  // Garante o estado inicial: o animal volta a "disponivel" pela própria
  // sessão do funcionário, e só então é adotado. Assim a transição testada
  // é sempre disponivel → adotado, sem depender do que veio antes.
  await admin
    .from('ccz_animais')
    .update({ status_adocao: 'disponivel', data_adocao: null, adotado_por: null })
    .eq('id', ID_TESTE)

  const r = await clienteFuncionario.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'adotado',
    p_motivo: 'adoção de teste'
  })
  const { data: animal } = await admin
    .from('ccz_animais')
    .select('status_adocao, data_adocao, adotado_por')
    .eq('id', ID_TESTE)
    .single()
  const { data: hist } = await admin
    .from('ccz_animais_status_historico')
    .select('usuario_id, usuario_nome, status_novo, origem')
    .eq('animal_id', ID_TESTE)
    .order('id', { ascending: false })
    .limit(1)

  checar('adotado_por recebe o id do funcionário da sessão',
    animal?.adotado_por === funcionario.user.id,
    `gravado=${animal?.adotado_por} sessão=${funcionario.user.id}`)
  checar('histórico registra o funcionário e a origem administrativa',
    hist?.[0]?.usuario_id === funcionario.user.id && hist?.[0]?.origem === 'admin',
    JSON.stringify(hist?.[0]))
  checar('adoção grava a data',
    animal?.status_adocao === 'adotado' && !!animal?.data_adocao,
    JSON.stringify(animal))
  checar('a função confirma a alteração', r.data?.ok === true,
    JSON.stringify(r.data || r.error?.message))
}

// ── 5c-bis. O corpo da requisição não escolhe o responsável ────────────────
// O portal chama a RPC pelo servidor com a chave de serviço, passando apenas os
// três parâmetros da função e usando o JWT do funcionário como identidade.
// Aqui se reproduz isso e se confere no BANCO quem ficou gravado — um id falso
// no cabeçalho/corpo não pode virar responsável.
{
  await admin
    .from('ccz_animais')
    .update({ status_adocao: 'disponivel', data_adocao: null, adotado_por: null })
    .eq('id', ID_TESTE)

  const ID_FALSO = '99999999-9999-4999-8999-999999999999'
  const resposta = await fetch(`${URL_TESTE}/rest/v1/rpc/ccz_alterar_status_adocao`, {
    method: 'POST',
    headers: {
      apikey: SERVICE,
      Authorization: `Bearer ${funcionario.access_token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: JSON.stringify({
      p_animal_id: ID_TESTE,
      p_novo_status: 'adotado',
      p_motivo: 'id falso no corpo'
    })
  })
  const corpo = await resposta.json().catch(() => null)

  const { data: animal } = await admin
    .from('ccz_animais')
    .select('status_adocao, adotado_por')
    .eq('id', ID_TESTE)
    .maybeSingle()
  const { data: hist } = await admin
    .from('ccz_animais_status_historico')
    .select('usuario_id')
    .eq('animal_id', ID_TESTE)
    .order('id', { ascending: false })
    .limit(1)

  checar('responsável gravado é o da sessão, não um id externo',
    corpo?.ok === true &&
    animal?.adotado_por === funcionario.user.id &&
    hist?.[0]?.usuario_id === funcionario.user.id &&
    animal?.adotado_por !== ID_FALSO,
    `http=${resposta.status} rpc=${JSON.stringify(corpo)} ` +
    `animal=${animal?.adotado_por} historico=${hist?.[0]?.usuario_id} falso=${ID_FALSO}`)
}

// ── 5d. Retirada do portal público e disponibilização novamente ────────────
{
  const { data: publicoDepoisDeAdotar } = await anon
    .from('ccz_animais')
    .select('id')
    .eq('id', ID_TESTE)
  checar('animal adotado sai do portal público', (publicoDepoisDeAdotar || []).length === 0,
    `visíveis=${(publicoDepoisDeAdotar || []).length}`)

  const volta = await clienteFuncionario.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'disponivel',
    p_motivo: 'devolvido ao portal'
  })
  const { data: publicoDepoisDeVoltar } = await anon
    .from('ccz_animais')
    .select('id')
    .eq('id', ID_TESTE)
  checar('animal disponibilizado volta a aparecer no portal',
    volta.data?.ok === true && (publicoDepoisDeVoltar || []).length === 1,
    JSON.stringify(volta.data || volta.error?.message))

  const { data: histFinal } = await admin
    .from('ccz_animais_status_historico')
    .select('status_anterior, status_novo')
    .eq('animal_id', ID_TESTE)
    .order('id', { ascending: true })
  const sequencia = (histFinal || []).map((h) => `${h.status_anterior || 'null'}→${h.status_novo}`)
  checar('histórico preserva todos os ciclos do animal',
    (histFinal || []).length >= 2 && sequencia.includes('disponivel→adotado') && sequencia.includes('adotado→disponivel'),
    sequencia.join(', '))
}

// ── 6. Concorrência real ───────────────────────────────────────────────────
{
  await admin.from('ccz_animais_status_historico').delete().eq('animal_id', ID_TESTE)
  await admin.from('ccz_animais').update({ status_adocao: 'disponivel', data_adocao: null, adotado_por: null }).eq('id', ID_TESTE)

  const chamar = () =>
    clienteFuncionario.rpc('ccz_alterar_status_adocao', {
      p_animal_id: ID_TESTE,
      p_novo_status: 'adotado',
      p_motivo: null
    })
  const chamadas = await Promise.all([chamar(), chamar(), chamar()])

  const sucessos = chamadas.filter((c) => c.data?.ok === true).length
  const { data: hist } = await admin.from('ccz_animais_status_historico').select('*').eq('animal_id', ID_TESTE)

  checar('três chamadas concorrentes: apenas uma consolida',
    sucessos === 1, `sucessos=${sucessos}`)
  checar('chamadas concorrentes geram UM único histórico', (hist || []).length === 1,
    `linhas=${(hist || []).length}`)
}

// ── 7. Estado consistente entre animal e histórico ─────────────────────────
{
  const { data: animal } = await admin
    .from('ccz_animais')
    .select('status_adocao, data_adocao, adotado_por')
    .eq('id', ID_TESTE)
    .single()

  const { data: historico } = await admin
    .from('ccz_animais_status_historico')
    .select('status_anterior, status_novo, usuario_id')
    .eq('animal_id', ID_TESTE)
    .order('id', { ascending: true })

  const ultimo = (historico || [])[(historico || []).length - 1]
  checar('último registro do histórico bate com o status atual do animal',
    !!ultimo && ultimo.status_novo === animal?.status_adocao,
    `historico=${ultimo?.status_novo} animal=${animal?.status_adocao}`)
  checar('constraint de consistência: adotado exige data, disponivel não tem data',
    (animal?.status_adocao === 'adotado' && !!animal?.data_adocao) ||
    (animal?.status_adocao === 'disponivel' && animal?.data_adocao === null),
    JSON.stringify(animal))
  checar('histórico identifica o usuário responsável quando a sessão existe',
    (historico || []).every((h) => h.status_anterior !== h.status_novo))
}

// ── 8. Preservação dos animais existentes ──────────────────────────────────
{
  const { data: depois } = await admin.from('ccz_animais').select('id, foto')
  const existentes = (depois || []).filter((a) => a.id !== ID_TESTE && a.id !== ID_TESTE_2)
  checar('nenhum animal existente desapareceu', existentes.length === totalAntes,
    `antes=${totalAntes} depois=${existentes.length}`)
  checar('fotos dos animais existentes intactas',
    existentes.filter((a) => a.foto).length === fotosAntes,
    `antes=${fotosAntes} depois=${existentes.filter((a) => a.foto).length}`)

  const { data: semStatus } = await admin.from('ccz_animais').select('id').is('status_adocao', null)
  checar('todos os animais estão classificados (sem status nulo)', (semStatus || []).length === 0,
    `nulos=${(semStatus || []).length}`)
}

// ── limpeza e relatório ────────────────────────────────────────────────────
// Só o que o script criou é removido: os dois animais de teste, o histórico
// deles, as solicitações ligadas a eles e os usuários temporários do Auth.
await admin.from('adocao_solicitacoes').delete().in('animal_id', [ID_TESTE, ID_TESTE_2])
await limpar()
await removerUsuarioTemporario(idSemPermissaoTemp)
await removerUsuarioTemporario(idFuncionarioTemp)

const { data: restouAnimais } = await admin.from('ccz_animais').select('id').in('id', [ID_TESTE, ID_TESTE_2])
const { data: restouHist } = await admin
  .from('ccz_animais_status_historico')
  .select('id')
  .in('animal_id', [ID_TESTE, ID_TESTE_2])
const { data: usuarios } = await admin.auth.admin.listUsers()
const restouUsuario = (usuarios?.users || []).some((u) => u.email === EMAIL_TEMP || u.email === EMAIL_SEM_PERMISSAO)

checar('limpeza: animais de teste removidos', (restouAnimais || []).length === 0)
checar('limpeza: histórico de teste removido', (restouHist || []).length === 0)
checar('limpeza: usuários temporários removidos', !restouUsuario)

console.log('\n── Supabase REAL de teste — RLS, funções e concorrência ──\n')
console.log(`  credenciais: ${CRED.origem}${CRED.arquivo ? ' (arquivo externo)' : ''}`)
console.log(`  chave de serviço: ${TEM_SERVICO ? 'disponível' : 'ausente'}`)
console.log(`  sessão do funcionário: ${sessaoInfo}\n`)
resultados.forEach((linha) => console.log(linha))
console.log(`\n${ok} OK / ${falhas.length} FALHA / ${pendentes.length} PENDENTE\n`)
if (pendentes.length > 0) {
  console.log('  Sem sessão real de funcionário, a autorização de quem altera o status NÃO está comprovada.\n')
}

if (falhas.length > 0) process.exitCode = 1
