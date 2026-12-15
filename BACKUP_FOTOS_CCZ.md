# Backup das 39 fotografias do bucket `ccz`

As imagens **não** são copiadas pelo SQL: elas vivem no Storage. A migração de
adoção **não altera nem apaga arquivos**, mas o backup é a garantia de retorno.

## Opção A — painel do Supabase (recomendada, sem instalar nada)

1. Painel do Supabase → **Storage**.
2. Abrir o bucket **`ccz`**.
3. Selecionar a pasta raiz (caixa de seleção do topo) → **Download**.
4. O navegador baixa um `.zip` com os 39 arquivos.
5. Conferir: o `.zip` deve listar **39 arquivos**.
6. Guardar o `.zip` **fora** da máquina de trabalho (Drive institucional,
   pendrive da Secretaria) e nomear com a data: `fotos-ccz-AAAA-MM-DD.zip`.

> Limitação: se o bucket tiver subpastas, repetir o download em cada pasta e
> guardar tudo no mesmo `.zip` ou em `.zips` numerados.

## Opção B — linha de comando (se tiver o Supabase CLI)

```bash
# uma vez
supabase login
supabase link --project-ref <ref-do-projeto>

# backup (baixa a pasta inteira)
supabase storage cp -r ss:///ccz ./backup-fotos-ccz-$(date +%F)
```

Conferir a contagem:

```bash
find ./backup-fotos-ccz-* -type f | wc -l    # deve dar 39
```

## Opção C — conferência por URL (sem baixar)

As fotos estão em URLs públicas do bucket. Para conferir que todas respondem
**antes e depois** da migração:

```bash
# a lista de nomes vem do banco (não é dado pessoal: são fotos de animais)
# e cada URL deve responder 200
curl -s -o /dev/null -w "%{http_code}\n" "<url-da-foto>"
```

## Checklist do backup de fotos

- [ ] Bucket `ccz` tem **39 arquivos** (conferido no painel).
- [ ] `.zip` baixado e aberto com sucesso.
- [ ] Contagem dentro do `.zip` = **39**.
- [ ] Cópia guardada fora da máquina, com a data no nome.
- [ ] Nenhum arquivo foi renomeado, movido ou apagado no bucket.

## Depois da publicação

- [ ] `/adocao` mostra as fotos (nenhuma imagem quebrada).
- [ ] A contagem do bucket continua **39** (nenhuma foto perdida).
- [ ] A contagem "animais com foto" no banco continua **39**.
