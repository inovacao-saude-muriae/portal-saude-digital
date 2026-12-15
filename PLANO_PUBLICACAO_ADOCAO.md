# Plano de publicação — "Marcar como adotado" (CCZ)

Documento operacional para levar ao ambiente oficial **apenas** a funcionalidade de adoção.
Complementa `RELATORIO_HOMOLOGACAO_ADOCAO.md` (homologação) e `MATRIZ_PERMISSOES.md` (permissões).

> **Nada aqui foi executado.** Nenhum push, nenhuma migração em produção, nenhum deploy.

---

## 0. Pré-requisitos: em projeto NOVO, as tabelas base vêm primeiro

A migração de status altera `public.ccz_animais` e lê `public.profiles`. Em um projeto Supabase vazio, nada disso existe. Ordem correta:

| # | O que fazer | Por quê |
|---|---|---|
| 0.1 | Rodar `supabase/supabase-tabelas-policies.sql` | Cria as tabelas base do portal. **Ele não cria `ccz_animais`**: a definição mínima está no comentário dele (bloco *CCZ_ANIMAIS*), copie e execute antes. |
| 0.2 | Rodar `supabase/supabase-ccz-id-animal.sql` | Garante a coluna `id_animal` na tabela de animais. |
| 0.3 | Confirmar que `public.profiles` existe (`id uuid`, `cargo text`) | É lida pelas funções de cargo. |
| 0.4 | Rodar `supabase/supabase-adocao-status.sql` | Migração principal. Ela **para com erro claro** se `ccz_animais` ou `profiles` faltarem. |
| 0.5 | Rodar `supabase/testes/rls-funcoes.sql` | 40 verificações de RLS/funções (roda em `BEGIN…ROLLBACK`). |

A migração também **cria** `adocao_solicitacoes` (e o índice) se a tabela não existir, e cria `auth.uid()` de teste quando rodada fora do Supabase — em projeto Supabase esse passo é ignorado.
Se `supabase-tabelas-policies.sql` ou `supabase-adocao-solicitacoes.sql` forem executados **depois** da migração, eles apenas removem políticas públicas antigas: não recriam permissão permissiva em `ccz_animais` nem em `adocao_solicitacoes`.

---

## 1. Projeto Supabase de TESTE — passo a passo

### 1.1 Criar o projeto
1. Acesse `https://supabase.com/dashboard` com a conta da organização.
2. **New project** → organização `inovacao-saude-muriae` (a mesma do projeto oficial) ou pessoal.
3. Nome: `portal-saude-digital-teste` · Região: **South America (São Paulo)** · Senha do banco: gere e guarde no gerenciador de senhas.
4. Plano: **Free** é suficiente para a validação (o projeto pode ser pausado depois).

### 1.2 Onde obter cada variável
**Dashboard → Project Settings → API**

| Variável | Onde exatamente | Observação |
|---|---|---|
| `SUPABASE_TESTE_URL` | *Project URL*, no topo da página (ex.: `https://abcdefgh.supabase.co`) | é pública |
| `SUPABASE_TESTE_ANON_KEY` | *Project API keys* → chave **`anon` / `public`** | pública, respeita a RLS |
| `SUPABASE_TESTE_SERVICE_KEY` | *Project API keys* → chave **`service_role`** (clique em *Reveal*) | **secreta**: ignora a RLS |

Projetos novos mostram também a chave `publishable` (`sb_publishable_...`), que substitui a `anon`; qualquer uma das duas serve para `SUPABASE_TESTE_ANON_KEY`.

### 1.3 Como configurar sem expor credenciais
- **Nunca** cole as chaves em arquivo versionado, no chat, em print ou em issue.
- Use um arquivo **fora do repositório** ou um `.env` local ignorado pelo git:
  - opção recomendada: `C:/Users/<voce>/.portal-saude-teste.env` (fora da pasta do projeto);
  - alternativa: `.env.teste.local` dentro do projeto — já coberto por `.env*` no `.gitignore`.
