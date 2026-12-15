/**
 * Regressão de RLS: políticas antigas criadas à mão no painel do Supabase.
 *
 * Causa comprovada em produção (dez/2026): duas políticas criadas fora das
 * migrações sobreviveram à lista fixa de DROP POLICY e, somadas por OR às
 * políticas homologadas, liberaram a leitura de animais adotados:
 *
 *   "Permitir leitura publica de ccz_animais"            SELECT USING (true)
 *   "Permitir gestao de ccz_animais por autenticados"    ALL
 *
 * Este teste reproduz exatamente esse estado e prova que a migração atual
 * (que remove por varredura em pg_policies) o corrige.
 *
 * Requer um PostgreSQL com as migrações aplicadas (por padrão, o container
 * local de homologação). NUNCA aponta para produção:
 *   PSQL_CONTAINER=ccz-homolog  PSQL_DB=setup_novo2  node rls-politicas-antigas.mjs
 */
import { execFileSync } from 'node:child_process'

const CONTAINER = process.env.PSQL_CONTAINER || 'ccz-homolog'
const DB = process.env.PSQL_DB || 'setup_novo2'
const ID_ADOTADO = '77777777-7777-7777-7777-777777777777'
const ID_DISPONIVEL = '88888888-8888-8888-8888-888888888888'

let ok = 0, falha = 0
const checar = (nome, esperado, obtido, passou) => {
  if (passou) ok++; else falha++
  console.log(`${passou ? 'OK   ' : 'FALHA'} | ${nome} | esperado ${esperado} | obtido ${obtido}`)
}

function sql(texto, { silencioso = true } = {}) {
  const saida = execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', DB, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-f', '-'],
    { input: texto, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
  return silencioso ? saida.trim() : saida
}

const migracao = execFileSync('node', ['-e', "process.stdout.write(require('fs').readFileSync('supabase/supabase-adocao-status.sql','utf8'))"], { encoding: 'utf8' })

// Estado de produção: políticas permissivas criadas à mão + um adotado
sql(`
  insert into public.ccz_animais (id, nome, especie, sexo, filhote, descricao, foto, status_adocao, data_adocao)
  values ('${ID_ADOTADO}', 'Adotado RLS teste', 'Cachorro', 'macho', false, 'teste', '', 'adotado', now()),
         ('${ID_DISPONIVEL}', 'Disponível RLS teste', 'Cachorro', 'macho', false, 'teste', '', 'disponivel', null)
  on conflict (id) do nothing;
  grant select (id, id_animal, nome, especie, sexo, filhote, descricao, foto, created_at, status_adocao)
    on public.ccz_animais to anon;
  create policy "Permitir leitura publica de ccz_animais"
    on public.ccz_animais for select to public using (true);
  create policy "Permitir gestao de ccz_animais por autenticados"
    on public.ccz_animais for all to authenticated using (true) with check (true);
`)

const contarComoAnon = (id) => Number(sql(`
  begin;
  set local role anon;
  select count(*) from public.ccz_animais where id = '${id}';
  rollback;
`).split('\n').filter((l) => /^\d+$/.test(l)).pop())

try {
  // 1. O cenário reproduz o defeito de produção
  checar('com as políticas antigas, anon LÊ o adotado', '1', contarComoAnon(ID_ADOTADO), contarComoAnon(ID_ADOTADO) === 1)

  const antes = sql(`select count(*) from pg_policies where schemaname='public' and tablename='ccz_animais'`)
  checar('políticas presentes antes da migração', '7', antes, antes === '7')

  // 2. A migração atual remove por varredura
  sql(migracao)

  const depois = sql(`select string_agg(policyname, ',' order by policyname) from pg_policies where schemaname='public' and tablename='ccz_animais'`)
  checar('políticas antigas removidas', 'nenhuma das duas',
    depois.includes('Permitir') ? 'ainda presentes' : 'nenhuma das duas', !depois.includes('Permitir'))
  checar('políticas homologadas recriadas', '5',
    String(depois.split(',').filter(Boolean).length), depois.split(',').filter(Boolean).length === 5)

  // 3. E o adotado deixa de ser legível pela chave pública
  checar('depois da migração, anon NÃO lê o adotado', '0', contarComoAnon(ID_ADOTADO), contarComoAnon(ID_ADOTADO) === 0)
  checar('depois da migração, anon lê o disponível', '1', contarComoAnon(ID_DISPONIVEL), contarComoAnon(ID_DISPONIVEL) === 1)

  // 4. Nenhum SQL do repositório recria política permissiva fora do rollback
  const fs = await import('node:fs')
  const arquivos = fs.readdirSync('supabase').filter((f) => f.endsWith('.sql') && !f.includes('rollback'))
  const suspeitos = arquivos.filter((f) => {
    const t = fs.readFileSync('supabase/' + f, 'utf8')
    return /create policy[^;]*ccz_animais[^;]*using \(true\)/i.test(t)
  })
  checar('nenhum SQL (fora do rollback) recria política USING (true)', 'nenhum', suspeitos.join(',') || 'nenhum', suspeitos.length === 0)
} finally {
  sql(`
    delete from public.ccz_animais where id in ('${ID_ADOTADO}', '${ID_DISPONIVEL}');
  `)
  console.log('\nLimpeza: animais de teste removidos.')
  console.log(`RESULTADO: ${ok} OK / ${falha} FALHA / ${ok + falha} testes`)
  process.exit(falha === 0 ? 0 : 1)
}
