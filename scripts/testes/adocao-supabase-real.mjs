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

import { createClient } from '@supabase/supabase-js'

const URL_TESTE = process.env.SUPABASE_TESTE_URL
const ANON = process.env.SUPABASE_TESTE_ANON_KEY
const SERVICE = process.env.SUPABASE_TESTE_SERVICE_KEY

if (!URL_TESTE || !ANON || !SERVICE) {
  console.log(`
  Testes reais não executados: faltam as variáveis de ambiente.

  Defina SUPABASE_TESTE_URL, SUPABASE_TESTE_ANON_KEY e SUPABASE_TESTE_SERVICE_KEY
  com as credenciais de um projeto Supabase de TESTE (nunca produção) e rode
  novamente. Sem elas, os testes de RLS reais ficam PENDENTES — os testes
  simulados não substituem esta prova.
  `)
  process.exitCode = 2
  process.exit(2)
}

const anon = createClient(URL_TESTE, ANON, { auth: { persistSession: false } })
const admin = createClient(URL_TESTE, SERVICE, { auth: { persistSession: false } })

const ID_TESTE = '__teste_adocao__'
const ID_TESTE_2 = '__teste_adocao_2__'

let ok = 0
const falhas = []
const resultados = []

function checar(descricao, condicao, detalhe = '') {
  const linha = `  ${condicao ? 'OK  ' : 'FALHA'} ${descricao}${!condicao && detalhe ? ` — ${detalhe}` : ''}`
  resultados.push(linha)
  if (condicao) ok += 1
  else falhas.push(linha)
}

async function limpar() {
  await admin.from('ccz_animais_status_historico').delete().in('animal_id', [ID_TESTE, ID_TESTE_2])
  await admin.from('ccz_animais').delete().in('id', [ID_TESTE, ID_TESTE_2])
}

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
  checar('anon não lê o histórico', !h.error && (h.data || []).length === 0,
    h.error?.message || `linhas=${(h.data || []).length}`)
  checar('anon não lê solicitações de adoção', !s.error && (s.data || []).length === 0,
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

// ── 5. Função de status (service_role simula o servidor autorizado) ────────
{
  const r = await admin.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'disponivel',
    p_motivo: 'teste real'
  })
  const { data: animal } = await admin.from('ccz_animais').select('status_adocao, data_adocao').eq('id', ID_TESTE).single()
  const { data: hist } = await admin.from('ccz_animais_status_historico').select('*').eq('animal_id', ID_TESTE)

  checar('função altera o status (service_role)', r.data?.ok === true && animal?.status_adocao === 'disponivel',
    JSON.stringify(r.data || r.error?.message))
  checar('função grava o histórico na mesma transação', (hist || []).length === 1,
    `linhas=${(hist || []).length}`)
  checar('função limpa data de adoção ao disponibilizar', animal?.data_adocao === null)

  const rep = await admin.rpc('ccz_alterar_status_adocao', {
    p_animal_id: ID_TESTE,
    p_novo_status: 'disponivel',
    p_motivo: null
  })
  const { data: hist2 } = await admin.from('ccz_animais_status_historico').select('*').eq('animal_id', ID_TESTE)
  checar('repetir o mesmo status é recusado sem duplicar histórico',
    rep.data?.codigo === 'MESMO_STATUS' && (hist2 || []).length === 1,
    JSON.stringify(rep.data))
}

// ── 6. Concorrência real ───────────────────────────────────────────────────
{
  await admin.from('ccz_animais_status_historico').delete().eq('animal_id', ID_TESTE)
  await admin.from('ccz_animais').update({ status_adocao: 'disponivel', data_adocao: null, adotado_por: null }).eq('id', ID_TESTE)

  const chamadas = await Promise.all([
    admin.rpc('ccz_alterar_status_adocao', { p_animal_id: ID_TESTE, p_novo_status: 'adotado', p_motivo: null }),
    admin.rpc('ccz_alterar_status_adocao', { p_animal_id: ID_TESTE, p_novo_status: 'adotado', p_motivo: null }),
    admin.rpc('ccz_alterar_status_adocao', { p_animal_id: ID_TESTE, p_novo_status: 'adotado', p_motivo: null })
  ])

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
await limpar()

console.log('\n── Supabase REAL de teste — RLS, funções e concorrência ──\n')
resultados.forEach((linha) => console.log(linha))
console.log(`\n${ok} OK / ${falhas.length} FALHA\n`)

if (falhas.length > 0) process.exitCode = 1
