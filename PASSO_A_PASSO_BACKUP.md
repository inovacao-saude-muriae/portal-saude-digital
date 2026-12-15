# Passo a passo do backup — produção (Supabase oficial)

Objetivo: guardar uma cópia fiel dos **39 animais**, da **solicitação de adoção**,
dos **perfis** e das **39 fotos** do bucket `ccz` **antes** de aplicar qualquer
migração. Nada aqui altera dados: o backup só copia.

Tempo estimado: 10 a 15 minutos.

---

## Passo 1 — Backup das tabelas (SQL)

1. Abra o **SQL Editor** do projeto **oficial** (produção) e confirme no topo que
   o projeto é o de produção, não o de teste.
2. Cole o conteúdo **inteiro** de `BACKUP_PRODUCAO_ADOCAO.sql` e clique em **Run**.
3. Leia os avisos (`NOTICE`) da saída. Para cada tabela deve aparecer:

```
NOTICE:  ccz_animais: origem=39 backup=39 -> OK
NOTICE:  adocao_solicitacoes: origem=1 backup=1 -> OK
NOTICE:  profiles: origem=<n> backup=<n> -> OK
NOTICE:  auth_users: origem=<n> backup=<n> -> OK
```

> Se aparecer **DIFERENTE** em qualquer linha, **pare** e me avise com o texto do
> aviso. Não siga para o passo 2.

4. O que o arquivo faz:
   - cria o schema `backup_privado` (fora dos *Exposed schemas*, invisível pela API);
   - liga e força RLS, remove todo privilégio de `public`, `anon` e `authenticated`;
   - copia `ccz_animais`, `adocao_solicitacoes`, `profiles` e de `auth.users`
     **apenas** `id` e `email` (sem senhas, sem metadados);
   - confere a contagem origem × backup de cada tabela.

5. Rodar de novo é seguro (idempotente): a segunda execução não duplica nada.

**Conferência final (opcional, só leitura):**

```sql
select (select count(*) from public.ccz_animais)          as animais,
       (select count(*) from backup_privado.ccz_animais)  as animais_backup,
       (select count(*) from public.adocao_solicitacoes)  as solicitacoes,
       (select count(*) from backup_privado.adocao_solicitacoes) as solicitacoes_backup;
```

Esperado em produção: `animais = animais_backup = 39` e `solicitacoes = solicitacoes_backup = 1`.

---

## Passo 2 — Backup das 39 fotos (bucket `ccz`)

### Opção A — pelo painel (recomendada)

1. No menu lateral do projeto oficial, abra **Storage**.
2. Entre no bucket **`ccz`**.
3. Clique nos **três pontos** do bucket → **Download** (o painel baixa um `.zip`
   com todos os arquivos).
4. Guarde o `.zip` fora do computador de trabalho (Drive institucional ou
   pendrive), com o nome `ccz-fotos-AAAA-MM-DD.zip`.

### Opção B — pela linha de comando (se tiver o Supabase CLI)

```bash
supabase login
supabase link --project-ref <REF_DO_PROJETO_OFICIAL>
supabase storage cp -r ss:///ccz ./backup-fotos-ccz
```

### Conferência

- O bucket deve ter **39 arquivos**, todos baixados.
- Confira também que as URLs das fotos continuam iguais: o backup **não move**
  nem renomeia arquivo, então o site segue funcionando.

---

## Passo 3 — Registro do que foi feito

Anote (num arquivo de texto ou no próprio Drive):

```
Data do backup: ____/____/______  hora: ____:____
Animais: 39 / 39 no backup
Solicitações: 1 / 1 no backup
Perfis: ____ / ____ no backup
Fotos: 39 / 39 baixadas
Arquivo das fotos: ______________________
Quem executou: __________________________
```

---

## O que **não** fazer nesta etapa

- Não rode a migração `supabase-adocao-status.sql` antes de o backup estar conferido.
- Não apague nem mova arquivos do bucket `ccz`.
- Não compartilhe o schema `backup_privado` com ninguém: ele não aparece na API
  justamente para ficar fora de alcance.
