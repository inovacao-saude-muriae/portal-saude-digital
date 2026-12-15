# Relatório — `supabase/supabase-setup-homologacao.sql`

**Projeto:** portal-saude-digital · **Módulo:** adoção do CCZ
**Data:** 2026-06-05 · **Escopo:** arquivo SQL único para o projeto Supabase de **teste**
**Status:** arquivo criado e **validado em PostgreSQL local** nos dois cenários de tipo de id. Testes no Supabase hospedado **NÃO executados** (variáveis ausentes — ver seção 6).
**Commit local:** `c72ce25631777a9dad4d69f289430e0cf7dd75be` (branch `main`, sem push).

---

## 1. O que o arquivo contém (ordem de execução)

| # | Seção | Conteúdo |
|---|-------|----------|
| 1 | `profiles` | Tabela do portal (`id` = `auth.users.id`, `nome`, `usuario`, `email`, `cargo`, `created_at`), índice por `cargo`, índice único em `lower(usuario)`, RLS (cada usuário lê/atualiza o próprio perfil) e trigger `on_auth_user_created` → `public.profiles_criar_perfil()`. |
| 2 | `ccz_animais` | Cadastro do CCZ (`id` uuid, `id_animal`, `nome`, `especie`, `sexo`, `filhote`, `descricao`, `foto`, `created_at`), com `alter table ... add column if not exists` para instalações antigas. |
| 3 | `adocao_solicitacoes` | Formulário público (`nome`, `cpf`, `telefone`, `email`, `mensagem`, endereço, `status`, `created_at`), PK uuid, índices por data e por animal. `email` e `mensagem` entram por `add column if not exists` (a API grava o endereço completo em `mensagem`). |
| 4 | Migração de status | Colunas `status_adocao`, `data_adocao`, `adotado_por`, `status_alterado_em`; constraints `ccz_animais_status_adocao_check` e `ccz_animais_data_adocao_check`; índice `(status_adocao, created_at desc)`; tabela `ccz_animais_status_historico` (bigserial, sem FK de propósito) + índice; registro retroativo `origem = 'migracao'` idempotente. |
| 5 | Funções | `ccz_cargo_autorizado(text)`, `ccz_usuario_autorizado()`, `ccz_alterar_status_adocao(text,text,text)`, `ccz_abrir_solicitacao_adocao(text × 7)` — todas `SECURITY DEFINER` com `search_path = pg_catalog, public, pg_temp`, `EXECUTE` revogado de `PUBLIC`. |
| 6 | RLS definitiva | `ccz_animais`: público lê **somente** `status_adocao = 'disponivel'`; escrita apenas por cargo autorizado. `ccz_animais_status_historico` e `adocao_solicitacoes`: `SELECT` só para `authenticated` autorizado. `GRANT SELECT` por coluna para `anon` (sem `adotado_por` / `status_alterado_em`). |
| 7 | Conferência | Consultas de verificação comentadas (contagem por status, políticas ativas, `auth.uid()` preservada). |
| 8 | Passo a passo | Criar usuário no Auth, ajustar `profiles.cargo`, inserir animais fictícios, rodar a bateria de testes, reverter. |

## 2. Requisitos atendidos

| Requisito | Como foi atendido |
|---|---|
| 1. Todas as tabelas | `profiles`, `ccz_animais`, `adocao_solicitacoes` + `ccz_animais_status_historico`. |
| 2. Campos, relacionamentos, índices, constraints | `profiles.id → auth.users(id) on delete cascade`; `adocao_solicitacoes_pkey`; checks de status e de consistência data/status; 7 índices. |
| 3. Migrações na ordem | Seções 1→2→3 (estrutura base) e depois a migração de status, que valida pré-requisitos e aborta com mensagem clara. |
| 4. Estrutura de status e histórico | Colunas + histórico append-only com `usuario_id`, `usuario_nome`, `status_anterior`, `status_novo`, `origem`, `motivo`, `criado_em`. |
| 5. RLS definitiva | Sem `USING (true)`; políticas por cargo; grants por coluna. |
| 6. `auth.uid()` preservada | Nenhum `create or replace`/`grant` em `auth.uid()` quando ela já existe (bloco condicional `to_regproc`/`pg_proc`). O trigger em `auth.users` apenas **chama** uma função de `public`. |
| 7. Sem políticas públicas irrestritas | `drop policy` das antigas + criação apenas das políticas restritas. |
| 8. Sem credenciais/dados reais | Nenhuma string de chave; emails apenas nos exemplos comentados (`ccz.teste@exemplo.gov.br`). |
| 9. Compatível com projeto novo | Testado em banco vazio com apenas `auth.users` + `auth.uid()`: executou, e a 2ª execução também (idempotente). |
| 10. Validado localmente | 39/39 testes RLS/funções em projeto novo e no banco já migrado; 27+30+24 testes simulados; ESLint sem erros. |

## 3. Validação local executada

Ambiente: container PostgreSQL `ccz-homolog` (Docker), dois bancos descartáveis.

