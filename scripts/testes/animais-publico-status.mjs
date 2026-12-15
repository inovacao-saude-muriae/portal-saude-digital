/**
 * Regressão: o portal público só pode mostrar animais disponíveis.
 *
 * Dois níveis de garantia, e o teste cobre os dois:
 *   1. RLS (ccz_animais_select_publico): a chave pública não lê adotados;
 *   2. rota /api/animais (visita): filtra por status no servidor antes de
 *      devolver, inclusive no detalhe (?id=), e não expõe colunas internas.
 */
import { carregarCredenciaisTeste } from './_env-supabase.mjs'
import { createClient } from '@supabase/supabase-js'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'

const c = carregarCredenciaisTeste()
const admin = createClient(c.url, c.service, { auth: { persistSession: false } })
const pub = createClient(c.url, c.anon, { auth: { persistSession: false } })
const CAMPOS = 'id, id_animal, nome, especie, sexo, filhote, descricao, foto, created_at'
const sufixo = randomUUID().slice(0, 6)

let ok = 0, falha = 0
const checar = (nome, esperado, obtido, passou) => {
  if (passou) ok++; else falha++
  console.log(`${passou ? 'OK   ' : 'FALHA'} | ${nome} | esperado ${esperado} | obtido ${obtido}`)
}

const idDisp = randomUUID()
const idAdot = randomUUID()

await admin.from('ccz_animais').insert([
  { id: idDisp, id_animal: `T-D-${sufixo}`, nome: `Teste disponível ${sufixo}`, especie: 'Cachorro', sexo: 'macho', filhote: false, descricao: 'teste', foto: '', status_adocao: 'disponivel' },
  { id: idAdot, id_animal: `T-A-${sufixo}`, nome: `Teste adotado ${sufixo}`, especie: 'Cachorro', sexo: 'macho', filhote: false, descricao: 'teste', foto: '', status_adocao: 'adotado', data_adocao: new Date().toISOString() }
])

// O servidor é montado com as variáveis do projeto de teste
const antesEnv = fs.existsSync('.env.local') ? fs.readFileSync('.env.local') : ''
fs.writeFileSync('.env.local', [
  'NEXT_PUBLIC_SUPABASE_URL=' + c.url,
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' + c.anon,
  'SUPABASE_SERVICE_ROLE_KEY=' + c.service,
  'NEXT_PUBLIC_SITE_NAME=Teste', ''
].join('\n'))

const srv = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '3142'], { stdio: 'ignore' })
try {
  // ── RLS ────────────────────────────────────────────────────────────────
  const r1 = await pub.from('ccz_animais').select(CAMPOS).in('id', [idDisp, idAdot])
  const vistos = (r1.data || []).map((a) => a.id)
  checar('RLS: anon lê o disponível', 'sim', vistos.includes(idDisp) ? 'sim' : 'não', vistos.includes(idDisp))
  checar('RLS: anon não lê o adotado', 'não', vistos.includes(idAdot) ? 'sim' : 'não', !vistos.includes(idAdot))

  await new Promise((r) => setTimeout(r, 22000))
  const base = 'http://127.0.0.1:3142'

  // ── API pública: listagem ──────────────────────────────────────────────
  const l = await fetch(base + '/api/animais').then((r) => r.json())
  const ids = (l.animais || []).map((a) => a.id)
  checar('API: lista o disponível', 'sim', ids.includes(idDisp) ? 'sim' : 'não', ids.includes(idDisp))
  checar('API: não lista o adotado', 'não', ids.includes(idAdot) ? 'sim' : 'não', !ids.includes(idAdot))
  checar('API: nenhum adotado na lista', '0', (l.animais || []).filter((a) => a.status_adocao === 'adotado').length,
    (l.animais || []).every((a) => a.status_adocao !== 'adotado'))
  checar('API: sem colunas internas', 'sem adotado_por/status_alterado_em',
    ['adotado_por', 'status_alterado_em'].filter((k) => k in (l.animais?.[0] || {})).join(',') || 'sem',
    !('adotado_por' in (l.animais?.[0] || {})) && !('status_alterado_em' in (l.animais?.[0] || {})))

  // ── API pública: detalhe ───────────────────────────────────────────────
  const dDisp = await fetch(base + `/api/animais?id=${idDisp}`)
  const dAdot = await fetch(base + `/api/animais?id=${idAdot}`)
  checar('API detalhe: disponível responde', '200', dDisp.status, dDisp.status === 200)
  checar('API detalhe: adotado responde', '404', dAdot.status, dAdot.status === 404)

  // ── A busca pública usa a mesma lista e descarta adotados ──────────────
  const fonteBusca = fs.readFileSync('src/app/busca/page.js', 'utf8')
  checar('Busca pública filtra status', 'sim',
    /status_adocao \|\| 'disponivel'\) !== 'adotado'/.test(fonteBusca) ? 'sim' : 'não',
    /status_adocao \|\| 'disponivel'\) !== 'adotado'/.test(fonteBusca))

  // ── Administração continua vendo tudo ──────────────────────────────────
  const r2 = await admin.from('ccz_animais').select('id, status_adocao').in('id', [idDisp, idAdot])
  checar('Administração vê os dois', '2', r2.data?.length, r2.data?.length === 2)

  // ── Disponibilizar novamente devolve ao portal ─────────────────────────
  await admin.from('ccz_animais').update({ status_adocao: 'disponivel', data_adocao: null, adotado_por: null }).eq('id', idAdot)
  const l2 = await fetch(base + '/api/animais').then((r) => r.json())
  checar('Disponibilizado volta ao portal', 'sim',
    (l2.animais || []).some((a) => a.id === idAdot) ? 'sim' : 'não',
    (l2.animais || []).some((a) => a.id === idAdot))
} finally {
  srv.kill()
  fs.writeFileSync('.env.local', antesEnv)
  await admin.from('ccz_animais').delete().in('id', [idDisp, idAdot])
  const { data: sobras } = await admin.from('ccz_animais').select('id').like('id_animal', `T-%`)
  for (const s of sobras || []) await admin.from('ccz_animais').delete().eq('id', s.id)
  console.log(`\nLimpeza: animais de teste removidos (${(sobras || []).length} sobras).`)
  console.log(`RESULTADO: ${ok} OK / ${falha} FALHA / ${ok + falha} testes`)
  process.exit(falha === 0 ? 0 : 1)
}
