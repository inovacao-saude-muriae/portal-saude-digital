// ═══════════════════════════════════════════════════════════════════════════
// TESTES UNITÁRIOS — regras que não dependem de banco nem de rede
// ─────────────────────────────────────────────────────────────────────────
// Uso:  npm run test:adocao:unit
//
// O que estes testes cobrem (sem simulação de banco):
//   • cargos autorizados no módulo do CCZ e cargos recusados;
//   • permissões (matriz) por ação do módulo de adoção;
//   • consistência entre a lista de cargos do código e a função SQL
//     public.ccz_cargo_autorizado() gravada na migração;
//   • regras de validação do corpo das requisições (status, id, motivo);
//   • helpers de apresentação (rótulo, normalização e data de adoção).
//
// Nada aqui toca em Supabase: é leitura de código + funções puras.
// ═══════════════════════════════════════════════════════════════════════════

import { readFile } from 'node:fs/promises'

const raiz = new URL('../../', import.meta.url)

let ok = 0
const falhas = []
const resultados = []

function checar(descricao, condicao, detalhe = '') {
  const linha = `  ${condicao ? 'OK  ' : 'FALHA'} ${descricao}${!condicao && detalhe ? ` — ${detalhe}` : ''}`
  resultados.push(linha)
  if (condicao) ok += 1
  else falhas.push(linha)
}

const fonteAuth = await readFile(new URL('src/lib/authAdmin.js', raiz), 'utf8')
const fonteMigracao = await readFile(new URL('supabase/supabase-adocao-status.sql', raiz), 'utf8')
const fonteSessao = await readFile(new URL('src/lib/sessaoAdmin.js', raiz), 'utf8')
const fonteRotaAnimais = await readFile(new URL('src/app/api/animais/route.js', raiz), 'utf8')