- Formato do arquivo:
  ```
  SUPABASE_TESTE_URL=https://SEU-PROJETO.supabase.co
  SUPABASE_TESTE_ANON_KEY=...
  SUPABASE_TESTE_SERVICE_KEY=...
  ```
- Antes de rodar, carregue no terminal (bash):
  ```bash
  set -a; . /c/Users/<voce>/.portal-saude-teste.env; set +a
  ```
  No PowerShell:
  ```powershell
  Get-Content "$env:USERPROFILE\.portal-saude-teste.env" | ForEach-Object {
    if ($_ -match '^\s*([^#=]+)=(.*)$') { Set-Item "env:$($matches[1].Trim())" $matches[2].Trim() }
  }
  ```
- O script `scripts/testes/adocao-supabase-real.mjs` **se recusa a rodar** sem as três variáveis e **não imprime** nenhuma credencial.
- Confirme que a chave usada é de teste: no Dashboard, o *Project URL* precisa ser diferente do de produção.

---

## 2. SQL a executar no ambiente de teste (ordem exata)

Execute no **SQL Editor** do projeto de teste, um arquivo por vez, na ordem:

| # | Arquivo | Obrigatório? | O que faz |
|---|---|---|---|
| 1 | `supabase/supabase-tabelas-policies.sql` | **Sim, em projeto novo** | Cria as tabelas base do portal e define as políticas das demais tabelas. Não cria `ccz_animais` (definição no comentário do arquivo). |
| 2 | `supabase/supabase-ccz-id-animal.sql` | Recomendado | Garante `ccz_animais.id_animal`. |
| 3 | `supabase/supabase-adocao-solicitacoes.sql` | Opcional | Cria `adocao_solicitacoes`; a migração também cria se faltar. |
| 4 | `supabase/supabase-adocao-status.sql` | **Sim** | Migração principal: colunas de status, histórico, funções atômicas, RLS nova e grants por coluna. Idempotente e com verificação de pré-requisitos. |
| 5 | `supabase/testes/rls-funcoes.sql` | Opcional, recomendado | 40 verificações de RLS/funções. Roda em `BEGIN … ROLLBACK`: não deixa resíduo. |

> **Atenção à ordem:** a migração de status é sempre a **última** dos arquivos de estrutura. Ela substitui as políticas de `ccz_animais` e `adocao_solicitacoes`. Se os arquivos 1–3 forem rodados depois dela, apenas removem políticas públicas remanescentes: os `CREATE POLICY ... USING (true)` de `ccz_animais` e `adocao_solicitacoes` foram comentados/removidos de propósito.

### 2.1 Conferência após a migração (seção 7 do arquivo 1)
```sql
select status_adocao, count(*) from public.ccz_animais group by 1;
select count(*) from public.ccz_animais where status_adocao is null;          -- esperado: 0
select origem, count(*) from public.ccz_animais_status_historico group by 1;
select tablename, policyname, cmd, roles from pg_policies
 where tablename in ('ccz_animais','ccz_animais_status_historico','adocao_solicitacoes')
 order by 1,2;
```

### 2.2 Rodar os testes reais
```bash
npm run test:adocao:real
```
Esperado: todas as verificações OK, e nenhum registro `__teste__` sobrando (o script apaga o que criou).

---

## 3. Arquivos que devem ir ao GitHub

