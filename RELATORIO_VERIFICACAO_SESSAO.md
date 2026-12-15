# Verificação: quem pode marcar animal como adotado

**Projeto:** portal-saude-digital · módulo de adoção do CCZ
**Pergunta:** as 7 falhas dos testes reais aconteceram porque o teste usava a chave secreta em vez do JWT do funcionário?

---

## Resposta curta

**Em parte sim, mas não só isso.** Duas coisas diferentes estavam misturadas:

| # | O que acontecia | É a causa das 7 falhas? |
|---|---|---|
| 1 | O teste chamava a função com a **chave secreta** (service_role), sem JWT de funcionário | **Sim** — a função recusava com `NAO_AUTENTICADO` |
| 2 | A função aceitava qualquer chamada **sem sessão** desde que o papel do banco fosse `service_role`/`postgres` | **Sim, e era um risco** — `SET ROLE` na própria conexão produziria o mesmo papel |

Ou seja: o teste estava no caminho errado, e a função tinha uma brecha real.

## 1. O teste agora usa a sessão do funcionário

O script passou a fazer o mesmo caminho do painel:

1. `signInWithPassword` com o e-mail do funcionário CCZ e a senha de teste;
2. o `access_token` vai no cabeçalho `Authorization: Bearer …`;
3. a função lê `auth.uid()` **desse token** e grava `adotado_por = auth.uid()`.

A chave secreta continua sendo usada **só** para preparar e limpar os dados de teste — nunca para autorizar a alteração.

## 2. A função não autoriza mais por papel de banco

`current_user` e `session_user` **não** são mais prova de autorização: qualquer usuário pode executar `SET ROLE` ou `SET SESSION AUTHORIZATION` na própria conexão, então o papel não identifica ninguém.

Regra agora (idêntica em `supabase/supabase-setup-homologacao.sql`, `supabase/supabase-adocao-status.sql` e `EXECUTAR_NO_SUPABASE_TESTE.sql`):

```
1. auth.uid() nulo?                      → NAO_AUTENTICADO
2. cargo em profiles não é admin/master/gestor/ccz? → SEM_PERMISSAO
3. status não é adotado/disponivel?      → STATUS_INVALIDO
4. trava a linha (FOR UPDATE), grava status + data + adotado_por + histórico
```

Consequência assumida: chamada sem JWT de usuário é **recusada**, inclusive a da chave de serviço. O portal já valida o funcionário em `src/lib/authAdmin.js` (`auth.getUser` + `profiles.cargo`) e envia o JWT dele — a função confere de novo no banco.

## 3. Prova local (PostgreSQL real, RLS ativo)

Base nova criada com o `supabase-setup-homologacao.sql`, `auth.uid()` simulando o JWT como o Supabase faz:

- **39 OK / 0 FALHA** na bateria completa (`banco-local/01-testes-rls.sql`);
- reexecutando o setup na mesma base: **39 OK / 0 FALHA** (idempotente);
- `EXECUTAR_NO_SUPABASE_TESTE.sql` aplicado sobre a base: **39 OK / 0 FALHA**.

Testes que cobrem exatamente os pontos pedidos:

| Pedido | Teste | Resultado |
|---|---|---|
| funcionário CCZ altera com a própria sessão | "ccz altera o status (função)" | OK |
| `adotado_por` = funcionário da sessão | "status, data e responsável gravados" | OK |
| id do corpo da requisição é ignorado | "usuário do corpo da requisição é ignorado (usa a sessão)" | OK |
| usuário sem permissão não altera | "comunicação não altera o status" e "usuário autenticado sem perfil é recusado" | OK |
| chave pública não altera | "anon NÃO pode executar a alteração de status" | OK |
| histórico e status na mesma transação | "histórico gravado na mesma transação" | OK |

## 4. Ambiente hospedado — o que falta

| Item | Situação |
|---|---|
| Credenciais carregadas automaticamente | **OK** — `scripts/testes/_env-supabase.mjs` lê `C:/Users/Jefinny/.portal-saude-teste.env` sem imprimir valores |
| Chave secreta e publishable reconhecidas | **OK** |
| Sessão do funcionário `ccz.teste@exemplo.gov.br` | **PENDENTE** — falta a senha de teste (`SUPABASE_TESTE_SENHA`) |
| `EXECUTAR_NO_SUPABASE_TESTE.sql` aplicado no projeto de teste | **PENDENTE** — precisa ser rodado no SQL Editor |
| Testes reais de ponta a ponta no hospedado | **NÃO EXECUTADOS** |

O script agora **aborta** (em vez de marcar OK falso) quando não há sessão de funcionário: sem ela não é possível provar quem altera o status.

## 5. Arquivos

| Arquivo | Situação |
|---|---|
| `supabase/supabase-setup-homologacao.sql` | corrigido (sem autorização por papel) |
| `supabase/supabase-adocao-status.sql` | migração de produção — já exigia `auth.uid()`, sem autorização por papel |
| `EXECUTAR_NO_SUPABASE_TESTE.sql` | correção definitiva da função, gerada a partir do setup (sem tabelas) |
| `scripts/testes/_env-supabase.mjs` | carregamento automático das credenciais |
| `scripts/testes/adocao-supabase-real.mjs` | sessão real do funcionário + testes de negação + `adotado_por` |

Nenhum push, deploy ou alteração em produção foi feito.
