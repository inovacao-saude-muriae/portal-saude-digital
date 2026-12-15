# Análise: elevação de privilégios em `public.profiles`

Data: 15/12/2026 · Escopo: apenas o que afeta a autorização do módulo de adoção.

## Resumo

**Existe uma brecha real.** A política `profiles_update_proprio` permite que
qualquer usuário autenticado altere **o próprio `cargo`** — inclusive para
`admin`, `ccz`, `master` ou `gestor`. Com isso, qualquer pessoa com conta no
painel passa a ser autorizada no módulo de adoção.

**A migração não amplia o problema** (não cria nem altera política em
`profiles`), mas também **não o fecha**. Este é o único impedimento de
segurança encontrado antes da publicação.

## O que foi verificado

### Políticas em `profiles`

| Política | Operação | Papéis | USING | WITH CHECK |
|---|---|---|---|---|
| `profiles_select_proprio` | SELECT | authenticated | `id = auth.uid()` | — |
| `profiles_update_proprio` | UPDATE | authenticated | `id = auth.uid()` | `id = auth.uid()` |

A restrição é **por linha, não por coluna**: RLS não distingue `nome` de `cargo`.

### Privilégios efetivamente concedidos

- Tabela: `authenticated` tem `SELECT` e `UPDATE` em `profiles` (necessários
  para o painel ler o perfil e para as funções de cargo).
- **Não há `GRANT UPDATE (coluna)`** — ou seja, **não existe restrição por
  coluna**. O usuário pode alterar qualquer campo da própria linha.
- `anon` não tem privilégio algum (confirmado no banco oficial).
- Nenhuma trigger protege a coluna `cargo` (`existe_trigger_em_profiles = false`).

### Prova em banco local (PostgreSQL, réplica do schema)

Sessão de um usuário com cargo `comunicacao`, com `auth.uid()` = id dele:

```
ANTES   | comunicacao | autorizado_ccz = f
DEPOIS  | admin        | autorizado_ccz = t     <- ele mesmo trocou o cargo
```

E o isolamento entre linhas funciona: tentar alterar **outra pessoa** afeta
`0 linhas` (`UPDATE 0`).

### Por que isso alcança o módulo de adoção

`public.ccz_usuario_autorizado()` lê `profiles.cargo` do `auth.uid()`. Se o
usuário consegue mudar o próprio cargo, a função passa a autorizá-lo — e a
função de status grava `adotado_por` com o id dele, dando aparência de
operação legítima.

## O que **não** está em risco

- O `cargo` que o navegador guarda em `localStorage` **não vale nada**: o
  servidor (`src/lib/authAdmin.js`) revalida com `auth.getUser(token)` e lê o
  cargo do banco a cada requisição.
- Um usuário não consegue alterar o cargo de outra pessoa (RLS por linha).
- A chave pública (`anon`) não lê nem escreve `profiles`.
- A migração de adoção não toca em `profiles`.

## Correção proposta (mínima, fora da migração de adoção)

Aplicar **antes** ou **junto** com a migração, em um arquivo próprio:

```sql
-- 1. Ninguém edita o próprio cargo pelo navegador.
revoke update on public.profiles from authenticated;
grant update (nome, usuario, email) on public.profiles to authenticated;

-- 2. O servidor (service_role) continua podendo tudo — é ele que
--    troca cargo em /api/usuarios, depois de validar quem é admin.
```

- O painel atualiza nome/usuário/e-mail pelo navegador? Não: a edição de
  perfil em `/api/usuarios` já usa `service_role`. O `UPDATE` direto do
  navegador não é usado por nenhuma tela do portal.
- Efeito colateral: se algum dia houver tela de "meu perfil" no navegador,
  ela precisa passar por uma rota de API.

Alternativa (também mínima): trigger `before update on profiles` que rejeita
mudança de `cargo` quando `auth.uid()` não é nulo e o cargo atual do solicitante
não é `admin`.

**Decisão pendente:** aplicar junto com a publicação (recomendado) ou depois.
