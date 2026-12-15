# Plano de publicação — adoção do CCZ

**Commit a publicar:** o **HEAD da branch `main`** no momento do push
(o plano não cita hash: conferir com `git rev-parse HEAD` antes de enviar)
**Base remota atual:** `15de82e` (`main`) — 3 commits à frente, ainda sem push
**Repositório:** github.com/inovacao-saude-muriae/portal-saude-digital

---

## Antes de começar

- [ ] Janela escolhida fora do horário de pico (a migração leva menos de 1 minuto; o deploy, alguns minutos).
- [ ] Acesso ao SQL Editor do Supabase **oficial** e ao painel da hospedagem.
- [ ] `VERIFICAR_PRODUCAO_LEITURA.sql` rodado e resultado guardado (linha de base).

## Ordem exata das operações

### Passo 1 — Backup (Supabase oficial → SQL Editor)

1. Abrir `BACKUP_PRODUCAO_ADOCAO.sql` e rodar inteiro.
2. Guardar o resultado da seção 4 (nomes das tabelas em `backup_privado` + contagens).
3. **Backup das fotografias (Storage):**
   - Painel do Supabase → **Storage** → bucket das fotos dos animais;
   - selecionar a pasta → **Download** (baixa um `.zip` com todos os arquivos);
   - guardar o `.zip` fora do computador de trabalho (Drive institucional, por exemplo);
   - alternativa por linha de comando, se preferir:
     ```bash
     supabase storage cp -r ss:///<bucket> ./backup-fotos-$(date +%F)
     ```
   - as fotos **não** são tocadas pela migração; o backup é uma garantia extra.

### Passo 2 — Migração (Supabase oficial → SQL Editor)

1. Abrir `supabase/supabase-adocao-status.sql` e rodar inteiro.
2. O arquivo é idempotente: se falhar no meio, ele desfaz tudo (roda dentro de `begin/commit`).
3. Rodar a conferência da seção 7 do próprio arquivo:
   ```sql
   select status_adocao, count(*) from public.ccz_animais group by 1;
   select count(*) from public.ccz_animais where status_adocao is null;   -- deve ser 0
   select origem, count(*) from public.ccz_animais_status_historico group by 1;
   ```
4. Comparar as contagens com a linha de base do Passo 1: **nenhum animal pode faltar**.

> Não usar `supabase/supabase-setup-homologacao.sql` no banco oficial: ele é do projeto de teste.

### Passo 3 — GitHub (push)

```bash
git push origin main
```

- **Atenção:** se a hospedagem estiver ligada ao repositório, este push **dispara o deploy
  automático**. Não há `vercel.json`, `netlify.toml` nem workflow em `.github/workflows`
  no repositório — ou seja, **o deploy automático, se existir, está configurado no painel
  da hospedagem**, não no código.
- Para publicar o banco e o código juntos, faça o Passo 2 imediatamente antes do push.
- Se quiser revisar antes de publicar, use uma branch:
  ```bash
  git push origin main:publicacao/adocao
  ```
  e abra o deploy a partir dela no painel.

### Passo 4 — Deploy

1. Painel da hospedagem → **Deployments**.
2. Confirmar que o deploy em execução é o do commit exibido por `git rev-parse HEAD` (HEAD da `main`).
3. Aguardar o status **Ready / Published**.
4. Se o deploy não disparar sozinho, usar **Redeploy** na branch `main`.

### Passo 5 — Verificação da publicação

Seguir o `CHECKLIST_POS_PUBLICACAO.md` inteiro (11 seções).
Mínimo indispensável:

- [ ] `/adocao` abre e lista os animais com fotos;
- [ ] login administrativo funciona;
- [ ] marcar um animal como adotado funciona e ele sai do portal;
- [ ] devolver ao público funciona;
- [ ] histórico registrou os dois movimentos;
- [ ] `PATCH /api/animais` sem token → 401; com cargo sem permissão → 403.

### Passo 6 — Rollback (somente se necessário)

Ordem inversa, para o código e o banco não ficarem descasados:

1. **Deploy**: painel da hospedagem → *Deployments* → promover a versão anterior
   (a que estava no ar antes deste push).
2. **Banco**: rodar `supabase/supabase-adocao-status-rollback.sql` no SQL Editor.
   - move o histórico para `backup_privado`;
   - remove as colunas de status e os índices criados;
   - restaura as políticas RLS anteriores;
   - **não apaga** animais, fotos nem solicitações.
3. **Conferir** `/adocao` e o painel.
4. Se precisar restaurar dados, as cópias estão em `backup_privado.*`
   (criadas no Passo 1).

> Regra: código novo exige banco novo. Se reverter o banco, reverta o deploy — e vice-versa.

## O que NÃO fazer

- Não rodar o setup de homologação no banco oficial.
- Não rodar `supabase-tabelas-policies.sql` em produção: ele é de projeto novo.
- Não apagar as tabelas `backup_privado.*` antes de encerrar a janela de observação.
- Não usar a chave secreta em nenhum lugar do site.

## Resumo em uma linha

Backup → migração → push → deploy → checklist → (rollback só se falhar).
