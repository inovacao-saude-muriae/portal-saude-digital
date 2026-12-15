# Causa definitiva das falhas após a publicação

**Módulo:** adoção de animais do CCZ — Portal Saúde Digital Muriaé
**Período:** publicação de 15/12/2026
**Estado final:** funcionalidade validada em produção pelo usuário

Este documento registra as duas falhas encontradas depois do deploy, suas
causas reais, o que foi corrigido e o que foi feito para não repetirem.

---

## Falha 1 — "Sua sessão expirou" ao marcar animal como adotado

### Sintoma
Login e painel funcionavam; ao clicar em "Marcar como adotado", a tela
redirecionava para o login com "Sua sessão expirou. Entre novamente".

### Causa real
A rota `PATCH /api/animais` **validava** a sessão corretamente, mas chamava a
função `ccz_alterar_status_adocao` com o **cliente de serviço**. O
`service_role` não é um JWT de usuário: dentro da função, `auth.uid()` ficava
`null`, a função respondia `NAO_AUTENTICADO` e a rota convertia isso em
**HTTP 401**. A tela tratava todo 401 como sessão expirada.

A sessão nunca expirou — a identidade do funcionário era descartada no segundo
passo do fluxo.

### Correção (commit `b782802`)
- A função passou a ser chamada por um cliente com a **chave pública + o
  `Authorization` do funcionário**, então `auth.uid()` identifica quem marcou
  a adoção.
- `NAO_AUTENTICADO` deixou de virar 401 (é erro do servidor).
- A tela só encerra a sessão em 401 real, e aí limpa `auth_token`, `user_info`
  e a sessão do Supabase.
- O login só grava o token quando a sessão existe.

---

## Falha 2 — animal adotado continuava no portal público

### Sintoma
O animal "Teste" estava com `status_adocao = 'adotado'` no banco e continuava
sendo devolvido por `GET /api/animais` como `disponivel`.

### Causa real
Duas políticas RLS **criadas à mão no painel do Supabase**, fora das migrações,
sobreviveram porque a migração removia políticas por uma **lista fixa de nomes**:

| Política | Comando | Efeito |
|---|---|---|
| `Permitir leitura publica de ccz_animais` | `SELECT`, `USING (true)` | liberava a leitura de **todos** os animais |
| `Permitir gestao de ccz_animais por autenticados` | `ALL` | liberava leitura e escrita |

Políticas permissivas de `SELECT` são somadas por **OR**. Enquanto uma delas
existisse, a política homologada
`ccz_animais_select_publico USING (status_adocao = 'disponivel')` não tinha
efeito nenhum: o adotado era lido normalmente.

Isso também explica por que o código parecia correto: a API devolvia o valor do
banco, e o banco entregava o adotado como se fosse público.

### Correção (aplicada em produção pelo usuário + versionada neste commit)
- Remoção das duas políticas no projeto oficial.
- As migrações passaram a **remover todas as políticas da tabela por varredura
  em `pg_policies`**, não por lista de nomes.
- Reproduzido e comprovado em ambiente local: com as políticas antigas, a
  chave pública lia o adotado; depois da migração corrigida, não lê mais.

---

## Lições que ficaram no repositório

1. **Nunca remover políticas por lista fixa de nomes.** Política criada à mão
   no painel não aparece em nenhum arquivo e sobrevive a qualquer `DROP POLICY`
   por nome.
2. **RLS permissivo é OR.** Uma política `USING (true)` anula todas as outras
   restrições da mesma operação, sem aviso.
3. **Erro de servidor não é sessão expirada.** Códigos internos (`NAO_AUTENTICADO`
   vindo de função chamada com chave de serviço) não podem virar 401 na tela.
4. **Validação de sessão não basta.** Depois de validar o token, é preciso
   repassá-lo a quem grava o dado — senão `auth.uid()` se perde no caminho.
5. **Conferir o banco, não só o código.** Um diagnóstico correto exige ver as
   políticas efetivamente aplicadas (`pg_policies`), não as do arquivo.

---

## Testes de regressão criados

| Bateria | Cobertura | Resultado |
|---|---|---|
| `scripts/testes/adocao-unitarios.mjs` | código, migração e políticas no repositório | **39 OK / 0 FALHA** |
| `scripts/testes/animais-publico.mjs` | grants por coluna com a chave pública | **4 OK / 0 FALHA** |
| `scripts/testes/animais-publico-status.mjs` | RLS + API pública + detalhe + busca + administração | **11 OK / 0 FALHA** |
| `scripts/testes/rls-politicas-antigas.mjs` | reproduz as duas políticas de produção e prova que a migração as remove | **7 OK / 0 FALHA** |
| `scripts/testes/rpc-identidade.mjs` | identidade do funcionário na função de status | **15 OK / 0 FALHA** |

---

## Situação de produção (conferida)

- 40 animais no banco, 39 disponíveis, 1 adotado.
- `GET /api/animais` → 39 animais, **nenhum adotado**, o id do animal adotado
  não aparece.
- `GET /api/animais?id=<adotado>` → **404**.
- Rotas administrativas seguem exigindo sessão (401 sem token).
- Nenhum animal, foto, solicitação ou histórico foi removido.
