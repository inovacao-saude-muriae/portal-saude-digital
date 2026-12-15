# Status de adoção dos animais do CCZ

Documento da funcionalidade **Marcar como adotado / Disponibilizar novamente** no módulo de adoção do Portal Saúde Digital.

## 1. O que mudou no comportamento

| Antes | Depois |
|---|---|
| Todo animal cadastrado aparecia no portal público | Só os **disponíveis** aparecem |
| Não havia como retirar um animal adotado sem excluí-lo | Botão **Marcar como adotado** no painel: some do portal, cadastro intacto |
| Exclusão era o único caminho | Botão **Disponibilizar novamente** para devolução, desistência ou correção |
| Qualquer pessoa podia chamar a API de animais para escrever | Escrita exige **administrador autenticado** (validado no servidor) |
| Solicitação de adoção era aceita para qualquer animal | Animal adotado recusa novas solicitações, inclusive por acesso direto à API |

## 2. Banco de dados (Supabase)

Arquivo: **`supabase/supabase-adocao-status.sql`** (migração versionada, não destrutiva, idempotente).

### Colunas novas em `public.ccz_animais`

| Coluna | Tipo | Uso |
|---|---|---|
| `status_adocao` | `text not null default 'disponivel'` | `disponivel` ou `adotado` (constraint `ccz_animais_status_adocao_check`) |
| `data_adocao` | `timestamptz` | Data e hora da adoção (obrigatória quando `adotado`) |
| `adotado_por` | `uuid` | `id` do usuário administrativo autenticado que alterou |

Índice `idx_ccz_animais_status_adocao` para a consulta pública.

### Tabela nova `public.ccz_animais_status_historico`

`id`, `animal_id`, `animal_nome`, `status_anterior`, `status_novo`, `origem`, `motivo`, `usuario_id`, `usuario_nome`, `criado_em`.

Guarda **cada** alteração: vários ciclos de adoção e devolução ficam registrados. A tabela não tem FK para `ccz_animais` para sobreviver a uma eventual remoção do cadastro, e tem **RLS ligado sem políticas** — a chave pública não lê nada.

### Preservação dos dados existentes

- Nenhuma coluna, tabela, foto ou relacionamento é removido.
- Toda a base atual recebe `status_adocao = 'disponivel'` (o comportamento de hoje) **apenas onde o valor está nulo**; nunca sobrescreve status válido.
- Cada animal existente ganha **uma linha** no histórico, com `origem = 'migracao'`, inserida só se ainda não houver histórico daquele animal (reexecução não duplica).
- A migração **não foi executada** em nenhum ambiente: precisa da sua autorização, começando pelo Supabase de teste.

## 3. Arquivos

### Criados
- `supabase/supabase-adocao-status.sql` — migração.
- `src/lib/authAdmin.js` — valida o token do Supabase Auth no servidor e confere o cargo em `profiles`.
- `src/lib/sessaoAdmin.js` — no navegador: token, cabeçalhos, rótulos e formatação de data.
- `scripts/testes/adocao-status.mjs` — testes dos 15 cenários (`npm run test:adocao`).

### Modificados
- `src/app/api/animais/route.js` — GET público só com disponíveis; modo administrativo com token; POST/DELETE protegidos; **novo PATCH** de status.
- `src/app/api/adocao-solicitacoes/route.js` — GET/DELETE exigem administrador; POST recusa animal adotado (409).
- `src/app/admin/adocao/page.js` — botão, confirmação, filtros, indicadores, badge de status, carregamento pela API administrativa.
- `src/app/admin/adocao/AdminAdocao.module.css` — estilos dos novos elementos (mesma paleta).
- `src/app/admin/adocao-solicitacoes/page.js` — passou a enviar o token (a listagem de solicitações agora é protegida).
- `src/app/adocao/page.js` — segunda barreira no cliente + `cache: 'no-store'`.
- `src/app/busca/page.js` — busca pública só com disponíveis.
- `package.json` — script `test:adocao`.

## 4. Segurança

- A operação administrativa exige `Authorization: Bearer <access_token>`.
- O servidor pergunta ao Supabase Auth quem é o dono do token e lê o cargo **no banco** (`profiles`). Cargo enviado pelo cliente é ignorado.
- Cargos aceitos (os mesmos que o painel já liberava): `admin`, `master`, `gestor`, `ccz`, `zoonoses`, `veterinario`.
- Sem token → 401; token inválido → 401; cargo sem permissão → 403.
- `?admin=1` sem token **não** abre a lista administrativa: continua público.

## 5. Como aplicar (ordem)

1. **Supabase de teste**: SQL Editor → rodar `supabase/supabase-adocao-status.sql`.
2. Conferir: `select status_adocao, count(*) from public.ccz_animais group by 1;` e `select count(*) from public.ccz_animais_status_historico;`
3. Criar `.env.local` com `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` e `SUPABASE_SERVICE_ROLE_KEY`.
4. `npm run dev`, entrar em `/admin/login`, abrir `/admin/adocao` e testar o fluxo.
5. `npm run test:adocao` e `npm run build`.
6. **Produção: só com autorização expressa.**

## 6. Pendências e limitações conhecidas

1. **Escrita direta no Supabase continua aberta pela chave pública.** As políticas em `supabase/supabase-tabelas-policies.sql` liberam INSERT/UPDATE/DELETE em `ccz_animais` para `anon`. Enquanto isso existir, alguém com a chave pública pode alterar `status_adocao` sem passar pela API. A correção é restringir as políticas de escrita a `authenticated` com cargo permitido (ou apenas `service_role`) — mexe em outras telas do painel e por isso **não** foi feita aqui.
2. O `GET` público filtra `status_adocao = 'disponivel'` no banco; um registro **anterior à migração** (coluna nula) não aparece até a migração rodar — que é justamente o passo 1.
3. `src/app/api/usuarios/route.js` continua sem autenticação e usando `service_role` (achado da auditoria anterior, fora do escopo).
4. `raça` e `informações de saúde` não existem como colunas próprias em `ccz_animais`; esses dados vivem no campo `descricao`, que não é tocado.
5. O histórico não tem tela própria: está no banco, consultável por SQL.
6. A senha do usuário de teste (`auth_token` no `localStorage`) continua sendo o mecanismo de sessão do painel; o token agora é validado no servidor, mas o painel não tem renovação automática de sessão.
