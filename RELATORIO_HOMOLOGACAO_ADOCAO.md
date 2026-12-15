# Relatório de homologação — "Marcar como adotado" (módulo de adoção CCZ)

**Escopo:** exclusivamente o módulo de adoção (`/admin/adocao`, `/admin/adocao-solicitacoes`, `/adocao`, `/busca`, `api/animais`, `api/adocao-solicitacoes`).
**Data:** 14/12/2026 (America/Sao_Paulo).
**Status:** homologado em ambiente local (PostgreSQL real em Docker + Supabase simulado para a tela).
**Não publicado, não aplicado em produção, nenhum deploy realizado.**

---

## 1. Ambiente verificado

| Item | Resultado |
|---|---|
| Variáveis usadas pelo código | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SITE_NAME` (lidas em `src/lib/config.js`, `supabase.js`, `supabaseAdmin.js`) |
| `.env.example` | criado apenas com **nomes** das variáveis, sem valores |
| `.gitignore` | `.env*` bloqueado; `.env.example` liberado explicitamente (`!.env.example`) |
| Supabase CLI | não instalado nesta máquina (não é necessário para o fluxo adotado) |
| Docker | disponível — usado para o PostgreSQL 16 local (`ccz-homolog`, porta 5435) |
| Projeto Supabase de teste | **não disponível** — por isso os testes de RLS/funções foram executados em PostgreSQL real com os mesmos papéis (`anon`, `authenticated`, `service_role`, `auth.uid()`) |

---

## 2. Revisão final de segurança (item a item)

| Verificação | Situação | Evidência |
|---|---|---|
| Consultas públicas com `service_role` filtram animais disponíveis | **OK** | `api/animais` GET público aplica `.eq('status_adocao','disponivel')` antes da consulta |
| Consulta pública não devolve colunas internas | **OK** | `CAMPOS_PUBLICOS` explícito (sem `adotado_por`, `status_alterado_em`, `status_adocao`); teste 7 confirma que `anon` não tem `SELECT` nessas colunas |
| Autenticado sem cargo não lê/escreve dados administrativos direto no Supabase | **OK** | RLS nova + testes 3, 4 e 8 (`comunicacao` recebe `SEM_PERMISSAO`, `anon` não altera nada) |
| Funções `SECURITY DEFINER` com execução restrita | **OK** | `REVOKE ALL ... FROM PUBLIC`; `GRANT EXECUTE` só a `authenticated`/`service_role` (e `anon` apenas em `ccz_abrir_solicitacao_adocao`) |
| Funções RPC não contornam a RLS | **OK** | a função valida `auth.uid()` + `profiles.cargo` internamente e ignora cargo/usuário vindos do corpo |
| Alteração de status transacional | **OK** | `FOR UPDATE` + status + histórico na mesma transação; 3 sessões simultâneas → 1 `ALTERADO`, 2 `MESMO_STATUS`, 1 linha de histórico |
| Correção do mock não afeta autenticação real | **OK** | todo o mock vive em `scripts/homolog/`; nenhuma linha de produção foi alterada para ele |

Detalhes adicionais: `search_path = pg_catalog, public, pg_temp` em todas as `SECURITY DEFINER`; `ccz_cargo_autorizado` usa `pg_catalog, pg_temp`; histórico sem política para `anon`; tabela de histórico inalterável (sem `UPDATE`/`DELETE`).

### Correção do ambiente simulado (item 1)

Causa da falha de login no mock: o servidor falso não emitia sessão válida e o PostgREST simulado não respeitava `single()`/`maybeSingle()` nem os operadores `eq.`. Correções **apenas** em `scripts/homolog/mock-supabase.mjs`:

- `/auth/v1/token` devolve `access_token`, `refresh_token`, `expires_at` e grava a sessão;
- `/auth/v1/user` reconhece a sessão emitida;
- `Accept: application/vnd.pgrst.object+json` devolve objeto único em `profiles`;
- filtros `eq./neq./in./is.` interpretados corretamente;
- `service_role` enxerga a lista completa (como no PostgREST real);
- endpoint `/reiniciar` só existe no mock e serve para repetir as capturas.

Nenhuma credencial, usuário de teste ou bypass foi adicionado ao código de produção.

---

## 3. Cargos administrativos (item 2)

Mantidos: `admin`, `master`, `gestor`, `ccz` — iguais em `src/lib/authAdmin.js` (`CARGOS_CCZ`) e na função `ccz_cargo_autorizado` do SQL.

- `comunicacao`: **sem** acesso ao módulo de adoção (testado: `SEM_PERMISSAO`, não lê histórico nem solicitações).
- `master` e `gestor`: autorizados como legado, coerente com o painel atual (`admin/page.js`, `admin/usuarios/page.js`).
- Nenhum cargo novo criado; estrutura geral de cargos inalterada.

---

## 4. Homologação visual e funcional

Fluxo executado no navegador (Chrome headless, 1440×900 e 390×844) contra o portal em `localhost:3000`, com dados fictícios (5 animais, 3 fotos, 1 solicitação) e login `caio.ccz` (cargo `ccz`).

| # | Etapa | Resultado |
|---|---|---|
| 1 | Página pública de adoção | 5 animais: Nina, Bidu, Mimi, Thor, Luna |
| 2 | Login do usuário do CCZ | redirecionou para `/admin` |
| 3 | Listagem administrativa | 5 animais, contadores 5 / 5 / 0 |
| 4 | Botão "Marcar como adotado" + confirmação | modal "Confirmar adoção" exibido e confirmado |
| 5 | Status e contadores após a adoção | Nina "Adotado" (14/12/2026, 18:16), contadores 5 / 4 / 1, botão virou "Disponibilizar novamente" |
| 6 | Animal continua na administração | sim, com foto, ID CCZ-005 e data da adoção |
| 7 | Animal desaparece do portal público | 4 animais; após recarregar (F5) continua fora |
| 8 | Filtro "Adotados" | mostra apenas a Nina |
| 9 | "Disponibilizar novamente" | confirmação + status volta a "Disponível para adoção" |
| 10 | Animal retorna ao portal público | 5 animais novamente |
| 11 | Histórico das alterações | 2 registros (adoção e disponibilização) na tabela `ccz_animais_status_historico` |
| 12 | Desktop e mobile | painel e portal em 1440×900 e 390×844, sem quebra de layout |

**Capturas:** `docs/homologacao/01` a `11` (PNG) e `docs/homologacao/resultado.json` com os dados coletados em cada etapa.
Identidade visual preservada (verde `#008a83`, CSS Modules); nenhuma alteração de estilo além do necessário para os novos estados.