### 3.1 Código e estrutura (entram no commit)
```
M  package.json                                   (scripts test:adocao*)
M  .gitignore                                     (!.env.example)
M  src/app/admin/adocao/page.js
M  src/app/admin/adocao/AdminAdocao.module.css
M  src/app/admin/adocao-solicitacoes/page.js
M  src/app/adocao/page.js
M  src/app/busca/page.js
M  src/app/api/animais/route.js
M  src/app/api/adocao-solicitacoes/route.js
M  supabase/supabase-tabelas-policies.sql         (políticas públicas comentadas)
M  supabase/supabase-adocao-solicitacoes.sql      (políticas públicas removidas)
A  src/lib/authAdmin.js
A  src/lib/sessaoAdmin.js
A  supabase/supabase-adocao-status.sql
A  supabase/supabase-adocao-status-rollback.sql
A  supabase/testes/rls-funcoes.sql
A  .env.example
A  scripts/testes/_base-adocao.mjs
A  scripts/testes/adocao-status.mjs
A  scripts/testes/adocao-unitarios.mjs
A  scripts/testes/adocao-seguranca.mjs
A  scripts/testes/adocao-supabase-real.mjs
```

### 3.2 Documentação (opcional, recomendado)
```
A  MATRIZ_PERMISSOES.md
A  ENTREGA_ADOCAO_STATUS.md
A  RELATORIO_ENTREGA_ADOCAO.md
A  RELATORIO_HOMOLOGACAO_ADOCAO.md
A  STATUS_ADOCAO_ANIMAIS.md
A  docs/homologacao/*.png + resultado.json   (evidências da homologação)
```

### 3.3 **Não** entram no commit
```
banco-local/            (PostgreSQL local de homologação)
scripts/homolog/        (mock do Supabase, capturas, debug)
.env.local, .env.teste.local e qualquer .env real
```

---

## 4. Garantia de que homologação não chega a produção

| Item | Por que não interfere |
|---|---|
| `scripts/homolog/mock-supabase.mjs` | Só roda quando alguém executa o arquivo manualmente (`node scripts/homolog/mock-supabase.mjs`). Não é importado por nenhum arquivo de `src/`, não está em `package.json` e não é chamado no build. |
| Credenciais fictícias (`caio.ccz`, `homolog-anon-key`, `homolog-service-key`) | Existem **somente** dentro de `scripts/homolog/` e do `.env.local` (ignorado pelo git). `grep` no `src/` não encontra nenhuma delas. |
| Capturas de tela | `docs/homologacao/` — arquivos estáticos PNG/JSON, fora de `public/`, não servidos pelo Next. |
| `banco-local/` | Scripts de PostgreSQL em Docker, executados só por comando manual. |
| Testes simulados (`test:adocao`, `:unit`, `:seguranca`) | Usam um cliente Supabase **em memória** com *loader hook*; não abrem conexão de rede e não leem `.env`. |
| Testes reais (`test:adocao:real`) | Só rodam com `SUPABASE_TESTE_*` definidas; não usam as variáveis de produção. |
| `.env.example` | Contém apenas **nomes** de variáveis, sem valores. |
| Build de produção | `npm run build` compila só `src/` + `public/`; nenhum script de homologação entra no bundle. |

Verificação sugerida antes do push:
```bash
grep -rn "homolog\|caio.ccz\|homolog-service-key" src/ public/ next.config.* 2>/dev/null   # esperado: nenhum resultado
git status --short | grep -E "banco-local|scripts/homolog|\.env\.local"                     # esperado: nenhum resultado no commit
```

---

## 5. Revisão do diff final — nada fora do módulo de adoção

`git diff --stat` dos arquivos já versionados:

| Arquivo | +/− | Está no escopo? |
|---|---|---|
| `src/app/api/animais/route.js` | +291 / −… | **Sim** — é a rota do módulo de adoção |
| `src/app/api/adocao-solicitacoes/route.js` | ~165 linhas | **Sim** |
| `src/app/admin/adocao/page.js` | +345 | **Sim** |
| `src/app/admin/adocao/AdminAdocao.module.css` | +246 | **Sim** (estilos dos novos estados) |
| `src/app/admin/adocao-solicitacoes/page.js` | +23 | **Sim** (envia o token; lista de cargos reais) |
| `src/app/adocao/page.js` | +11 | **Sim** (não exibe adotados + `cache: no-store`) |
| `src/app/busca/page.js` | +7 | **Sim** (resultado de busca não exibe adotados) |
| `supabase/supabase-tabelas-policies.sql` | +20 / −4 | **Sim** (políticas públicas de `ccz_animais` comentadas) |
| `supabase/supabase-adocao-solicitacoes.sql` | +22 / −9 | **Sim** (políticas públicas removidas) |
| `package.json` | +6 / −1 | **Sim** (apenas scripts de teste) |
| `.gitignore` | +1 | **Sim** (`!.env.example`) |

