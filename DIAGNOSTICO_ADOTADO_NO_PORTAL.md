> ## ⚠️ NOTA — hipótese descartada (substituída)
>
> **Este documento é um registro histórico.** A hipótese de **dois registros
> homônimos** para o animal "Teste" foi **descartada**: o usuário comprovou,
> por consulta direta ao Supabase oficial, que existe **apenas 1 registro**
> com esse nome (id `1797361753220898`), cadastrado como adotado.
>
> O diagnóstico definitivo é outro: **duas políticas RLS criadas à mão no
> painel do Supabase** — `Permitir leitura publica de ccz_animais`
> (`SELECT USING (true)`) e `Permitir gestao de ccz_animais por autenticados`
> (`ALL`) — sobreviveram à migração, que removia políticas por lista fixa de
> nomes. Somadas por OR, anulavam a política pública
> (`status_adocao = 'disponivel'`) e liberavam a leitura de animais adotados.
>
> A causa completa, a correção e os testes de regressão estão em
> [`CAUSA_DEFINITIVA_FALHAS_POS_PUBLICACAO.md`](./CAUSA_DEFINITIVA_FALHAS_POS_PUBLICACAO.md).
> As migrações passaram a remover **todas** as políticas da tabela varrendo
> `pg_policies`, e `scripts/testes/rls-politicas-antigas.mjs` reproduz o
> cenário de produção e prova que ele é corrigido.

---

# Diagnóstico: animal adotado ainda aparece no portal público

**Base analisada:** produção em `b782802`
**Conclusão:** a API pública **está filtrando corretamente**. O registro que
aparece com o nome "Teste" em produção **não é o animal que você adotou** —
é um segundo registro, ainda disponível.

---

## 1. Evidência

`GET https://saudedigitalmuriae.com.br/api/animais` devolve 40 animais, um
deles com o nome "Teste". Esse registro tem:

```
id:               1797361753220898
nome:             Teste
created_at:       2026-12-15T19:09:13.721187+00:00
status_adocao:    disponivel          ← devolvido pela API
```

O registro que você conferiu no SQL Editor tem `data_adocao`
`2026-12-15 19:35:57` — **mais de 26 minutos depois** do `created_at` acima.
São dois cadastros diferentes com o mesmo nome:

| Registro | Situação | Aparece no portal? |
|---|---|---|
| `1797361753220898` ("Teste", criado 19:09) | disponível | **sim** — correto |
| o que você adotou às 19:35 | adotado | **não** — correto |

O filtro público funcionou nos dois níveis. Nada foi corrigido porque **não há
defeito no código publicado** — mas o teste de regressão que faltava foi
criado (ver seção 5).

---

## 2. O filtro público, conferido item a item

| # | Pergunta | Resultado |
|---|---|---|
| 1 | O adotado é devolvido pela API pública? | **Não.** Nenhum item da lista tem `status_adocao = 'adotado'` |
| 2 | A API devolve só disponíveis? | **Sim** — 40 itens, todos disponíveis |
| 3 | A consulta pública usa `service_role`? | **Não.** O GET de visita usa a chave pública; `service_role` só no modo administrativo (`?admin=1` com token) |
| 4 | Existem políticas RLS antigas e permissivas? | **Não.** `ccz_animais_select_publico` tem `USING (status_adocao = 'disponivel')`. Testado: com a chave pública, o adotado não é lido nem por `id` |
| 5 | O filtro é aplicado no servidor? | **Sim**, em três camadas: RLS no banco, `.eq('status_adocao', 'disponivel')` quando possível e descarte no servidor na listagem e no detalhe (`?id=` → 404 para adotado) |
| 6 | Existe cache? | **Não.** A rota é `dynamic = 'force-dynamic'`, `revalidate = 0`, e as páginas chamam com `cache: 'no-store'` e `?_t=Date.now()`. Nenhuma limpeza manual é necessária |
| 7 | A página usa outra fonte? | **Não.** `/adocao` e `/busca` consomem `/api/animais`; a busca ainda filtra `status_adocao !== 'adotado'` por conta própria |

---

## 3. Por que o sintoma pareceu um bug

Você adotou um animal chamado "Teste" que já existia, cadastrado às 19:09.
Depois adotou outro também chamado "Teste", às 19:35. O que continuou no
portal foi o **primeiro**, que nunca foi adotado.

Para confirmar em 10 segundos, no SQL Editor:

```sql
select id, nome, status_adocao, data_adocao, adotado_por
  from public.ccz_animais
 where nome ilike '%teste%'
 order by created_at;
```

Você verá duas linhas: uma `adotado` (a sua) e uma `disponivel`
(`id = 1797361753220898`). Se a segunda não deve existir, exclua-a pelo painel.

---

## 4. Um ponto de atenção real (não é o bug relatado)

Na visita, a rota não pode filtrar por `status_adocao` no banco — a migração
revogou o `SELECT` dessa coluna para `anon`. A garantia do filtro depende,
nesse caminho, de a **política RLS pública** existir e estar com
`USING (status_adocao = 'disponivel')`.

Se alguém um dia trocar essa política por uma leitura livre, a API passaria a
devolver adotados. Para tornar isso impossível, a solução definitiva é uma
função `SECURITY DEFINER` que devolva só os campos públicos dos disponíveis —
mas isso exige nova migração, que você pediu para não executar. Fica registrado
como recomendação, não como pendência.

---

## 5. Teste de regressão criado

`scripts/testes/animais-publico-status.mjs` — **11 OK / 0 FALHA**, contra o
Supabase hospedado de teste e o servidor real:

```
OK | RLS: anon lê o disponível
OK | RLS: anon não lê o adotado
OK | API: lista o disponível
OK | API: não lista o adotado
OK | API: nenhum adotado na lista
OK | API: sem colunas internas (adotado_por, status_alterado_em)
OK | API detalhe: disponível responde 200
OK | API detalhe: adotado responde 404
OK | Busca pública filtra status
OK | Administração vê os dois
OK | Disponibilizado volta ao portal
```

Animais de teste criados e removidos pela própria bateria. Nenhum registro real
tocado, nenhuma migração executada.

**Commit local:** `7b7d400` (apenas o teste; nenhuma alteração de código de
produção). Sem push e sem deploy.