---

## 5. Testes executados

| Camada | Comando | Resultado |
|---|---|---|
| Simulados (fluxo/API) | `npm run test:adocao` | **27 OK / 0 falha** |
| Unitários | `npm run test:adocao:unit` | **30 OK / 0 falha** |
| Segurança (simulada) | `npm run test:adocao:seguranca` | **24 OK / 0 falha** |
| RLS/funções em PostgreSQL real (Docker) | `bash banco-local/homologar.sh` | **40 OK / 0 falha** |
| Reversão (rollback) | `bash banco-local/homologar.sh` | **8 OK / 0 falha** |
| Concorrência | 3 sessões simultâneas | 1 `ALTERADO`, 2 `MESMO_STATUS`, 1 linha de histórico |
| Build de produção | `npm run build` | concluído sem erros |

**Problemas encontrados e corrigidos durante a homologação:**
1. `select *` como `anon` vazava colunas internas → grants por coluna;
2. `search_path` e `EXECUTE` abertos para `PUBLIC` → corrigidos;
3. script de rollback quebrava na ordem dos `DROP` → corrigido e testado;
4. bug do helper `checar` nos testes SQL → corrigido;
5. `\i supabase/...` no `psql` do container → trocado por arquivo temporário;
6. mock: login sem sessão, `single()`/`maybeSingle()`, filtros `eq.`, `service_role` e perda de itens da lista → corrigidos (somente homologação).

---

## 6. Preparação para publicação

### 6.1 Resumo das alterações
- Status de adoção passa a existir no banco (`ccz_animais.status_adocao`, `data_adocao`, `adotado_por`, `status_alterado_em`).
- Histórico de alterações em `ccz_animais_status_historico` (inalterável pela API).
- Alteração de status só por função `SECURITY DEFINER` transacional, validando sessão e cargo no servidor.
- RLS nova + grants por coluna; portal público filtra no banco/API.
- Painel administrativo: trava duplo clique, 401 redireciona ao login, salva pela API.

### 6.2 Arquivos modificados
```
M  package.json
M  .gitignore
M  src/app/admin/adocao/page.js
M  src/app/admin/adocao/AdminAdocao.module.css
M  src/app/admin/adocao-solicitacoes/page.js
M  src/app/adocao/page.js
M  src/app/busca/page.js
M  src/app/api/animais/route.js
M  src/app/api/adocao-solicitacoes/route.js
M  supabase/supabase-tabelas-policies.sql
M  supabase/supabase-adocao-solicitacoes.sql
A  src/lib/authAdmin.js
A  src/lib/sessaoAdmin.js
A  supabase/supabase-adocao-status.sql
A  supabase/supabase-adocao-status-rollback.sql
A  supabase/testes/rls-funcoes.sql
A  .env.example
A  scripts/testes/*.mjs (4 arquivos)
A  banco-local/* (homologação local, não vai a produção)
A  docs/homologacao/* (capturas)
A  MATRIZ_PERMISSOES.md, ENTREGA_ADOCAO_STATUS.md, RELATORIO_ENTREGA_ADOCAO.md,
   STATUS_ADOCAO_ANIMAIS.md, RELATORIO_HOMOLOGACAO_ADOCAO.md
```

