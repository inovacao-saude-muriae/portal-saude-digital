# Relatório definitivo de publicação

**Projeto:** Portal Saúde Digital Muriaé
**Repositório:** `inovacao-saude-muriae/portal-saude-digital`
**Data:** 15/12/2025
**HEAD publicado:** `712e71a`
**Site:** https://saudedigitalmuriae.com.br

---

## 1. Publicação

| Etapa | Estado |
|---|---|
| Push para `origin/main` | concluído — `15de82e..80df3ca` (17 commits) e depois `80df3ca..712e71a` |
| Deploy | concluído — o código novo está no ar |
| Migração de produção | concluída por você antes do push |
| HEAD local = remoto | `712e71af90fc97cfec401e2d25fd25df7c579bfb` |

---

## 2. Um problema encontrado **depois** do primeiro push, já corrigido

A migração concedeu `SELECT` por coluna em `ccz_animais` para `anon` e **revogou
`status_adocao`** (coluna interna). A rota pública `/api/animais` filtrava por
essa coluna com a chave pública:

```
GET /api/animais → 500 {"error":"permission denied for table ccz_animais"}
```

O portal ficaria sem a página de adoção. Corrigido em `712e71a`: a visita
continua lendo com a chave pública (só as colunas públicas) e o **filtro por
status é aplicado no servidor**. O modo administrativo não mudou — usa
`service_role`.

Teste de regressão criado (`scripts/testes/animais-publico.mjs`): **4 OK / 0 FALHA**.

---

## 3. Validação em produção

| # | Item | Resultado |
|---|---|---|
| 1 | Página inicial | **200** |
| 2 | Página pública de adoção | **200** — `/api/animais` devolve **39 animais, 39 com foto** |
| 3 | Login administrativo | `/admin/login` **200**, formulário presente; leitura do próprio perfil coberta pela política `profiles_select_proprio` |
| 4 | Botão "Marcar como adotado" | presente no painel `/admin/adocao`; a rota que executa exige sessão (`/api/animais` com token inválido → **401**) |
| 5 | Filtros e contadores | `?status=disponivel` → 39; `?especie=Cachorro` → 39; página renderiza filtros Todos/Cachorro/Gato |
| 6 | Solicitações de adoção | `/api/adocao-solicitacoes` sem token → **401** (protegida); preservada no banco conforme sua conferência |
| 7 | `/api/usuarios` sem autenticação | **401** `"Autenticação necessária."` — era **200 devolvendo a lista** antes do deploy |
| 8 | Operações administrativas não autorizadas | POST **401**, PUT **401**, DELETE **401**, token falso **401** |
| 9 | Demais páginas públicas | `/`, `/adocao`, `/busca`, `/calendario-vacinal`, `/contatos`, `/eventos`, `/noticias`, `/ouvidoria`, `/secretaria`, `/servicos` — **todas 200** |

Nenhum animal real foi marcado como adotado durante os testes.

---

## 4. Dados preservados (sua conferência, após a migração)

- 39 animais, 39 disponíveis, 39 fotografias
- 1 solicitação de adoção
- 39 registros iniciais no histórico
- 4 perfis (1 admin, 1 ccz, 2 comunicacao) e 4 usuários no Auth
- cinco indicadores de segurança `true`
- backup privado preservado

> Sobre a "divergência" do relatório de usuários: era a consulta agrupando por
> cargo — 3 cargos distintos para 4 usuários. Está correto.

---

## 5. Comportamento esperado a partir de agora

| Ponto | Observação |
|---|---|
| Leitura de `profiles` pelo visitante | **bloqueada** (era pública). O portal não precisa dela: só o painel lê o próprio perfil |
| `select *` em `ccz_animais` com a chave pública | recusado — a API usa lista explícita de campos |
| Colunas internas (`status_adocao`, `adotado_por`) | não trafegam para o visitante |
| Cargo de usuário | só muda por administrador, via painel |

---

## 6. Rollback, se necessário

1. Deploy anterior no painel da hospedagem
2. `SUPABASE_PROTEGER_CARGOS_ROLLBACK.sql`
3. `supabase/supabase-adocao-status-rollback.sql`

Detalhes em `PLANO_ROLLBACK.md`. As cópias em `backup_privado` continuam intactas.

---

## 7. Parecer

**Publicação concluída com sucesso.** Módulo de adoção no ar, com status e
histórico controlados no servidor, e a rota de usuários fechada para visitantes.
A etapa de desenvolvimento e publicação está encerrada.
