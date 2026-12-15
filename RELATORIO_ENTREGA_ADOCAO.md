# RELATÓRIO DE ENTREGA — STATUS DE ADOÇÃO DOS ANIMAIS DO CCZ

Escopo: **somente** o módulo de adoção do CCZ no `portal-saude-digital`.
Nada foi enviado ao GitHub, nenhuma migração foi aplicada em produção e não
houve deploy.

Documentos que acompanham este relatório:

- `MATRIZ_PERMISSOES.md` — cargos reais, matriz de permissões e onde cada regra é aplicada.
- `STATUS_ADOCAO_ANIMAIS.md` — visão funcional da mudança.
- `ENTREGA_ADOCAO_STATUS.md` — procedimento detalhado de aplicação e publicação.
- `supabase/supabase-adocao-status.sql` — migração (v2, com RLS e funções).
- `supabase/supabase-adocao-status-rollback.sql` — reversão.
- `supabase/testes/rls-funcoes.sql` — testes reais de RLS no SQL Editor.

---

## 1. Arquivos modificados e criados

### Criados

| Arquivo | Para que serve |
|---|---|
| `supabase/supabase-adocao-status.sql` | Migração: colunas, constraints, histórico, funções atômicas e RLS |
| `supabase/supabase-adocao-status-rollback.sql` | Reversão segura (backup do histórico + volta das políticas antigas) |
| `supabase/testes/rls-funcoes.sql` | Testes reais de RLS/funções no Supabase de teste (tudo em transação) |
| `src/lib/authAdmin.js` | Valida o token no servidor e lê o cargo em `profiles` |
| `src/lib/sessaoAdmin.js` | Token, cabeçalhos, rótulos e data de adoção no navegador |
| `scripts/testes/_base-adocao.mjs` | Base compartilhada dos testes (banco em memória, RLS simulada, funções SQL simuladas) |
| `scripts/testes/adocao-status.mjs` | Integração simulada: 15 cenários + extras (27 verificações) |
| `scripts/testes/adocao-unitarios.mjs` | Unitários: cargos, matriz, validações, migração (30 verificações) |
| `scripts/testes/adocao-seguranca.mjs` | Segurança e concorrência simuladas (24 verificações) |
| `scripts/testes/adocao-supabase-real.mjs` | Testes contra Supabase real de teste (RLS e concorrência de verdade) |
| `MATRIZ_PERMISSOES.md`, `STATUS_ADOCAO_ANIMAIS.md`, `ENTREGA_ADOCAO_STATUS.md` | Documentação da entrega |

### Modificados

