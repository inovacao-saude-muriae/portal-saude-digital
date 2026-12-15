# Ordem definitiva dos arquivos SQL em produção

Executar **nesta ordem**, no SQL Editor do Supabase oficial.
Cada etapa é independente: pare e confira antes de seguir.

| # | Arquivo | O que faz | Reversão | Quando |
|---|---|---|---|---|
| 0 | `VERIFICAR_PRODUCAO_LEITURA.sql` | diagnóstico somente leitura (8 blocos em JSON) | não se aplica (não escreve) | antes de tudo |
| 1 | `BACKUP_PRODUCAO_ADOCAO.sql` | copia tabelas do módulo para `backup_privado` | não se aplica (não altera nada) | antes da migração |
| 1b | — (painel → Storage) | baixa o bucket `ccz` (39 fotos) | — | junto do passo 1 |
| 2 | `supabase/supabase-adocao-status.sql` | colunas de status, histórico, funções e RLS do módulo | `supabase/supabase-adocao-status-rollback.sql` | após o backup conferido |
| 3 | `SUPABASE_PROTEGER_CARGOS.sql` | fecha a elevação de privilégio em `profiles.cargo` | `SUPABASE_PROTEGER_CARGOS_ROLLBACK.sql` | após o passo 2 |
| 4 | `VERIFICAR_PRIVILEGIOS_PROFILES.sql` | confere que a brecha fechou | não se aplica (não escreve) | após o passo 3 |

## Depois do SQL, o deploy do código

O código novo (`/api/usuarios` exigindo token de administrador, e a página
enviando o token) **só funciona com o passo 3 aplicado**? Não: o código novo
funciona com ou sem ele — mas sem o passo 3 a brecha continua aberta, e sem o
código novo a rota `/api/usuarios` continua aberta a qualquer visitante.
Por isso **os dois andam juntos**: passo 3 aplicado → push → deploy.

## Ordem de reversão (se algo falhar)

Inverso, sempre pareado:

1. **Deploy**: voltar para a versão anterior no painel da hospedagem.
2. `SUPABASE_PROTEGER_CARGOS_ROLLBACK.sql` (reabre a brecha — só com o deploy revertido).
3. `supabase/supabase-adocao-status-rollback.sql` (se a migração também precisar sair).
4. As cópias de `backup_privado` continuam intactas para recuperar dados.

> Regra: código novo exige banco novo; banco revertido exige código revertido.

## O que **nunca** rodar em produção

- `supabase/supabase-setup-homologacao.sql` (projeto de teste)
- `EXECUTAR_NO_SUPABASE_TESTE.sql` e `EXECUTAR_NO_SUPABASE_TESTE_CARGOS.sql` (teste)
- `supabase/supabase-tabelas-policies.sql` (é de projeto novo; pode recriar políticas)
- `BANCO-LOCAL/` e `scripts/homolog/` (não vão para produção)