**Nenhum outro arquivo do projeto foi tocado.** Não houve alteração em: autenticação geral (`admin/login`, `AuthContext`, `middleware`), `src/lib/supabase.js`, `src/lib/supabaseAdmin.js`, `src/lib/config.js`, layout, header, footer, demais módulos administrativos (notícias, eventos, carrossel, usuários, ouvidoria, transparência) ou rotas públicas fora de `/adocao` e `/busca`.

---

## 6. Backup do Supabase de produção (antes da migração)

1. **Backup automático:** Dashboard → *Database* → *Backups* → confirme que existe um backup recente e anote a data/hora. Plano Free pode não ter backup diário: nesse caso, faça o item 2.
2. **Cópia das tabelas afetadas em um schema PRIVADO** (SQL Editor, produção).
   `adocao_solicitacoes` guarda dados pessoais (nome, CPF, telefone, endereço): a cópia **não pode** ficar em `public`, onde um GRANT esquecido a deixaria legível pela API.
   ```sql
   create schema if not exists backup_privado;
   revoke all on schema backup_privado from public;
   revoke all on schema backup_privado from anon, authenticated;

   create table backup_privado.ccz_animais_20261214        as select * from public.ccz_animais;
   create table backup_privado.adocao_solicitacoes_20261214 as select * from public.adocao_solicitacoes;

   alter table backup_privado.ccz_animais_20261214         enable row level security;
   alter table backup_privado.adocao_solicitacoes_20261214 enable row level security;
   revoke all on backup_privado.ccz_animais_20261214         from public, anon, authenticated;
   revoke all on backup_privado.adocao_solicitacoes_20261214 from public, anon, authenticated;

   select count(*) from backup_privado.ccz_animais_20261214;
   select count(*) from backup_privado.adocao_solicitacoes_20261214;
   ```
   Anote os dois números: eles serão comparados depois da migração.
   O schema `backup_privado` **não** é exposto pela API do Supabase (*Project Settings → API → Exposed schemas*): só `public` (e `graphql_public`) aparecem lá. Não acrescente `backup_privado` à lista. A reversão do histórico também usa esse schema (`backup_privado.ccz_animais_status_historico`).
3. **Storage (fotos dos animais):** Dashboard → *Storage* → bucket das fotos → baixar a pasta. A migração não mexe no Storage, mas o backup garante a reversão completa.
4. **Export do schema** (opcional): *Database* → *Migrations* → baixar o dump antes da alteração.
5. Guarde as tabelas `backup_*` por pelo menos 30 dias; remova depois manualmente.

---

## 7. Compatibilidade entre a versão publicada e a nova estrutura

A ordem é **migração → deploy do código**. Enquanto o código antigo está no ar com o banco novo, o portal continua funcionando com **uma** exceção, listada abaixo.

