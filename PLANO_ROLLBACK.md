# Procedimento de rollback — publicação do módulo de adoção

Vale para o dia da publicação. Todos os passos são reversíveis e pareados:
**código novo exige banco novo; banco revertido exige código revertido.**

## Antes de tudo: o retrato do banco

Rode `VERIFICAR_ROLLBACK_PRONTO.sql` no SQL Editor de produção **imediatamente
antes** de aplicar a migração. Ele é somente leitura e devolve um JSON com:

- colunas de status existentes em `ccz_animais`;
- se a tabela de histórico existe;
- funções do módulo presentes;
- trigger `profiles_proteger_cargo` ativa;
- privilégios de `UPDATE` na tabela `profiles`;
- **contagem das cópias em `backup_privado`** (as tabelas têm carimbo de data/hora).

Guarde a saída. É o que permite decidir o que precisa ser desfeito.

## Ordem de reversão (de trás para frente)

| # | Ação | Comando / arquivo |
|---|---|---|
| 1 | **Deploy** volta para a versão anterior | painel da hospedagem → *Deployments* → *Promote* no deploy anterior |
| 2 | Proteção do `cargo` sai | `SUPABASE_PROTEGER_CARGOS_ROLLBACK.sql` |
| 3 | Migração do módulo sai (só se necessário) | `supabase/supabase-adocao-status-rollback.sql` |
| 4 | Dados | as cópias em `backup_privado` continuam intactas para restauração |

Os dois arquivos de rollback foram executados no PostgreSQL local: **0 erros**.

## Quando reverter cada etapa

| Sintoma | O que reverter |
|---|---|
| Site fora do ar ou erro no deploy | apenas o passo 1 (deploy) |
| Login ou painel de usuários falhando | passo 1; se persistir, passo 2 |
| Módulo de adoção com erro grave | passos 1 → 3 |
| Precisa voltar tudo ao estado original | 1 → 2 → 3, nessa ordem |

## Restaurar dados a partir do backup

O backup fica no schema `backup_privado`, invisível pela API. Para restaurar,
sempre a partir da tabela **mais recente** (carimbo no nome):

```sql
-- exemplo: animais
select count(*) from backup_privado.ccz_animais_AAAAMMDD_HHMM;
```

Se for preciso repor os dados:

```sql
begin;
delete from public.ccz_animais;                       -- só com autorização expressa
insert into public.ccz_animais
select * from backup_privado.ccz_animais_AAAAMMDD_HHMM;
commit;
```

> `delete` só é executado com autorização explícita. Em dúvida, restaure em uma
> tabela separada e compare antes.

## Estado do portal antes da publicação (medido em 15/12/2025)

| Item | Estado |
|---|---|
| `https://saudedigitalmuriae.com.br/` | HTTP 200 — no ar |
| `https://saudedigitalmuriae.com.br/adocao` | HTTP 200 — no ar |
| `GET /api/usuarios` **sem token** | **HTTP 200 devolvendo a lista de usuários** — a versão em produção ainda é a antiga, sem a exigência de administrador |

Esse último ponto é a razão de o deploy andar **junto** com o passo 2: até o
deploy, qualquer visitante consegue ler nome, usuário, e-mail e cargo da equipe
pela rota `/api/usuarios`. A correção já está commitada e testada; falta apenas
publicar.

## O que **não** é afetado pelo rollback

- As **39 fotos** do bucket `ccz` — a migração não toca no Storage.
- Os usuários do Auth — nenhum é criado, alterado ou removido pela migração.
- As políticas RLS das outras tabelas do portal.

## Depois de reverter

Rode `VERIFICAR_ROLLBACK_PRONTO.sql` de novo e compare com o retrato guardado:
as colunas de status devem ter sumido, a tabela de histórico não deve existir e
a trigger de proteção deve estar inativa. Se o retrato voltou ao original, a
reversão está completa.