### 6.3 SQL a executar (nesta ordem)
1. `supabase/supabase-adocao-status.sql` — migração principal (idempotente).
2. `supabase/supabase-tabelas-policies.sql` e `supabase/supabase-adocao-solicitacoes.sql` — **somente** se o projeto ainda não tiver essas tabelas/políticas; agora eles não recriam políticas públicas inseguras.
3. `supabase/testes/rls-funcoes.sql` — opcional, em projeto de teste (roda em `BEGIN ... ROLLBACK`).

Reversão: `supabase/supabase-adocao-status-rollback.sql` (preserva animais, fotos, solicitações e guarda o histórico em backup).

### 6.4 Verificações antes da migração
- Backup do banco (ver 6.5) e confirmação de que é o projeto correto.
- Conferir se existem registros com `cargo` fora de `admin/master/gestor/ccz/comunicacao`.
- Conferir as políticas atuais de `ccz_animais` e `adocao_solicitacoes` (a migração substitui a política pública).
- Rodar `supabase/testes/rls-funcoes.sql` em projeto de teste antes de produção.

### 6.5 Backup
```sql
-- no SQL Editor do Supabase (projeto de produção)
create table public.backup_ccz_animais_20261214 as select * from public.ccz_animais;
create table public.backup_adocao_solicitacoes_20261214 as select * from public.adocao_solicitacoes;
```
Além disso: backup automático do projeto (Dashboard → Database → Backups) e export do Storage do bucket `ccz`.

### 6.6 Rollback
1. Executar `supabase/supabase-adocao-status-rollback.sql`.
2. Reverter o código para o commit anterior (`git revert` do commit de publicação ou `git checkout <commit> -- src/`).
3. Se necessário, restaurar as tabelas de backup criadas em 6.5.

### 6.7 Compatibilidade e publicação sem interrupção
- **Migração primeiro, código depois:** a migração é aditiva; o portal antigo continua funcionando (novas colunas com default `disponivel`, política pública antiga substituída por equivalente filtrada).
- **Incompatibilidade temporária:** depois da migração, `select *` como `anon` em `ccz_animais` passa a falhar por falta de privilégio de coluna. O portal novo usa lista explícita; **não publique o código novo antes da migração** e evite consultas externas com `select *` como `anon`.
- Publicar o código no horário de menor movimento; o fluxo de adoção no painel fica indisponível por poucos segundos durante o deploy.
- Ordem segura: (1) backup → (2) migração → (3) deploy do código → (4) teste rápido (portal público + marcar/desmarcar um animal de teste) → (5) monitorar logs de `/api/animais`.

### 6.8 Variáveis de ambiente necessárias
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SITE_NAME` (ver `.env.example`).
Para os testes reais: `SUPABASE_TESTE_URL`, `SUPABASE_TESTE_ANON_KEY`, `SUPABASE_TESTE_SERVICE_KEY`.

### 6.9 Pendências de integração com Supabase real
1. Aplicar a migração em um **projeto Supabase de teste** e rodar `supabase/testes/rls-funcoes.sql`.
2. Rodar `npm run test:adocao:real` com as variáveis `SUPABASE_TESTE_*` (hoje bloqueado: sem projeto de teste).
3. Validar o upload de fotos no Storage real (o mock só simula).
4. Confirmar o comportamento do PostgREST real com `select *` como `anon` (erro esperado de privilégio de coluna).
5. Conferir a existência real dos cargos `master`/`gestor` em `profiles` de produção.

---

## 7. Pendências e limites desta homologação

- A homologação **visual** usou Supabase simulado (sem credenciais de projeto de teste). Ela valida telas e fluxo, **não** substitui os testes de RLS no Supabase hospedado.
- Os testes reais de RLS/funções foram executados em PostgreSQL 16 real com os mesmos papéis do Supabase; ainda assim, a validação no Supabase hospedado (item 6.9) é obrigatória antes de produção.
- Nada foi enviado ao GitHub, nenhuma migração foi aplicada em produção e nenhum deploy foi feito.

**Aguardo sua autorização para a publicação.**
