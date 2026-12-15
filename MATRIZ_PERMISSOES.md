# MATRIZ DE PERMISSÕES — MÓDULO DE ADOÇÃO (CCZ)

Documento de referência das permissões do módulo de adoção do Portal Saúde Digital.
Fonte única no código: `CARGOS_CCZ` em `src/lib/authAdmin.js`.
Fonte única no banco: função `public.ccz_cargo_autorizado(text)` em `supabase/supabase-adocao-status.sql`.
O teste `npm run test:adocao:unit` falha se as duas listas divergirem.

## 1. Cargos que existem de fato no sistema

Levantamento feito no código antes de qualquer alteração:

| Cargo | Onde aparece | Existe? |
|---|---|---|
| `admin` | `admin/usuarios` (rótulo Administrador), `api/usuarios` (`CARGOS_VALIDOS`), `admin/page.js` | Sim |
| `master` | `admin/page.js` (acesso total), `admin/usuarios` (proteção) | Sim |
| `gestor` | `admin/page.js`, `admin/usuarios` | Sim |
| `ccz` | `admin/usuarios` (rótulo "CCZ / Zoonoses"), `admin/page.js` | Sim |
| `comunicacao` | `admin/usuarios` (`CARGOS_VALIDOS`) | Sim — não é do CCZ |
| `zoonoses` | só na tela do CCZ (lista antiga) | **Não** — nenhum usuário pode ser criado com ele |
| `veterinario` | só na tela do CCZ (lista antiga) | **Não** — nenhum usuário pode ser criado com ele |
| `imprensa` | `admin/eventos/page.js` | Legado (não é criável hoje) |
| `home`, `carrossel`, `noticias`, `eventos` | `admin/page.js` (permissões por seção) | Não são cargos de usuário |

### Decisão sobre `zoonoses` e `veterinario`

A API de usuários só aceita `admin`, `ccz` e `comunicacao` (`CARGOS_VALIDOS` em
`src/app/api/usuarios/route.js`). Portanto **nenhum usuário pode ter os cargos
`zoonoses` ou `veterinario`** — eram cargos "fantasma" na lista antiga da tela.

Como a restrição pedida é **não ampliar permissões e não criar cargos novos**,
`zoonoses` e `veterinario` foram **removidos** da lista de cargos autorizados.
Quem precisa cuidar do CCZ usa o cargo `ccz`. Nenhum usuário real perde acesso
por isso, porque nenhum usuário real tem esses cargos.

## 2. Matriz de permissões

Legenda: ✔ = permitido · ✘ = negado · — = não se aplica

| Ação | admin | master | gestor | ccz | comunicação | público (anon) |
|---|---|---|---|---|---|---|
| Consultar animais cadastrados (painel, todos os status) | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Consultar animais disponíveis (portal) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Consultar animal adotado (portal) | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Cadastrar animal | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Editar animal | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Excluir animal | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Marcar como adotado | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Disponibilizar novamente | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Consultar histórico de alterações | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Consultar solicitações de adoção (dados pessoais) | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Excluir solicitação de adoção | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ |
| Abrir solicitação de adoção (formulário do portal) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |

Observações:

- A matriz é a mesma na tela, na API e no banco. A tela apenas esconde o que o
  usuário não pode fazer; quem decide é o servidor (`exigirAdministrador`) e o
  RLS (`ccz_usuario_autorizado()`).
- O público abre solicitação pela função `ccz_abrir_solicitacao_adocao`, que só
  grava em `adocao_solicitacoes` — não dá acesso de leitura a essa tabela.
- `admin`, `master`, `gestor` e `ccz` têm hoje exatamente as mesmas permissões
  no módulo do CCZ. Isso **não amplia** nada: eram os cargos que o painel já
  aceitava antes da mudança.

## 3. Onde cada regra é aplicada

| Camada | Arquivo | O que faz |
|---|---|---|
| Tela (cosmético) | `src/app/admin/adocao/page.js`, `src/app/admin/adocao-solicitacoes/page.js` | Esconde/redireciona quem não tem cargo autorizado |
| API (autoridade) | `src/lib/authAdmin.js` → `exigirAdministrador` | Valida token no Supabase Auth e lê o cargo em `profiles` (401/403) |
| Banco (última barreira) | `supabase/supabase-adocao-status.sql` | RLS por cargo + funções `SECURITY DEFINER` que conferem `auth.uid()` |

## 4. O que ainda não está coberto (fora do escopo desta entrega)

- `src/app/api/usuarios/route.js` continua **sem autenticação** e usando
  `service_role`: qualquer pessoa pode listar/criar/editar usuários. É um achado
  da auditoria anterior e precisa de uma entrega própria (reestruturação da
  autenticação geral, que não faz parte deste pedido).
- As demais tabelas do portal (carrossel, notícias, eventos, hero) continuam com
  as políticas públicas antigas em `supabase/supabase-tabelas-policies.sql`.
