-- ═══════════════════════════════════════════════════════════════════════════
-- CORREÇÃO: a trigger de criação de perfil não pode ler o cargo dos metadados
-- ═══════════════════════════════════════════════════════════════════════════
-- Rode este arquivo INTEIRO no SQL Editor do projeto de TESTE.
-- É idempotente: pode rodar de novo sem efeito colateral.
--
-- PROBLEMA
--   public.profiles_criar_perfil() gravava
--     coalesce(new.raw_user_meta_data ->> 'cargo', 'comunicacao')
--   raw_user_meta_data é escrito pelo PRÓPRIO usuário (auth.updateUser({data}))
--   e no cadastro. Quem cria a conta com {"cargo":"admin"} nascia administrador.
--
-- CORREÇÃO
--   O cargo de quem se cadastra passa a ser sempre 'comunicacao'.
--   Cargos são definidos depois, pelo painel /api/usuarios, que exige sessão
--   de administrador (admin/master/gestor).

begin;

do $$
begin
  if not exists (select 1 from pg_proc
                  where pronamespace = 'public'::regnamespace
                    and proname = 'profiles_criar_perfil') then
    raise exception 'profiles_criar_perfil() não existe: rode o setup do banco antes.';
  end if;
end
$$;

create or replace function public.profiles_criar_perfil()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.profiles (id, nome, usuario, email, cargo)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'nome', new.email),
    coalesce(new.raw_user_meta_data ->> 'usuario', split_part(new.email, '@', 1)),
    new.email,
    -- cargo NUNCA vem dos metadados: usuário novo é sempre comunicacao
    'comunicacao'
  )
  on conflict (id) do nothing;
  return new;
end
$$;

commit;

-- CONFERÊNCIA ----------------------------------------------------------------
-- Esperado: ainda_le_cargo_dos_metadados = false
select 'trigger de criacao de perfil' as etapa,
       (prosrc like '%raw_user_meta_data%''cargo''%') as ainda_le_cargo_dos_metadados,
       (prosrc like '%''comunicacao''%')               as cargo_fixo_comunicacao
  from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname = 'profiles_criar_perfil';
