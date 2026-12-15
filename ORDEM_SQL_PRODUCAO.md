# Ordem definitiva dos arquivos SQL em produção

> **Estado em que este documento foi escrito** (conferir com `git rev-parse HEAD`):
> HEAD da `main` = `1151e5c`, mais o commit desta revisão.
> Projeto de TESTE (`vkolyqpxwogdpfcmscqm`) já com a proteção de `cargo`
> aplicada e validada. Produção **intacta**: nada foi rodado nela.
> Nenhum push e nenhum deploy foram feitos.

Executar **nesta ordem**, no SQL Editor do Supabase oficial.
Cada etapa é independente: pare e confira o resultado antes de seguir.

| # | Arquivo | O que faz | Reversão | Quando |
|---|---|---|---|---|
| 0 | `VERIFICAR_PRODUCAO_LEITURA.sql` | diagnóstico somente leitura (JSON único, 11 chaves) | não se aplica (não escreve) | antes de tudo |
| 1 | `BACKUP_PRODUCAO_ADOCAO.sql` | copia as tabelas do módulo para `backup_privado` e confere contagem origem × backup | não se aplica (não altera dados existentes) | antes da migração |
| 1b | — (painel → Storage) | baixa o bucket `ccz` (39 fotos) — ver `BACKUP_FOTOS_CCZ.md` | — | junto do passo 1 |
| 2 | `supabase/supabase-adocao-status.sql` | colunas de status, histórico, funções e RLS do módulo | `supabase/supabase-adocao-status-rollback.sql` | após o backup conferido |
| 3 | `SUPABASE_PROTEGER_CARGOS.sql` | fecha a elevação de privilégio em `profiles.cargo` **e** corrige a trigger de criação de perfil (cargo não vem mais dos metadados) | `SUPABASE_PROTEGER_CARGOS_ROLLBACK.sql` | após o passo 2 |
| 4 | `VERIFICAR_PRIVILEGIOS_PROFILES.sql` | confere que a brecha fechou (grants, colunas, trigger, cargos) | não se aplica (não escreve) | após o passo 3 |

## O que já está validado (e onde)

| Verificação | Onde rodou | Resultado |
|---|---|---|
| 36 testes reais de adoção (RLS, funções, concorrência, fotos) | Supabase de teste | **36 OK / 0 FALHA** |
| 12 testes de proteção do `cargo` | Supabase de teste | **12 OK / 0 FALHA** |
| 13 testes dos 4 métodos de `/api/usuarios` (anônimo, sem permissão, administrador) | servidor local com o código novo + Supabase de teste | **13 OK / 0 FALHA** |
| Cargo por metadados do Auth | Supabase de teste | brecha **encontrada e corrigida** (ver abaixo) |
| `SUPABASE_PROTEGER_CARGOS.sql` e `EXECUTAR_NO_SUPABASE_TESTE_CARGOS.sql` | PostgreSQL local | 0 erros, idempotentes na 2ª execução |

### A brecha de metadados (passo 3)

A função `public.profiles_criar_perfil()` gravava o cargo lendo
`raw_user_meta_data ->> 'cargo'` — campo que o **próprio usuário** escreve.
Quem criasse a conta informando `{"cargo":"admin"}` nascia administrador.

A partir do passo 3 a função ignora os metadados e grava **sempre**
`'comunicacao'`. Cargos são definidos depois, pelo painel `/api/usuarios`,
que exige sessão de administrador. A conferência 6.5 do arquivo comprova
(`ainda_le_cargo_dos_metadados = false`).

## Depois do SQL, o deploy do código

O código novo (`/api/usuarios` exigindo token de administrador, o painel
enviando o token e a validação de sessão por `/auth/v1/user`) e o passo 3
**andam juntos**:

- sem o passo 3, a brecha do `cargo` continua aberta no banco;
- sem o código novo, a rota `/api/usuarios` continua aberta a qualquer visitante.

Ordem: **passo 3 aplicado → push → deploy**.

## Ordem de reversão

Inversa, sempre pareada:

1. **Deploy**: voltar para a versão anterior no painel da hospedagem.
2. `SUPABASE_PROTEGER_CARGOS_ROLLBACK.sql` (reabre a brecha — só com o deploy revertido).
3. `supabase/supabase-adocao-status-rollback.sql` (se a migração também precisar sair).
4. As cópias de `backup_privado` continuam intactas para recuperar dados.

> Regra: código novo exige banco novo; banco revertido exige código revertido.

## O que **nunca** rodar em produção

- `supabase/supabase-setup-homologacao.sql` (projeto de teste)
- `EXECUTAR_NO_SUPABASE_TESTE.sql`, `EXECUTAR_NO_SUPABASE_TESTE_CARGOS.sql` e
  `APLICAR_CORRECAO_METADADOS_TESTE.sql` (teste)
- `supabase/supabase-tabelas-policies.sql` (é de projeto novo; pode recriar políticas)
- `banco-local/` e `scripts/homolog/` (não vão para produção)