| Cenário | Resultado |
|---|---|
| `setup_novo2` (banco vazio, `ccz_animais.id` **uuid**) — 1ª execução | `COMMIT`, 4 tabelas criadas |
| `setup_novo2` — 2ª execução (idempotência) | `COMMIT`, sem duplicar histórico, funções ou políticas |
| `setup_teste` (banco já migrado, com dados) — reexecução | `COMMIT`, sem erro |
| `compat_id` (simula produção: `ccz_animais.id` **text** `1750000000000123`) — migração + setup | `COMMIT`; status alterado e solicitação criada com o id textual |
| `banco-local/01-testes-rls.sql` adaptado a ids uuid em `setup_novo2` | **39 OK / 0 FALHA** |
| Mesma bateria em `setup_teste` | **39 OK / 0 FALHA** |
| `npm run test:adocao` (API simulada) | 27 OK / 0 FALHA |
| `npm run test:adocao:unit` | 30 OK / 0 FALHA |
| `npm run test:adocao:seguranca` | 24 OK / 0 FALHA |
| `npx eslint src` | sem erros |

### Correções encontradas durante a validação (e já aplicadas)

1. **Sobrecarga da função de solicitação.** Existiam duas assinaturas de `ccz_abrir_solicitacao_adocao` (a antiga, com `p_animal_nome/p_email/p_mensagem`, e uma de 9 parâmetros). Duas sobrecargas tornam a RPC ambígua no PostgREST. O setup agora remove **todas** as versões antes de recriar a canônica.
2. **Cast de id.** `where a.id = p_animal_id` falhava com `operator does not exist: uuid = text` em projeto novo (onde `ccz_animais.id` é `uuid`). Corrigido com cast **neutro** `a.id::text = p_animal_id` nas duas funções — inclusive no arquivo canônico `supabase-adocao-status.sql`. A primeira tentativa usou `p_animal_id::uuid`, que funcionava em projeto novo mas **quebrava em produção** (`id` textual, ex.: `1750000000000123`); por isso foi trocada.
4. **Colunas `email`/`mensagem`.** A função canônica grava em `adocao_solicitacoes.email` e `.mensagem`, mas a estrutura criada pelo setup não tinha essas colunas — a abertura de solicitação abortava. O setup agora as cria (`add column if not exists`) e o insert grava também em `rua`, coluna que existe na tabela de produção.
3. **`drop function ... cascade` antes do `create or replace`.** O corpo antigo permanecia instalado em bancos já migrados porque `CREATE OR REPLACE` não reescreve a função quando o corpo tem formato inesperado. Agora a função é derrubada e recriada.

> ⚠ **Alteração em arquivo já commitado:** `supabase/supabase-adocao-status.sql` recebeu 3 ajustes de cast (`a.id::text = p_animal_id`). É correção de bug, não funcionalidade nova, e foi incluída no commit `c72ce25` (o commit `351af7f` permanece intacto no histórico).

## 4. Segurança / LGPD

- `adocao_solicitacoes` (nome, CPF, telefone, endereço): `SELECT` apenas para `authenticated` com cargo autorizado; `anon` não tem privilégio algum. Escrita pública só pela função `ccz_abrir_solicitacao_adocao`.
- `adotado_por` e `status_alterado_em`: fora do `GRANT SELECT` de `anon`.
- `ccz_animais_status_historico`: sem privilégio para `anon`.
- Nenhuma chave, token ou senha no arquivo.

## 5. Como executar no Supabase de teste

1. Painel do projeto de **teste** → **SQL Editor** → **New query**.
2. Colar o conteúdo integral de `supabase/supabase-setup-homologacao.sql` → **Run**.
   - Esperado: `Success. No rows returned`. Se aparecer erro, ele nomeia a tabela/seção que falta.
3. Rodar novamente é seguro (idempotente).
4. Depois: **Authentication → Users → Add user** (`ccz.teste@exemplo.gov.br`, marcar *Auto Confirm User*) e ajustar o cargo:
   ```sql
   update public.profiles set cargo = 'ccz' where email = 'ccz.teste@exemplo.gov.br';
   ```
5. Conferências da seção 7 do arquivo (contagem por status, políticas, `auth.uid()`).

## 6. Variáveis de ambiente — verificadas sem expor valores

| Variável | Situação nesta sessão |
|---|---|
| `SUPABASE_TESTE_URL` | **AUSENTE** |
| `SUPABASE_TESTE_ANON_KEY` | **AUSENTE** |
| `SUPABASE_TESTE_SERVICE_KEY` | **AUSENTE** |
| `C:/Users/Jefinny/.portal-saude-teste.env` | **não existe** |

Consequência: `npm run test:adocao:real` e `supabase/testes/rls-funcoes.sql` **não podem ser executados contra o Supabase hospedado** a partir desta sessão enquanto as variáveis não estiverem definidas. Nada foi declarado aprovado no ambiente hospedado.

Para liberar os testes, defina as três variáveis (nunca no chat):

```bash
# opção A — arquivo fora do repositório
cat > /c/Users/Jefinny/.portal-saude-teste.env <<'ENV'
SUPABASE_TESTE_URL=https://SEU-PROJETO.supabase.co
SUPABASE_TESTE_ANON_KEY=sb_publishable_...
SUPABASE_TESTE_SERVICE_KEY=sb_secret_...
ENV
set -a; . /c/Users/Jefinny/.portal-saude-teste.env; set +a
```

Depois disso, os testes hospedados seguem nesta ordem: aplicar o SQL no SQL Editor → criar usuário Auth + cargo → `npm run test:adocao:real` → `supabase/testes/rls-funcoes.sql`.

## 7. Pendências

- [ ] Executar o SQL no projeto Supabase de **teste** (pelo SQL Editor — não exige chave secreta).
- [ ] Definir `SUPABASE_TESTE_*` para rodar os testes reais de integração.
- [x] Commit local `c72ce25` com a correção de cast e o novo arquivo de setup.
- [ ] Push / migração em produção / deploy: **não executados**, aguardando autorização.
