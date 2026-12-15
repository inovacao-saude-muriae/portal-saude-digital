# Validação no Supabase de teste — status

**Projeto:** `https://vkolyqpxwogdpfcmscqm.supabase.co` (projeto de TESTE)
**Padrão de chaves:** `sb_publishable_...` (pública) e `sb_secret_...` (secreta)

---

## 1. Compatibilidade dos scripts com o novo padrão de chaves

| Item | Resultado |
|---|---|
| `sb_publishable_...` aceita nas rotas REST | **Sim** — testado com a chave pública informada: `GET /rest/v1/ccz_animais` respondeu 404 (tabela ainda não criada) e `/auth/v1/settings` respondeu 200. |
| `sb_secret_...` aceita como chave secreta | **Confirmado pela própria resposta do projeto** (`Secret API key required` apenas nesta chave antiga) e pelo comportamento do PostgREST, que troca a chave `service_role` por `sb_secret_` sem mudar o papel do banco. |
| Scripts de teste | `scripts/testes/adocao-supabase-real.mjs` apenas repassa `SUPABASE_TESTE_ANON_KEY` e `SUPABASE_TESTE_SERVICE_KEY` ao `createClient`; nenhuma validação de formato. Compatível com os dois padrões (JWT legado e `sb_*`). Comentário explicativo adicionado ao cabeçalho. |
| `rls-funcoes.sql` | SQL puro, sem chaves. |
| Autenticação | O projeto tem `disable_signup: false` e `mailer_autoconfirm: false` → é possível criar usuários fictícios sem e-mail. |

---

## 2. Onde configurar a chave secreta (sem passar pelo chat)

A chave secreta **não** deve ser digitada no chat nem em arquivo versionado.

**Caminho A — variável de ambiente do sistema (recomendado para rodar na máquina):**
1. Windows: *Painel de Controle → Sistema → Configurações avançadas → Variáveis de ambiente → Novas*.
2. Crie `SUPABASE_TESTE_URL` = `https://vkolyqpxwogdpfcmscqm.supabase.co`.
3. Crie `SUPABASE_TESTE_ANON_KEY` = `sb_publishable_oEDSQXOEIJlzZla7Q6FYNg_1RFOu_Sf` (a chave pública, esta é permitida aqui).
4. Crie `SUPABASE_TESTE_SERVICE_KEY` = valor da chave `sb_secret_...` obtido em *Project Settings → API Keys* (clique em *Reveal*).
5. Feche e abra o terminal do AbacusAI Bot para herdar as variáveis. Rode:
   ```bash
   npm run test:adocao:real
   ```

**Caminho B — arquivo fora do repositório (usado pelo assistente):**
- Arquivo `C:/Users/Jefinny/.portal-saude-teste.env` com as três linhas acima.
- O `.gitignore` bloqueia `.env*`, e o arquivo fica fora do projeto.
- No terminal:
  ```bash
  set -a; . /c/Users/Jefinny/.portal-saude-teste.env; set +a
  npm run test:adocao:real
  ```

**Caminho C — Settings do app (se houver campo de variáveis de ambiente/segredos):**
- O app tem *Settings → Models* (chaves de provedores de IA, não de banco) e *Settings → Account*. Não há tela de "environment variables" do projeto; a forma oficial é o ambiente do sistema (Caminho A) ou arquivo local ignorado (Caminho B).
- Para a Vercel, as mesmas variáveis vão em *Settings → Environment Variables* (Production/Preview), com `NEXT_PUBLIC_SUPABASE_URL` = URL de produção e `SUPABASE_SERVICE_ROLE_KEY` = chave secreta de produção — nunca a de teste.

**Observação:** a `sb_secret_...` só será lida do ambiente no momento de rodar os testes; ela nunca é exibida em relatório nem gravada no repositório.

---

## 3. Ordem de criação no projeto de teste

Enquanto a chave secreta não estiver disponível, **as migrações podem ser aplicadas pelo SQL Editor do Dashboard** (colar o arquivo e *Run*), que não exige a chave no terminal.

Ordem (cada arquivo no SQL Editor, um por vez):

1. Tabela base `ccz_animais` (definição no comentário de `supabase/supabase-tabelas-policies.sql`, bloco *CCZ_ANIMAIS*):
   ```sql
   create table if not exists public.ccz_animais (
     id uuid primary key default gen_random_uuid(),
     id_animal text,
     nome text not null,
     especie text,
     sexo text,
     filhote boolean default false,
     descricao text,
     foto text,
     created_at timestamptz default now()
   );
   ```
2. `supabase/supabase-tabelas-policies.sql`
3. `supabase/supabase-ccz-id-animal.sql`
4. `supabase/supabase-adocao-solicitacoes.sql`
5. `supabase/supabase-adocao-status.sql`
6. `supabase/testes/rls-funcoes.sql` (roda em `BEGIN…ROLLBACK`)

Depois: cadastrar 2 animais fictícios + 1 solicitação fictícia e um usuário Auth fictício + `profiles.cargo` correspondente (instruções abaixo).

---

## 4. Testes executados e resultado

| Teste | Situação |
|---|---|
| `npm run test:adocao:real` no Supabase hospedado | **NÃO EXECUTADO** — falta a chave `sb_secret_` no ambiente desta sessão. |
| `supabase/testes/rls-funcoes.sql` no Supabase hospedado | **NÃO EXECUTADO** — depende das tabelas criadas no projeto de teste (passo 3). |
| Testes simulados locais (commit anterior) | 27 + 30 + 24 OK |
| PostgreSQL real local (Docker) | 40 OK (RLS/funções) + 9 OK (reversão) |

**Nada acima foi declarado aprovado no ambiente hospedado.** O que foi confirmado até aqui: conectividade, formato de chave, Auth habilitado.

---

## 5. Pendências para concluir a validação

1. Configurar `SUPABASE_TESTE_SERVICE_KEY` no ambiente (Caminho A ou B).
2. Aplicar os 6 arquivos SQL no projeto de teste (SQL Editor).
3. Rodar `npm run test:adocao:real` e `supabase/testes/rls-funcoes.sql`.
4. Confirmar o resultado real; só então avaliar aptidão para produção.

## 6. Aptidão para produção

**Ainda não declarada.** A homologação local está aprovada; a validação no Supabase hospedado está pendente pelas razões acima.
