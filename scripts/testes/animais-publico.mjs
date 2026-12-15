/**
 * Regressão da rota pública /api/animais com a chave pública (anon).
 *
 * A migração revogou o SELECT de status_adocao para anon (grant por coluna).
 * A rota não pode filtrar por essa coluna com a chave pública: o filtro é
 * feito no servidor. Este teste prepara 3 animais de teste (2 disponíveis,
 * 1 adotado) e confere a listagem pública.
 */
import { carregarCredenciaisTeste } from './_env-supabase.mjs'
import { createClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'

const novoId = () => randomUUID()

const CRED = carregarCredenciaisTeste()
const admin = createClient(CRED.url, CRED.service, { auth: { persistSession: false } })
const pub = createClient(CRED.url, CRED.anon, { auth: { persistSession: false } })
const CAMPOS = 'id, id_animal, nome, especie, sexo, filhote, descricao, foto, created_at'
const sufixo = randomUUID().slice(0, 6)

let ok = 0, falha = 0
function checar(nome, esperado, obtido, passou) {
  if (passou) ok++; else falha++
  console.log(`${passou ? 'OK   ' : 'FALHA'} | ${nome} | esperado ${esperado} | obtido ${obtido}`)
}

const criados = []
try {
  for (const [n, st] of [['A', 'disponivel'], ['B', 'disponivel'], ['C', 'adotado']]) {
    const id = novoId()
    const { error } = await admin.from('ccz_animais').insert([{
      id, id_animal: `TESTE-${sufixo}-${n}`, nome: `Teste ${n}`, especie: 'Cachorro',
      sexo: 'macho', filhote: false, descricao: 'teste', foto: '', status_adocao: st,
      // a constraint exige data de adoção quando o status é 'adotado'
      data_adocao: st === 'adotado' ? new Date().toISOString() : null
    }])
    if (error) throw new Error(error.message)
    criados.push({ id, st })
  }

  // 1) lista explícita funciona com a chave pública
  const r1 = await pub.from('ccz_animais').select(CAMPOS).limit(50)
  checar('anon lê as colunas públicas', 'sem erro', r1.error ? r1.error.message : `${r1.data.length} linhas`, !r1.error)

  // 2) filtrar por status_adocao com anon é recusado (por isso o filtro é no servidor)
  const r2 = await pub.from('ccz_animais').select(CAMPOS).eq('status_adocao', 'disponivel')
  checar('anon não filtra por status_adocao', 'permission denied',
    r2.error ? 'permission denied' : 'permitido', Boolean(r2.error))

  // 3) select * com anon é recusado
  const r3 = await pub.from('ccz_animais').select('*').limit(1)
  checar('anon não lê colunas internas', 'permission denied',
    r3.error ? 'permission denied' : 'permitido', Boolean(r3.error))

  // 4) a lista pública não traz as colunas internas
  const linha = (r1.data || []).find((a) => a.id === criados[0].id)
  checar('lista pública sem campos internos', 'sem status_adocao',
    linha && 'status_adocao' in linha ? 'tem status_adocao' : 'sem status_adocao',
    Boolean(linha) && !('status_adocao' in linha))
} catch (erro) {
  console.error('\nERRO NA BATERIA:', erro.message)
  falha++
} finally {
  for (const c of criados) await admin.from('ccz_animais').delete().eq('id', c.id)
  const { data: sobras } = await admin.from('ccz_animais').select('id').like('id_animal', `TESTE-${sufixo}%`)
  for (const s of sobras || []) await admin.from('ccz_animais').delete().eq('id', s.id)
  console.log(`\nLimpeza: ${criados.length} animais temporários, ${(sobras || []).length} sobras.`)
  console.log(`\nRESULTADO: ${ok} OK / ${falha} FALHA / ${ok + falha} testes`)
  process.exit(falha === 0 ? 0 : 1)
}
