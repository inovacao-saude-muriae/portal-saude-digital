# APLICAR E PUBLICAR — STATUS DE ADOÇÃO DO CCZ

Passo a passo para aplicar a migração e publicar a funcionalidade com segurança.
**Nada foi aplicado em produção.** Todos os comandos abaixo dependem da sua
autorização.

## 0. Antes de começar

- Peça/garanta um projeto **Supabase de teste** (pode ser o mesmo de homologação).
- Nunca use a `service_role` de produção em ambiente local ou em teste.
- Confirme o estado atual do banco de produção com as consultas da seção 1.

## 1. Fotografar o estado atual (produção, somente leitura)

No SQL Editor do Supabase de produção, rode e guarde o resultado:

```sql
select count(*) as total_animais, count(foto) as com_foto from public.ccz_animais;
select count(*) as total_solicitacoes from public.adocao_solicitacoes;
select tablename, policyname, cmd, roles
  from pg_policies
 where tablename in ('ccz_animais','adocao_solicitacoes')
 order by 1,2;
select column_name, data_type, is_nullable
  from information_schema.columns
 where table_schema = 'public' and table_name = 'ccz_animais'
 order by ordinal_position;
```

Anote: **total de animais**, **quantos têm foto**, **total de solicitações**.
Esses números serão comparados depois da migração.

## 2. Aplicar no ambiente de TESTE

1. Abra `supabase/supabase-adocao-status.sql` e rode inteiro no SQL Editor do
   projeto de teste (ele está dentro de uma transação: ou aplica tudo, ou nada).
2. Rode as conferências do final do arquivo:
   ```sql
   select status_adocao, count(*) from public.ccz_animais group by 1;
   select count(*) from public.ccz_animais where status_adocao is null;   -- deve ser 0
   select origem, count(*) from public.ccz_animais_status_historico group by 1;
   select tablename, policyname, cmd, roles from pg_policies
    where tablename in ('ccz_animais','ccz_animais_status_historico','adocao_solicitacoes')
    order by 1,2;
   ```
3. Rode os testes reais de banco:
   - SQL Editor → `supabase/testes/rls-funcoes.sql` (roda tudo em transação e
     desfaz no final; cada linha sai OK/FALHA).
   - Terminal → `npm run test:adocao:real` com `SUPABASE_TESTE_URL`,
     `SUPABASE_TESTE_ANON_KEY` e `SUPABASE_TESTE_SERVICE_KEY` do projeto de teste.
4. Só siga para o passo 3 se **todas** as linhas saírem OK.

## 3. Publicar o código (teste/homologação)

```bash
git status                 # conferir o que vai entrar
git checkout -b feat/adocao-status-animal
git add src supabase scripts package.json MATRIZ_PERMISSOES.md STATUS_ADOCAO_ANIMAIS.md ENTREGA_ADOCAO_STATUS.md
git commit -m "feat(ccz): status de adocao com historico, RLS e funcoes atomicas"
```

> **Não enviei nada ao GitHub** — o commit/push é seu, quando autorizar.

Deploy do app (Vercel ou o ambiente usado pelo portal) com as variáveis já
existentes (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`).

## 4. Validar no ambiente publicado (teste/homologação)

Checklist manual, com um usuário `ccz` e um usuário `comunicacao`:

| # | Ação | Esperado |
|---|---|---|
| 1 | Portal `/adocao` | Só animais disponíveis |
| 2 | Portal `/busca` | Só animais disponíveis |
| 3 | Painel `/admin/adocao` com cargo `ccz` | Lista todos, com filtros e contadores |
| 4 | Clicar em "Marcar como adotado" e confirmar | Animal sai do portal, badge muda, data aparece |
| 5 | Clicar de novo no botão (duplo clique) | Aviso de que já está com este status; nenhum histórico duplicado |
| 6 | "Disponibilizar novamente" | Animal volta ao portal |
| 7 | Editar cadastro de um animal adotado | Dados mudam; status continua adotado |
| 8 | Excluir animal | Some do painel; histórico dele continua no banco |
| 9 | Upload de foto no cadastro | Foto aparece no portal |
| 10 | Formulário público de adoção | Solicitação registrada |
| 11 | Solicitação para animal adotado (via API/aba antiga) | Recusada com mensagem clara |
| 12 | Painel `/admin/adocao-solicitacoes` | Lista com CPF/telefone (só cargo autorizado) |
| 13 | Login com cargo `comunicacao` em `/admin/adocao` | Redirecionado, sem acesso |
| 14 | Aba anônima: `https://SEU-PROJETO.supabase.co/rest/v1/ccz_animais?select=*` com a chave pública | Só animais disponíveis, sem colunas internas |
| 15 | Aba anônima: mesma URL em `ccz_animais_status_historico` | Lista vazia |

## 5. Aplicar em PRODUÇÃO (só com autorização expressa)

1. Repita o passo 1 (fotografia) imediatamente antes.
2. Rode `supabase/supabase-adocao-status.sql` no SQL Editor de produção.
3. Compare com a fotografia: **o número de animais deve ser exatamente o mesmo**,
   o número de solicitações também, e `status_adocao` nulo deve ser 0.
4. Publique o código (passo 3) imediatamente depois. Se a migração ficar antes do
   código por muito tempo, a tela antiga continua funcionando (ela não usa as
   colunas novas), mas o portal passa a esconder os adotados.
5. Rode os itens 1 a 15 do checklist no ambiente de produção.

## 6. Reversão

Se algo der errado:

1. Publique a versão anterior do código.
2. Rode `supabase/supabase-adocao-status-rollback.sql` no SQL Editor.
3. Confirme: `select count(*) from public.ccz_animais;` igual ao da fotografia, e
   `select count(*) from public.ccz_animais_status_historico_backup;` com o
   histórico preservado em tabela de backup.

A reversão **não apaga** animais, fotos nem solicitações. Ela devolve as
políticas públicas antigas (que são inseguras — é o estado anterior, não um
estado recomendado).

## 7. Ponto de atenção na ordem

As políticas novas são mais restritivas que as antigas. Se a migração for
aplicada **antes** do código novo, a tela antiga do painel continua
funcionando (ela já envia o token do administrador na gravação direta), mas o
formulário público de adoção passa a depender da função
`ccz_abrir_solicitacao_adocao`. Por isso a janela ideal é curta: **migração e
código juntos**, na mesma janela de manutenção.