| Arquivo | O que mudou |
|---|---|
| `src/app/api/animais/route.js` | GET público filtra no banco e devolve só colunas públicas; modo admin exige token; POST/DELETE exigem admin; PATCH passou a chamar a função transacional |
| `src/app/api/adocao-solicitacoes/route.js` | GET/DELETE exigem admin; POST usa a função transacional (sem corrida com a adoção); endereço do formulário preservado |
| `src/app/admin/adocao/page.js` | Botões marcar/disponibilizar, confirmação, filtros, contadores, badge e data; cadastro e edição pela API (não mais escrita direta); trava de duplo clique |
| `src/app/admin/adocao/AdminAdocao.module.css` | Estilos dos novos elementos (mesma paleta #008a83) |
| `src/app/admin/adocao-solicitacoes/page.js` | Passou a enviar o token; usa `CARGOS_CCZ` |
| `src/app/adocao/page.js`, `src/app/busca/page.js` | Portal público só com disponíveis e sem cache |
| `supabase/supabase-tabelas-policies.sql` | Não recria mais as políticas públicas de `ccz_animais` (aponta para a migração) |
| `supabase/supabase-adocao-solicitacoes.sql` | Não recria mais as políticas públicas de `adocao_solicitacoes` |
| `package.json` | Scripts `test:adocao`, `test:adocao:unit`, `test:adocao:seguranca`, `test:adocao:real` |

---

## 2. Políticas RLS: antes × depois

### `public.ccz_animais`

| Antes (supabase-tabelas-policies.sql) | Depois (migração) |
|---|---|
| `select_publico` — `using (true)` | `ccz_animais_select_publico` — `to anon, authenticated` **`using (status_adocao = 'disponivel')`** |
| `insert_publico` — `with check (true)` | `ccz_animais_insert_admin` — `to authenticated` com `ccz_usuario_autorizado()` |
| `update_publico` — `using (true)` | `ccz_animais_update_admin` — `to authenticated` com cargo autorizado (using e with check) |
| `delete_publico` — `using (true)` | `ccz_animais_delete_admin` — `to authenticated` com cargo autorizado |
| — | `ccz_animais_select_admin` — `to authenticated` com cargo autorizado (vê todos os status) |

### `public.ccz_animais_status_historico` (nova)

| Antes | Depois |
|---|---|
| Não existia | RLS ligado, **nenhuma política para `anon`** (chave pública não lê nada) e `select` só para `authenticated` com cargo autorizado |

### `public.adocao_solicitacoes` (dados pessoais)

| Antes | Depois |
|---|---|
| `select` `using (true)` — **qualquer um lia CPF, telefone e endereço** | Só `adocao_solicitacoes_select_admin` para cargo autorizado |
| `insert` `with check (true)` | Nenhuma política de insert direto: gravação só pela função `ccz_abrir_solicitacao_adocao` |
| `update` / `delete` `using (true)` | Nenhuma política para `anon`; exclusão pelo servidor com `service_role` após validar o cargo |

### Permissões de execução das funções

```sql
revoke all on function public.ccz_alterar_status_adocao(...) from public, anon;
grant  execute on function public.ccz_alterar_status_adocao(...) to authenticated, service_role;
revoke all on function public.ccz_abrir_solicitacao_adocao(...) from public;
grant  execute on function public.ccz_abrir_solicitacao_adocao(...) to anon, authenticated;
```

---

## 3. Matriz de permissões (resumo)

Detalhe e justificativa em `MATRIZ_PERMISSOES.md`.

| Ação | admin | master | gestor | ccz | comunicação | público |
|---|---|---|---|---|---|---|
| Consultar animais (painel) | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Cadastrar animal | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Editar animal | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Excluir animal | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Marcar como adotado | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Disponibilizar novamente | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Consultar histórico | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Consultar solicitações | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Abrir solicitação (portal) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |

**Cargos `zoonoses` e `veterinario` foram removidos da lista autorizada**: não
existem como opção na criação de usuário (`CARGOS_VALIDOS` em
`src/app/api/usuarios/route.js` aceita apenas `admin`, `ccz` e `comunicacao`),
ou seja, nenhum usuário real os possui. Nenhuma permissão foi ampliada.

---

## 4. Estrutura final da migração SQL

```
BEGIN
 1. COLUNAS DE STATUS (ccz_animais)
    status_adocao text default 'disponivel' not null
    data_adocao   timestamptz
    adotado_por   uuid
    status_alterado_em timestamptz
    · backfill: update ... set status_adocao='disponivel' where status_adocao is null
    · constraint ccz_animais_status_adocao_check  → in ('disponivel','adotado')
    · constraint ccz_animais_data_adocao_check    → adotado exige data; disponivel não tem data
    · índice idx_ccz_animais_status_adocao (status_adocao, created_at desc)
 2. HISTÓRICO (ccz_animais_status_historico)
    id, animal_id, animal_nome, status_anterior, status_novo, origem, motivo,
    usuario_id, usuario_nome, criado_em
    · constraints: status válidos e status_anterior <> status_novo
    · índice (animal_id, criado_em desc)
    · backfill idempotente: uma linha 'migracao' por animal sem histórico
 3. CARGO AUTORIZADO
    ccz_cargo_autorizado(text)  → admin, master, gestor, ccz
    ccz_usuario_autorizado()    → profiles.id = auth.uid() e cargo autorizado
 4. ccz_alterar_status_adocao(animal, status, motivo)  SECURITY DEFINER
    auth.uid() → cargo → status válido → SELECT ... FOR UPDATE →
    UPDATE status/data/adotado_por → INSERT histórico → retorna jsonb
    códigos: ALTERADO | MESMO_STATUS | NAO_ENCONTRADO | NAO_AUTENTICADO |
             SEM_PERMISSAO | STATUS_INVALIDO
 5. ccz_abrir_solicitacao_adocao(...)  SECURITY DEFINER
    valida nome/cpf → SELECT ... FOR UPDATE no animal → recusa adotado →
    INSERT em adocao_solicitacoes → retorna jsonb
 6. POLÍTICAS RLS (ccz_animais, histórico, adocao_solicitacoes) + grants
COMMIT
```

Garantias da migração:

- **Não destrutiva**: nenhum `DROP TABLE`, `TRUNCATE` ou `DELETE`.
- **Preserva tudo**: fotos, descrições, `created_at`, `id_animal` e solicitações
  vinculadas não são tocados; o `update` só escreve onde `status_adocao` é nulo.
- **Idempotente**: pode rodar duas vezes (constraints e índices guardados,
  backfill com `not exists`).
- **Reversão**: `supabase-adocao-status-rollback.sql`, com o histórico salvo em
  `ccz_animais_status_historico_backup` antes de sair do ar.

---

## 5. Integridade das operações

| Exigência | Como foi resolvido |
|---|---|
| Status + histórico na mesma transação | Função `ccz_alterar_status_adocao` (`SECURITY DEFINER`, plpgsql): tudo ou nada |
| Falha no histórico não consolida status | O `INSERT` do histórico é parte da função; erro levanta exceção e o PostgreSQL desfaz o `UPDATE` |
| Duplo clique | Botão bloqueado enquanto processa (`animalEmProcesso`) **e** função devolve `MESMO_STATUS` (HTTP 409) |
| Requisições simultâneas | `SELECT ... FOR UPDATE` trava a linha do animal; a segunda espera e recebe 409 |
| Duplicação de histórico | Constraints + `MESMO_STATUS` + trava de linha |
| Alteração indevida de status | Token obrigatório, cargo lido no banco, RLS e `auth.uid()` dentro da função |
| Solicitação concorrente com a adoção | `ccz_abrir_solicitacao_adocao` também usa `FOR UPDATE` e recusa animal adotado |
| Usuário responsável | Sempre `auth.uid()`; qualquer `usuario_id`/`adotado_por` do corpo é ignorado |

---

## 6. Resultados dos testes

### 6.1 Unitários — `npm run test:adocao:unit` → **30 OK / 0 FALHA**

Cobre: lista de cargos, ausência de `zoonoses`/`veterinario`, consistência entre
`CARGOS_CCZ` (código) e `ccz_cargo_autorizado` (SQL), matriz de permissões,
validação de status, garantia de que o id do usuário não vem do corpo, uso das
funções transacionais, helpers de apresentação e propriedades da migração.

### 6.2 Integração simulada — `npm run test:adocao` → **27 OK / 0 FALHA**

| # | Cenário | Resultado |
|---|---|---|
| 1 | Cadastro de animal nasce disponível | OK |
| 2 | Portal público lista o disponível | OK |
| 3 | Marcar como adotado grava status, data/hora e usuário | OK |
| 4 | Adotado some da listagem e da consulta individual | OK |
| 5 | Nome, espécie, sexo, idade, descrição e foto intactos | OK |
| 5 | Foto existente não é tocada | OK |
| 6 | Painel continua vendo o adotado | OK |
| 7 | Editar cadastro de adotado não muda o status | OK |
| 8 | Filtros todos/disponíveis/adotados com contagens certas | OK |
| 12 | Solicitação para adotado recusada (409) | OK |
| 12 | Solicitação para disponível aceita | OK |
| 12 | Endereço do formulário preservado | OK |
| 12 | Solicitação sem animal recusada (400) | OK |
| 9 | Disponibilizar novamente limpa data/usuário | OK |
| 10 | Animal volta ao portal | OK |
| 11 | 401 sem token, 401 token inválido, 403 cargo sem permissão, 403 sem perfil | OK |
| 11 | Tentativas não alteram nada | OK |
| 11 | `?admin=1` sem token continua público | OK |
| 13 | Animais existentes intactos | OK |
| 13 | Solicitação existente continua vinculada | OK |
| 14 | Adoção reflete na consulta pública seguinte | OK |
| 15 | Histórico com todos os ciclos (4 alterações) | OK |
| 15 | Cada registro identifica o responsável | OK |
| 15 | Motivo gravado | OK |
| — | Repetir status → 409 sem duplicar histórico | OK |
| — | Status inválido → 400 | OK |
| — | Animal inexistente → 404 | OK |

### 6.3 Segurança e concorrência simuladas — `npm run test:adocao:seguranca` → **24 OK / 0 FALHA**

Chave pública não altera/cadastra/exclui; não lê adotado, histórico nem
solicitações; API não expõe colunas internas; usuário sem cargo recebe 403 e
nada muda; id de usuário forjado é ignorado; três confirmações simultâneas
geram **um** histórico; dupla confirmação → 409; falha no histórico → 500 e
**status não muda**; adoção e solicitação concorrentes sem inconsistência;
animais existentes preservados.

### 6.4 Testes contra Supabase REAL de teste — `npm run test:adocao:real`

**Status: PENDENTE — não executados.** O projeto não tem credenciais de um
Supabase de teste nesta máquina (não existe `.env`, apenas `.env.example`), e
eu não aplico migração nem uso credenciais sem a sua autorização.

O script está pronto e se recusa a rodar sem as variáveis:

```bash
SUPABASE_TESTE_URL=... SUPABASE_TESTE_ANON_KEY=... SUPABASE_TESTE_SERVICE_KEY=... npm run test:adocao:real
```

Alternativa sem terminal: `supabase/testes/rls-funcoes.sql` no SQL Editor do
projeto de teste (roda em transação e desfaz tudo no fim).

**Nenhuma política RLS foi considerada validada por teste simulado.** O que está
provado até agora é o contrato do código; a prova das políticas reais depende
do passo 6.4.

---

## 7. Regressões identificadas

| Item | Situação |
|---|---|
| Cadastro/edição pela tela gravavam direto no Supabase | Passaram a usar a API (mesmo resultado, agora auditável) |
| `adocao_solicitacoes` não tem colunas `rua/numero/bairro/cidade/cep` | O endereço ia ser perdido no novo fluxo; foi preservado dentro do campo `mensagem` (o antigo insert também descartava esses campos) |
| Usuários com `zoonoses`/`veterinario` | Não existem no banco (`CARGOS_VALIDOS` só aceita `admin`, `ccz`, `comunicacao`); nenhum acesso perdido |
| `/admin/adocao-solicitacoes` | Continua funcionando, agora enviando o token |
| Upload de fotos do CCZ | Bucket `ccz` segue público para leitura; upload continua funcionando (políticas de storage fora do escopo) |
| Build e lint | `npm run build` OK; `npx eslint src scripts` sem erros |

---

## 8. Pendências para homologação

1. **Aplicar a migração no Supabase de teste** e rodar `supabase/testes/rls-funcoes.sql`.
2. **Rodar `npm run test:adocao:real`** com credenciais de teste (é a única prova
   real das políticas RLS e da concorrência).
3. Checklist manual de 15 itens (`ENTREGA_ADOCAO_STATUS.md`, seção 4).
4. Decidir sobre a janela de publicação (migração + código juntos).
5. Fora do escopo, mas registrado: `src/app/api/usuarios/route.js` continua sem
   autenticação e usando `service_role`; as demais tabelas do portal mantêm as
   políticas públicas antigas.

---

## 9. Procedimento resumido de aplicação

1. Fotografar produção (`select count(*)` de animais e solicitações).
2. Aplicar `supabase/supabase-adocao-status.sql` no **teste**.
3. Conferir contagens, rodar `rls-funcoes.sql` e `npm run test:adocao:real`.
4. Publicar o código em homologação e executar o checklist de 15 itens.
5. Com autorização: repetir a fotografia, aplicar a migração em produção e
   publicar o código na mesma janela.
6. Em caso de problema: publicar o código anterior e rodar
   `supabase-adocao-status-rollback.sql`.

**Aguardo sua autorização antes de aplicar qualquer alteração em produção.**
