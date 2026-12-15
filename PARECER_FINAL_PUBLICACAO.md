# Parecer final — aptidão da funcionalidade para publicação

**Módulo:** "marcar animal como adotado" (CCZ) + proteção do campo `cargo`
**Data:** 15/12/2025
**HEAD da `main`:** `2a8ca81` (local, sem push)

---

## 1. Parecer

**Apto para publicação**, cumprida a etapa de backup descrita em
`PASSO_A_PASSO_BACKUP.md`.

Nenhum item ficou pendente de correção. As duas brechas de segurança
encontradas durante a preparação — elevação de privilégio pelo campo `cargo` e
elevação pelo metadado `user_metadata.cargo` na criação de conta — estão
fechadas e comprovadas por teste.

---

## 2. Resultado consolidado dos 68 testes reais

Todos executados contra o Supabase de **teste** (`vkolyqpxwogdpfcmscqm`),
nunca contra produção.

| Bateria | Testes | Resultado | Situação |
|---|---|---|---|
| Adoção: RLS, funções, concorrência, fotos, limpeza | 36 | 36 OK / 0 FALHA | reexecutada nesta rodada |
| Proteção do `cargo` (elevação, terceiros, anônimo, service_role) | 12 | 12 OK / 0 FALHA | reexecutada nesta rodada |
| `/api/usuarios` — GET/POST/PUT/DELETE com anônimo, sem permissão e administrador | 13 | 13 OK / 0 FALHA | reexecutada nesta rodada |
| Manipulação de metadados do Auth | 7 | 7 OK / 0 FALHA | reexecutada nesta rodada (1ª vez com a correção aplicada) |
| **Total** | **68** | **68 OK / 0 FALHA** | |

### O que cada bateria comprova

**36 de adoção** — visitante não altera, não cadastra e não exclui animal; não lê
histórico nem solicitações; funcionário CCZ altera o status com a própria sessão;
a função grava status, data, responsável e histórico na mesma transação; repetir
o mesmo status é recusado sem duplicar histórico; `adotado_por` é sempre o id da
sessão; animal adotado sai do portal público e volta ao ser disponibilizado;
três chamadas concorrentes consolidam uma única alteração e um único histórico;
fotos e animais existentes intactos.

**12 de proteção do cargo** — usuário `comunicacao` não se promove a admin nem a
ccz (`42501`) e não altera o cargo de terceiro; continua editando o próprio nome;
lê o próprio perfil; visitante sem sessão não altera nem lê `profiles`; o
servidor (`service_role`) continua trocando cargos; funcionário ccz autorizado
passa na função de status, `comunicacao` recebe `SEM_PERMISSAO`.

**13 de `/api/usuarios`** — os quatro métodos respondem `401` sem token, `403`
para quem não é gestor (inclusive funcionário `ccz`, que não gerencia usuários) e
`200` para administrador; a tentativa de `comunicacao` criar um admin ou se
promover é recusada **e o cargo permanece intacto** no banco.

**7 de metadados** — conta criada com `user_metadata.cargo = "admin"` nasce como
`comunicacao`; usuário comum que troca o próprio metadado não muda o cargo;
escrever `cargo` direto na tabela dá `42501`; todo usuário novo ganha perfil
automático e nenhum nasce administrador.

---

## 3. Administrador criando funcionários pelo painel

Comprovado no teste 6 da bateria de `/api/usuarios` (POST com administrador →
`200 success`) e no teste 8 da bateria do cargo (`service_role` altera `cargo`).

O fluxo continua correto mesmo com a trigger atribuindo `comunicacao` primeiro:

1. `POST /api/usuarios` valida a sessão em `/auth/v1/user` e o cargo do gestor.
2. Cria o usuário no Auth → a trigger `profiles_criar_perfil()` cria o perfil com
   `cargo = 'comunicacao'`.
3. Em seguida a rota faz `upsert` do perfil com o **cargo escolhido no formulário**
   (`admin`, `master`, `gestor`, `ccz`, `comunicacao`).
4. Se o `upsert` falhar, o usuário do Auth é removido para não ficar órfão.

A trigger só define o cargo **inicial**; ela não sobrescreve depois
(`on conflict do nothing`) e não interfere no `upsert` do servidor.

---

## 4. Login administrativo e adoção

- Login: validado em `/auth/v1/user` com o token da sessão; comprovado nos testes
  5 (lê o próprio perfil) e 9 (funcionário ccz autorizado).
- Adoção: os 36 testes rodaram **depois** da proteção do cargo, sem regressão.

---

## 5. Arquivos destinados à produção × regras homologadas

| Arquivo | Regra homologada no teste | Confere |
|---|---|---|
| `BACKUP_PRODUCAO_ADOCAO.sql` | cópia íntegra, schema isolado, RLS forçada, contagem origem × backup | sim (5 tabelas, 0 diferenças, idempotente) |
| `supabase/supabase-adocao-status.sql` | autorização por `auth.uid()`; cargos admin/master/gestor/ccz; `SECURITY DEFINER` com `search_path` fixo; `FOR UPDATE`; cast `::text` no id; `revoke` de public/anon | sim (7 de 7 trechos conferidos) |
| `SUPABASE_PROTEGER_CARGOS.sql` | `revoke update` de tabela + `grant update (nome, usuario, email)`; trigger `profiles_proteger_cargo`; cargo fixo na criação de perfil | sim (validado no PostgreSQL local, 0 erros, idempotente) |
| `VERIFICAR_PRIVILEGIOS_PROFILES.sql` | somente leitura, devolve veredito em JSON | sim (não escreve) |

---

## 6. Riscos residuais

| Risco | Mitigação |
|---|---|
| Alguém com a `service_role` key altera cargos | A chave é secreta e fica só no servidor; o painel exige sessão de gestor |
| Migração falha no meio | `supabase-adocao-status.sql` é transacional; reversão pareada disponível |
| Fotos perdidas | Backup do bucket antes da migração; a migração não toca no Storage |
| Deploy antes do SQL | Ordem fixada em `ORDEM_SQL_PRODUCAO.md`: SQL primeiro, deploy depois |

---

## 7. Encerramento

Etapa de desenvolvimento **encerrada**. Nada foi enviado ao GitHub, nada rodou em
produção, nenhum deploy foi feito. A publicação depende da sua autorização e
segue a ordem de `ORDEM_SQL_PRODUCAO.md`.
