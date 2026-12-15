# Checklist pós-publicação — adoção do CCZ

Marque cada item **depois** do deploy. Se algum falhar, ver a seção "Rollback".

## 1. Página pública de adoção

- [ ] `https://<portal>/adocao` abre sem erro e lista os animais.
- [ ] Os animais que já existiam aparecem (mesma quantidade de antes da migração).
- [ ] As fotografias carregam (nenhuma imagem quebrada).
- [ ] O filtro de espécie/sexo continua funcionando.
- [ ] Nenhum animal aparece duplicado.

## 2. Login administrativo

- [ ] `https://<portal>/admin` abre a tela de login.
- [ ] Login com usuário `ccz`, `admin`, `master` ou `gestor` funciona.
- [ ] Usuário com cargo `comunicacao` entra no sistema mas **não** vê o módulo de adoção.
- [ ] Recarregar a página mantém a sessão.

## 3. Cadastro e edição de animais

- [ ] Cadastrar um animal novo (nome, espécie, foto) salva e aparece na lista.
- [ ] Editar um animal existente mantém todos os campos e a foto.
- [ ] O animal recém-cadastrado aparece no portal público.

## 4. Botão "Marcar como adotado"

- [ ] O botão aparece no card do animal, no painel administrativo.
- [ ] Clicar uma vez marca como adotado (sem precisar recarregar).
- [ ] Clicar duas vezes rápido **não** duplica a ação (a segunda é recusada).
- [ ] A tela mostra o responsável e a data da adoção.

## 5. Preservação dos dados existentes

- [ ] A contagem de animais é a mesma de antes da migração (conferir com `VERIFICAR_PRODUCAO_LEITURA.sql`, bloco 4).
- [ ] As solicitações de adoção antigas continuam acessíveis no painel.
- [ ] Nenhuma foto foi perdida (comparar "animais com foto" antes/depois).

## 6. Registro da adoção no banco

Rodar no SQL Editor (somente leitura):

```sql
select a.id, a.status_adocao, a.data_adocao, a.adotado_por, p.nome as responsavel
  from public.ccz_animais a
  left join public.profiles p on p.id = a.adotado_por
 where a.status_adocao = 'adotado'
 order by a.status_alterado_em desc
 limit 10;
```

- [ ] O animal adotado aparece com `status_adocao = 'adotado'`, `data_adocao` preenchida e `adotado_por` = id do funcionário que clicou.
- [ ] O nome do responsável confere com quem fez a operação.

## 7. Retirada do animal do portal público

- [ ] Abrir `/adocao` em **janela anônima** e recarregar: o animal adotado não aparece.
- [ ] A busca pública (`/busca`) também não o encontra.

## 8. Disponibilização novamente

- [ ] No painel, marcar o mesmo animal como disponível.
- [ ] Ele volta a aparecer em `/adocao` na janela anônima.

## 9. Histórico de alterações

```sql
select animal_id, status_anterior, status_novo, origem, usuario_id, criado_em
  from public.ccz_animais_status_historico
 order by id desc
 limit 20;
```

- [ ] Cada clique gerou **uma** linha.
- [ ] O primeiro ciclo aparece como `disponivel → adotado` e o segundo como `adotado → disponivel`.
- [ ] As linhas da migração (`origem = 'migracao'`) existem para os animais antigos.
- [ ] `usuario_id` é o funcionário da sessão, nunca nulo nas ações administrativas.

## 10. Segurança das APIs

No terminal (a chave pública está no `.env` do site):

```bash
# 1) sem token: deve dar 401
curl -i -X PATCH "https://<portal>/api/animais" \
  -H "Content-Type: application/json" \
  -d '{"id":"<id-de-um-animal>","status":"adotado"}'

# 2) token de usuário sem cargo do CCZ: deve dar 403
# 3) token de funcionário ccz: deve dar 200

# 4) chave pública do Supabase não pode ler animal adotado:
curl "https://<projeto>.supabase.co/rest/v1/ccz_animais?select=id,status_adocao" \
  -H "apikey: <publishable>"
# esperado: [] (ou só disponíveis)

# 5) select * com a chave pública deve ser negado (grant por coluna):
curl "https://<projeto>.supabase.co/rest/v1/ccz_animais?select=*" \
  -H "apikey: <publishable>"
# esperado: 42501 permission denied

# 6) chave pública não pode abrir a função de status:
curl -X POST "https://<projeto>.supabase.co/rest/v1/rpc/ccz_alterar_status_adocao" \
  -H "apikey: <publishable>" -H "Content-Type: application/json" \
  -d '{"p_animal_id":"x","p_novo_status":"adotado"}'
# esperado: permission denied for function
```

- [ ] 1 → 401
- [ ] 2 → 403
- [ ] 3 → 200
- [ ] 4 → lista sem adotados
- [ ] 5 → 42501
- [ ] 6 → permission denied

## 11. Rollback (só se algo falhar)

1. **Código**: reverter o deploy para a versão anterior (painel da hospedagem → *Deployments* → *Promote/Rollback* na versão anterior).
2. **Banco**: rodar `supabase/supabase-adocao-status-rollback.sql` no SQL Editor. Ele
   move o histórico para `backup_privado`, remove as colunas de status, restaura as
   políticas anteriores e **não apaga animais, fotos nem solicitações**.
3. **Dados**: se algum dado precisar voltar, as cópias estão em `backup_privado.*`.
4. Conferir `/adocao` e o painel novamente.

> Atenção: o código novo depende das colunas de status. Se o banco for revertido,
> o deploy também precisa voltar — e vice-versa.