| Área | Versão publicada hoje | Efeito da migração | Compatível? |
|---|---|---|---|
| Portal público `/adocao` | lê `ccz_animais` pela API com `select` explícito | passa a receber só disponíveis | **Sim** |
| Busca `/busca` | consome `/api/animais` | idem | **Sim** |
| API `/api/animais` (servidor) | usa `service_role` (ignora RLS) | sem efeito | **Sim** |
| Painel `/admin/adocao` | grava animal **direto** pelo cliente Supabase com a chave `anon` | `anon` perde `INSERT/UPDATE/DELETE` → **cadastro/edição/exclusão pelo painel antigo deixam de funcionar** | **Não** durante a janela |
| Painel `/admin/adocao-solicitacoes` | lê solicitações direto com `anon` | `anon` perde o `SELECT` em `adocao_solicitacoes` → **a tela fica vazia** | **Não** durante a janela |
| Autenticação administrativa | Supabase Auth + `profiles.cargo` | inalterada; `ccz_usuario_autorizado()` lê o mesmo `profiles.cargo` | **Sim** |
| Consultas externas com `select *` como `anon` | funcionam hoje | passam a falhar por falta de privilégio de coluna | **Atenção** |
| Outros módulos (notícias, eventos, carrossel…) | políticas próprias | não foram alteradas | **Sim** |

**Consequência:** a janela entre a migração e o deploy precisa ser curta (idealmente < 10 min), e é por isso que a estratégia abaixo concentra tudo em um único momento.

**Mitigação da janela:** alternativa mais conservadora — publicar o código **antes** da migração. Nesse caso o código novo chama `ccz_alterar_status_adocao`, que ainda não existe, e o painel mostra erro ao marcar como adotado (o resto funciona). Não recomendado; o plano adotado é migração → deploy imediato.

---

## 8. Estratégia de publicação sem indisponibilidade

**O que fica no ar o tempo todo:** todas as páginas públicas do portal (home, secretaria, serviços, notícias, eventos, contatos, transparência, ouvidoria) e a página `/adocao`. A migração é aditiva e não bloqueia leitura; o deploy do Next na Vercel é atômico (build novo → troca de alias só quando o build passa).

**O que fica indisponível:** apenas o **cadastro/edição/exclusão de animais** e a **lista de solicitações** no painel do CCZ, durante a janela entre a migração e o deploy (~10 min).

**Janela recomendada:** fora do horário comercial do CCZ — 18h30–19h30 ou antes das 7h30, em dia útil. Evite segunda-feira de manhã e véspera de feriado.

**Sequência:**
1. **T−1 dia:** build de produção validado, testes reais no Supabase de teste concluídos, responsável avisado da janela.
2. **T−30 min:** backup completo (seção 6), contagens anotadas, `git log` conferido, `npm run build` local sem erros.
3. **T−0:** aplicar a migração em produção (SQL Editor, arquivo único, dentro da transação do próprio arquivo).
4. **T+2 min:** rodar as conferências da seção 2.1 em produção (contagens iguais às do backup).
5. **T+3 min:** deploy do código (push na branch de produção → build automático da Vercel).
6. **T+8 min:** build verde → validar o checklist da seção 10.
7. **Falhou algo?** Rollback da seção 6 do relatório de homologação (SQL de reversão + `git revert`).

**Se a migração falhar:** ela roda em `begin … commit`; qualquer erro desfaz tudo. Nenhum dado é perdido e nada precisa ser restaurado.

---

## 9. Comandos (para executar só depois da autorização)

### 9.1 Commit e push
```bash
cd workspace/portal-saude-digital
git status                                  # conferir o que entra
git add src/ supabase/ scripts/testes/ package.json .gitignore .env.example \
        MATRIZ_PERMISSOES.md ENTREGA_ADOCAO_STATUS.md RELATORIO_ENTREGA_ADOCAO.md \
        RELATORIO_HOMOLOGACAO_ADOCAO.md STATUS_ADOCAO_ANIMAIS.md docs/homologacao/
# NUNCA: git add banco-local/ scripts/homolog/ .env.local
git commit -m "feat(adocao): status de adoção com histórico atômico e RLS por cargo"
git push origin main
```

### 9.2 Migração em produção
Não há Supabase CLI instalada. Duas opções:
- **Recomendada:** Dashboard → *SQL Editor* → colar o conteúdo integral de `supabase/supabase-adocao-status.sql` → *Run*. Confira que terminou sem erro.
- Alternativa (se o CLI for instalado depois): `supabase link --project-ref <ref>` e `supabase db push`.

