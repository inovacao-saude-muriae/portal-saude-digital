# Relatório final — homologação no Supabase hospedado

**Projeto:** portal-saude-digital · módulo de adoção do CCZ
**Projeto Supabase de teste:** `https://vkolyqpxwogdpfcmscqm.supabase.co`
**Data:** 2026-06-05

---

## Resultado: **36 OK / 0 FALHA / 0 PENDENTE**

Testes reais executados no projeto Supabase de teste, com sessão autenticada de
verdade. Nenhum dado de produção foi tocado.

---

## 1. Como a prova foi feita

- **Credenciais** carregadas automaticamente do arquivo externo
  `C:/Users/Jefinny/.portal-saude-teste.env` por `scripts/testes/_env-supabase.mjs`
  (nenhum valor impresso).
- **Funcionário de teste**: o próprio script cria um usuário no Supabase Auth com
  senha aleatória (`randomBytes`), grava `profiles.cargo = 'ccz'`, autentica com
  `signInWithPassword` e envia o `access_token` no cabeçalho `Authorization` —
  o mesmo caminho do painel.
- **Usuário sem permissão**: segundo usuário temporário com cargo `comunicacao`.
- **Chave de serviço** usada apenas para preparar e limpar dados.
- **Limpeza**: ao final, animais, histórico, solicitações e usuários temporários
  são apagados; o próprio teste confere que não sobrou nada.

## 2. Resultado por requisito

| Requisito pedido | Teste executado | Resultado |
|---|---|---|
| Registro permanente da adoção | "função altera o status com a própria sessão" + "adoção grava a data" | OK |
| Identificação correta do funcionário | "adotado_por recebe o id do funcionário da sessão" + "histórico registra o funcionário e a origem administrativa" | OK |
| Preservação do cadastro e das fotografias | "nenhum animal existente desapareceu" + "fotos dos animais existentes intactas" | OK |
| Retirada do animal do portal público | "animal adotado sai do portal público" | OK |
| Disponibilização novamente | "animal disponibilizado volta a aparecer no portal" | OK |
| Preservação do histórico | "histórico preserva todos os ciclos do animal" + "repetir o mesmo status não duplica histórico" | OK |
| Bloqueio de usuários sem autorização | "usuário autenticado sem cargo do CCZ não altera o status" + "o animal não mudou de status depois da tentativa" | OK |
| Bloqueio de chamadas sem sessão | "chave pública sem sessão não altera o status" + "anon não executa ccz_alterar_status_adocao" | OK |
| Integridade transacional | "função grava o histórico na mesma transação" + "três chamadas concorrentes: apenas uma consolida" + "chamadas concorrentes geram UM único histórico" | OK |
| Responsável não vem do corpo | "responsável gravado é o da sessão, não um id externo" | OK |

## 3. Outros testes da mesma bateria (todos OK)

- `anon` não enxerga animal adotado e vê apenas `disponivel`;
- `anon` não altera, não cadastra e não exclui na tabela;
- `anon` não lê histórico nem solicitações de adoção (dados pessoais protegidos);
- `anon` não executa a função de alteração de status;
- último registro do histórico bate com o status atual do animal;
- constraint de consistência (adotado exige data; disponível não tem data);
- todos os animais classificados, sem status nulo;
- limpeza: animais, histórico e usuários temporários removidos.

## 4. Estado do projeto de teste depois da bateria

| Tabela | Linhas |
|---|---|
| `ccz_animais` | 0 |
| `adocao_solicitacoes` | 0 |
| `ccz_animais_status_historico` | 0 |
| `profiles` | 1 (o usuário que você cadastrou: `ccz.teste@exemplo.gov.br`) |
| Auth | 1 usuário (`ccz.teste@exemplo.gov.br`) — nenhum temporário |

## 5. Testes complementares

| Verificação | Resultado |
|---|---|
| Simulados (`test:adocao`) | 27 OK / 0 FALHA |
| Unitários (`test:adocao:unit`) | 30 OK / 0 FALHA |
| Segurança (`test:adocao:seguranca`) | 24 OK / 0 FALHA |
| Bateria PostgreSQL local (RLS + funções) | 39 OK / 0 FALHA |
| ESLint | sem erros |
| `npm run build` | OK |

## 6. Correção aplicada na função (definitiva)

`public.ccz_alterar_status_adocao` autoriza **exclusivamente** pela sessão:

```
1. auth.uid() nulo?                                  → NAO_AUTENTICADO
2. cargo em profiles não é admin/master/gestor/ccz?  → SEM_PERMISSAO
3. status não é adotado/disponivel?                  → STATUS_INVALIDO
4. trava a linha (FOR UPDATE) e grava status + data + adotado_por + histórico
```

`current_user` e `session_user` **não** são usados como autorização (qualquer um
pode executar `SET ROLE`). Chamada sem JWT de usuário é recusada — inclusive com
a chave de serviço, que é o comportamento esperado: o portal envia o JWT do
funcionário.

Mesma definição em: `supabase/supabase-setup-homologacao.sql`,
`supabase/supabase-adocao-status.sql` (migração de produção) e
`EXECUTAR_NO_SUPABASE_TESTE.sql`.

## 7. Apta para produção?

**Sim, para o módulo de adoção**, cumpridas as etapas de publicação:

1. backup do banco de produção;
2. aplicar a migração `supabase/supabase-adocao-status.sql` em produção;
3. deploy da aplicação (a versão publicada continua funcionando durante a janela);
4. conferência pós-publicação (ver `PLANO_PUBLICACAO_ADOCAO.md`).

Ressalvas que permanecem e não bloqueiam:

- confirmar se algum sistema externo lê `ccz_animais` com `select *` e chave
  pública (a leitura por coluna já está restrita aos campos públicos);
- a bateria `supabase/testes/rls-funcoes.sql` continua sendo de `psql`
  (não roda no SQL Editor); a prova equivalente foi feita em PostgreSQL local e
  pelos testes reais acima.

**Nada foi enviado ao GitHub, nenhum deploy foi feito e o banco de produção não
foi alterado.**