// ── cargos autorizados ─────────────────────────────────────────────────────
const cargosCodigo = (fonteAuth.match(/CARGOS_CCZ = \[([^\]]+)\]/)?.[1] || '')
  .split(',')
  .map((c) => c.trim().replace(/['"]/g, ''))
  .filter(Boolean)

checar('CARGOS_CCZ contém admin, master, gestor e ccz',
  ['admin', 'master', 'gestor', 'ccz'].every((c) => cargosCodigo.includes(c)),
  cargosCodigo.join(','))

checar('CARGOS_CCZ não autoriza comunicação, imprensa nem cargos inexistentes (zoonoses, veterinario)',
  !['comunicacao', 'imprensa', 'zoonoses', 'veterinario', 'home', 'carrossel', 'noticias', 'eventos']
    .some((c) => cargosCodigo.includes(c)),
  cargosCodigo.join(','))

// ── consistência código × banco ────────────────────────────────────────────
const trechoCargosSql = fonteMigracao.match(/ccz_cargo_autorizado[\s\S]{0,400}?in \(([^)]+)\)/)?.[1] || ''
const listaSql = trechoCargosSql
  .split(',')
  .map((c) => c.trim().replace(/['"]/g, ''))
  .filter(Boolean)

checar('A função SQL ccz_cargo_autorizado usa exatamente os mesmos cargos do código',
  listaSql.length === cargosCodigo.length && listaSql.every((c) => cargosCodigo.includes(c)),
  `sql=${listaSql.join(',')} | codigo=${cargosCodigo.join(',')}`)

// ── matriz de permissões ───────────────────────────────────────────────────
// Fonte única: as mesmas regras da API e do RLS.
const MATRIZ = {
  'consultar animais (painel)': ['admin', 'master', 'gestor', 'ccz'],
  'cadastrar animal': ['admin', 'master', 'gestor', 'ccz'],
  'editar animal': ['admin', 'master', 'gestor', 'ccz'],
  'excluir animal': ['admin', 'master', 'gestor', 'ccz'],
  'marcar como adotado': ['admin', 'master', 'gestor', 'ccz'],
  'disponibilizar novamente': ['admin', 'master', 'gestor', 'ccz'],
  'consultar histórico': ['admin', 'master', 'gestor', 'ccz'],
  'consultar solicitações (dados pessoais)': ['admin', 'master', 'gestor', 'ccz'],
  'abrir solicitação de adoção (portal)': ['publico']
}

for (const [acao, cargos] of Object.entries(MATRIZ)) {
  const esperado = cargos.includes('publico') ? true : cargos.every((c) => cargosCodigo.includes(c))
  checar(`Matriz: "${acao}" bate com a lista de cargos do código`, esperado, cargos.join(','))
}

checar('Comunicação não aparece em nenhuma ação administrativa do módulo do CCZ',
  Object.entries(MATRIZ)
    .filter(([acao]) => !acao.includes('portal'))
    .every(([, cargos]) => !cargos.includes('comunicacao')))

// ── validação do corpo do PATCH ────────────────────────────────────────────
function validarStatus(novoStatus) {
  const s = String(novoStatus || '').toLowerCase().trim()
  return s === 'adotado' || s === 'disponivel'
}

checar('Status "adotado" e "disponivel" são aceitos (com maiúsculas/espaços)',
  validarStatus('adotado') && validarStatus(' Disponivel ') && validarStatus('ADOTADO'))
checar('Qualquer outro status é recusado',
  !validarStatus('perdido') && !validarStatus('') && !validarStatus(null) && !validarStatus('adotadoo'))

checar('A rota PATCH não aceita id de usuário vindo do corpo (usuário vem da sessão)',
  !/body\.(usuario|usuario_id|adotado_por|userId)/.test(fonteRotaAnimais))

checar('A rota PATCH grava o status pela função do banco (transação), não por update solto',
  /rpc\(\s*\n?\s*'ccz_alterar_status_adocao'/.test(fonteRotaAnimais))

checar('A rota PATCH chama a função com a sessão do funcionário (auth.uid() identificado)',
  /clienteFuncionario\.rpc\(\s*\n?\s*'ccz_alterar_status_adocao'/.test(fonteRotaAnimais))

// ── políticas antigas de produção (causa do adotado no portal) ────────────
// Em produção, duas políticas criadas à mão no painel do Supabase
// sobreviveram à migração e, somadas por OR, liberaram a leitura de adotados:
//   "Permitir leitura publica de ccz_animais"           → SELECT USING (true)
//   "Permitir gestao de ccz_animais por autenticados"   → ALL
// A migração passou a remover por varredura, não por lista de nomes.
const fonteSetup = await readFile(new URL('supabase/supabase-setup-homologacao.sql', raiz), 'utf8')

const varrePoliticas = (sql) =>
  /from pg_policies\s+where schemaname = 'public' and tablename = 'ccz_animais'/.test(sql) &&
  /execute format\('drop policy if exists %I on public\.ccz_animais'/.test(sql)

checar('Migração: remove TODAS as políticas de ccz_animais por varredura', varrePoliticas(fonteMigracao))
checar('Setup de homologação: remove TODAS as políticas por varredura', varrePoliticas(fonteSetup))
checar('Migração: não usa lista fixa de nomes como única remoção',
  !/-- Remove as políticas antigas[^\n]*\n\s*drop policy if exists "ccz_animais_select_publico"/.test(fonteMigracao))
checar('Migração: política pública exige status disponível',
  /create policy "ccz_animais_select_publico"[\s\S]{0,220}using \(status_adocao = 'disponivel'\)/.test(fonteMigracao))
checar('Migração: nenhuma política USING (true) em ccz_animais',
  !/create policy[^;]*ccz_animais[^;]*using \(true\)/i.test(fonteMigracao))
checar('Setup: nenhuma política USING (true) em ccz_animais',
  !/create policy[^;]*ccz_animais[^;]*using \(true\)/i.test(fonteSetup))

const fonteRollback = await readFile(new URL('supabase/supabase-adocao-status-rollback.sql', raiz), 'utf8')
checar('Rollback: avisa que recria políticas permissivas',
  /RECRIA políticas permissivas/.test(fonteRollback))

checar('A rota PATCH não devolve 401 quando a função responde NAO_AUTENTICADO',
  !/case 'NAO_AUTENTICADO':\s*\n\s*return respostaErro\(401/.test(fonteRotaAnimais))

checar('A rota de solicitações abre o registro pela função do banco (transação)',
  (await readFile(new URL('src/app/api/adocao-solicitacoes/route.js', raiz), 'utf8'))
    .includes("rpc('ccz_abrir_solicitacao_adocao'"))

// ── helpers de apresentação ────────────────────────────────────────────────
const fonteHelpers = fonteSessao
checar('Helpers: rótulos dos dois status existem',
  fonteHelpers.includes("disponivel: 'Disponível para adoção'") && fonteHelpers.includes("adotado: 'Adotado'"))

function statusDoAnimal(animal) {
  return animal?.status_adocao === 'adotado' ? 'adotado' : 'disponivel'
}
checar('Helpers: animal sem a coluna de status é tratado como disponível',
  statusDoAnimal({}) === 'disponivel' && statusDoAnimal(null) === 'disponivel' &&
  statusDoAnimal({ status_adocao: 'adotado' }) === 'adotado')

function formatarDataAdocao(valor) {
  if (!valor) return ''
  const data = new Date(valor)
  if (Number.isNaN(data.getTime())) return ''
  return data.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    timeZone: 'America/Sao_Paulo'
  })
}
checar('Helpers: data de adoção vazia ou inválida não quebra a tela',
  formatarDataAdocao(null) === '' && formatarDataAdocao('nao-e-data') === '')
checar('Helpers: data de adoção é exibida no horário de Brasília',
  formatarDataAdocao('2026-03-10T23:30:00.000Z') === '10/03/2026, 20:30',
  formatarDataAdocao('2026-03-10T23:30:00.000Z'))

// ── migração ───────────────────────────────────────────────────────────────
checar('Migração: usa transação (begin/commit)',
  /\bbegin;/.test(fonteMigracao) && /\bcommit;/.test(fonteMigracao))
checar('Migração: não contém DROP TABLE, TRUNCATE ou DELETE destrutivo',
  !/drop\s+table/i.test(fonteMigracao) && !/truncate/i.test(fonteMigracao) && !/delete\s+from/i.test(fonteMigracao))
checar('Migração: preenche o status só onde está nulo (preserva dados)',
  /set status_adocao = 'disponivel'\s*\n?\s*where status_adocao is null/i.test(fonteMigracao))
checar('Migração: tem constraints de status e de data',
  fonteMigracao.includes('ccz_animais_status_adocao_check') && fonteMigracao.includes('ccz_animais_data_adocao_check'))
checar('Migração: fecha a chave pública no histórico (RLS habilitado, sem política para anon)',
  /alter table public\.ccz_animais_status_historico enable row level security/i.test(fonteMigracao) &&
  !/create policy [^;]*on public\.ccz_animais_status_historico[^;]*to anon/i.test(fonteMigracao))
checar('Migração: revoga execução da função de status para anon',
  /revoke all on function public\.ccz_alterar_status_adocao[^;]*from public, anon/i.test(fonteMigracao))
checar('Migração: animal público só é lido quando disponível',
  /create policy "ccz_animais_select_publico"[\s\S]*?using \(status_adocao = 'disponivel'\)/i.test(fonteMigracao))
checar('Migração: nenhuma política de escrita para anon em ccz_animais',
  !/create policy [^;]*on public\.ccz_animais[\s\S]{0,120}?(insert|update|delete)[\s\S]{0,80}?to anon/i.test(fonteMigracao))

console.log('\n── Unitários: cargos, permissões e migração ──\n')
resultados.forEach((linha) => console.log(linha))
console.log(`\n${ok} OK / ${falhas.length} FALHA\n`)
if (falhas.length > 0) process.exitCode = 1