### 9.3 Deploy
- Se a Vercel estiver ligada à branch `main`: o push do item 9.1 já dispara o build; acompanhe em *Deployments* até *Ready*.
- Deploy manual (somente se necessário): `npx vercel --prod` na pasta do projeto.
- Variáveis na Vercel: *Settings* → *Environment Variables* → confirmar `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SITE_NAME` (Production e Preview).

### 9.4 Reversão
```bash
git revert <hash-do-commit>       # e push para disparar o build de volta
```
Depois, no SQL Editor: `supabase/supabase-adocao-status-rollback.sql` (preserva animais, fotos, solicitações e guarda o histórico em tabela de backup).

---

## 10. Checklist de validação após a publicação

**Portal público (navegador anônimo, sem login)**
- [ ] `/adocao` abre e lista os animais disponíveis (mesma quantidade de antes da migração, menos os já adotados).
- [ ] Nenhum animal com selo "Adotado" aparece no portal.
- [ ] Filtros por espécie/sexo e busca por nome continuam funcionando.
- [ ] O formulário de solicitação de adoção envia e retorna sucesso.
- [ ] `/busca` não exibe animais adotados.
- [ ] Console do navegador sem erro de permissão do Supabase.

**Painel do CCZ (login com cargo `ccz` e com cargo `admin`)**
- [ ] Login funciona e redireciona para `/admin`.
- [ ] `/admin/adocao` lista todos os animais com os contadores corretos (todos / disponíveis / adotados).
- [ ] Cadastrar um animal de teste funciona.
- [ ] "Marcar como adotado" pede confirmação, altera o status e mostra a data.
- [ ] Após recarregar, o status permanece "Adotado" e o animal continua no painel.
- [ ] O animal sai do portal público, inclusive após F5 em aba anônima.
- [ ] "Disponibilizar novamente" devolve o animal ao portal público.
- [ ] O histórico registra as duas alterações.
- [ ] Filtro "Adotados" mostra apenas os adotados.
- [ ] `/admin/adocao-solicitacoes` lista as solicitações e o botão de PDF funciona.
- [ ] Excluir o animal de teste e confirmar que ele sai da lista.

**Segurança**
- [ ] Login com cargo `comunicacao` em `/admin/adocao` → acesso negado.
- [ ] Requisição `PATCH /api/animais` sem token → 401.
- [ ] Requisição `PATCH /api/animais` com token de `comunicacao` → 403.
- [ ] `curl` com a chave `anon` em `ccz_animais?select=adotado_por` → erro de privilégio.
- [ ] `curl` com a chave `anon` em `adocao_solicitacoes` → lista vazia.

**Banco**
- [ ] Contagem de `ccz_animais` igual à do backup (menos o animal de teste removido).
- [ ] `select count(*) from public.ccz_animais where status_adocao is null;` = 0.
- [ ] `pg_policies` mostra as políticas `*_publico` (só SELECT) e `*_admin`.
- [ ] Nenhuma política com `USING (true)` em `ccz_animais` ou `adocao_solicitacoes`.

**Operação**
- [ ] Logs da Vercel sem erro 500 em `/api/animais` e `/api/adocao-solicitacoes`.
- [ ] Tabelas `backup_*` criadas e anotadas.
- [ ] Aviso ao CCZ de que o fluxo de adoção foi atualizado.

---

## 11. Pendências antes de pedir autorização

1. Criar o projeto Supabase de teste e rodar `supabase/testes/rls-funcoes.sql` + `npm run test:adocao:real`.
2. Confirmar se existem registros com cargo `master`/`gestor` em `profiles` de produção.
3. Confirmar que nenhum sistema externo consulta `ccz_animais` com `select *` usando a chave `anon`.
4. Definir data/hora da janela de publicação com o responsável do CCZ.
