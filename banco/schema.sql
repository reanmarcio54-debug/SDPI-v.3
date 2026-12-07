-- =====================================================================
-- SDPI - estrutura do banco no Supabase (projeto "SDPI 01")
-- Copiada do banco real em 07/12/2026, já com a migração
-- migracao-artigo-unico-e-links-seguros.sql (artigo único e links seguros). Serve como documentação e para
-- recriar o banco num projeto novo (cole no SQL Editor do Supabase).
-- Requer a extensão pgcrypto no schema "extensions" (padrão do Supabase).
-- =====================================================================

-- ---------- Tabelas ----------
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  name       text not null default '',
  email      text,                                   -- protegido: ninguém lê pela API
  created_at timestamptz not null default now()
);

create table public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.projects (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  title        text not null,
  category     text not null,
  project_type text,
  project_url  text,                                 -- link externo (opcional)
  image_url    text,                                 -- caminho no bucket sdpi-images, ou img/... (imagem do próprio site)
  summary      text,
  created_at   timestamptz not null default now()
);

create table public.project_documents (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  file_name  text not null,
  file_path  text not null,                          -- caminho no bucket sdpi-documents
  file_size  bigint,
  created_at timestamptz not null default now()
);
-- um artigo (PDF) por projeto
create unique index project_documents_um_por_projeto on public.project_documents (project_id);

-- total de visualizações por projeto (só a função register_project_view escreve aqui)
create table public.project_stats (
  project_id uuid primary key references public.projects(id) on delete cascade,
  views      integer not null default 0 check (views >= 0)
);

-- quem já viu cada projeto em cada dia (identificadores com hash; guarda só 7 dias)
create table public.project_view_log (
  project_id uuid not null references public.projects(id) on delete cascade,
  day        date not null,
  viewer_key text not null,
  ip_hash    text,
  primary key (project_id, day, viewer_key)
);

-- ---------- Funções auxiliares ----------
create or replace function public.is_admin() returns boolean
language sql stable set search_path to '' as $$
  select exists (select 1 from public.admin_users where user_id = (select auth.uid()))
$$;

create or replace function public.is_allowed_email() returns boolean
language sql stable set search_path to '' as $$
  select split_part(lower(coalesce((select auth.jwt() ->> 'email'), '')), '@', 2) = 'ifpa.edu.br'
      or lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'reanmarcio53@gmail.com'
$$;

-- ---------- Gatilhos em auth.users ----------
-- 1) recusa cadastro (ou troca de e-mail) fora do @ifpa.edu.br
create or replace function public.reject_non_ifpa_email() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v_email text;
begin
  if tg_op = 'UPDATE' and new.email is not distinct from old.email then return new; end if;
  v_email := lower(trim(coalesce(new.email, '')));
  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Informe um e-mail válido.';
  end if;
  if split_part(v_email, '@', 2) <> 'ifpa.edu.br' and v_email <> 'reanmarcio53@gmail.com' then
    raise exception 'Use um e-mail institucional com domínio @ifpa.edu.br.';
  end if;
  return new;
end $$;
create trigger enforce_ifpa_email_domain before insert or update on auth.users
  for each row execute function public.reject_non_ifpa_email();

-- 2) cria o perfil com o nome informado no cadastro
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  insert into public.profiles (id, name, email)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''), new.email);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Contagem de visualizações ----------
create or replace function public.register_project_view(p_project uuid, p_visitor text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare
  c_salt constant text := 'sdpi-views-v1';
  c_limite_por_ip constant int := 40;   -- máx. de visitantes distintos por IP, por projeto, por dia
  v_headers json; v_ua text; v_ip text;
  v_day date := (now() at time zone 'utc')::date;
  v_uid uuid := (select auth.uid());
  v_key text; v_iph text; v_novo int;
begin
  if not exists (select 1 from public.projects where id = p_project) then return; end if;
  -- o autor não conta visualização do próprio projeto
  if v_uid is not null and exists (select 1 from public.projects where id = p_project and user_id = v_uid) then return; end if;

  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  exception when others then v_headers := '{}'::json;
  end;

  -- robôs conhecidos não contam
  v_ua := lower(coalesce(v_headers ->> 'user-agent', ''));
  if v_ua <> '' and v_ua ~ '(bot|crawl|spider|slurp|headless|lighthouse|preview|curl/|wget|python|httpclient|scrapy|facebookexternalhit|phantom|axios|node-fetch|go-http)' then
    return;
  end if;

  v_ip := btrim(split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', ''), ',', 1));

  -- quem é o visitante: conta logada > identificador do navegador > IP+navegador
  if v_uid is not null then v_key := 'u:' || v_uid::text;
  elsif p_visitor is not null and length(p_visitor) between 16 and 64 then v_key := 'v:' || p_visitor;
  else v_key := 'f:' || v_ip || '|' || v_ua;
  end if;
  v_key := encode(extensions.digest(v_key || '|' || p_project::text || '|' || v_day::text || c_salt, 'sha256'), 'hex');
  v_iph := case when v_ip <> '' then encode(extensions.digest(v_ip || '|' || v_day::text || c_salt, 'sha256'), 'hex') end;

  -- limite por IP (escolas compartilham IP, por isso é alto; só impede inflar em massa)
  if v_iph is not null and (select count(*) from public.project_view_log
      where project_id = p_project and day = v_day and ip_hash = v_iph) >= c_limite_por_ip then
    return;
  end if;

  insert into public.project_view_log (project_id, day, viewer_key, ip_hash)
  values (p_project, v_day, v_key, v_iph) on conflict do nothing;
  get diagnostics v_novo = row_count;
  if v_novo = 1 then
    insert into public.project_stats (project_id, views) values (p_project, 1)
    on conflict (project_id) do update set views = public.project_stats.views + 1;
  end if;

  -- limpeza ocasional: guarda só os últimos 7 dias
  if random() < 0.02 then delete from public.project_view_log where day < v_day - 7; end if;
end $$;

-- ---------- Permissões (o que a API pública pode tocar) ----------
-- (o banco atual ainda tem as permissões padrão REFERENCES/TRIGGER/TRUNCATE, que a API não usa;
--  aqui ficam só as que importam)
revoke all on public.profiles, public.admin_users, public.projects, public.project_documents,
              public.project_stats, public.project_view_log from anon, authenticated;
grant select (id, name, created_at) on public.profiles to anon, authenticated;   -- e-mail fica de fora
grant update (name) on public.profiles to authenticated;
grant select on public.admin_users to authenticated;
grant select on public.projects, public.project_documents, public.project_stats to anon, authenticated;
grant insert, update, delete on public.projects to authenticated;
grant insert, delete on public.project_documents to authenticated;
grant update (file_name, file_path, file_size) on public.project_documents to authenticated;
revoke execute on function public.is_admin(), public.is_allowed_email() from public, anon;
revoke execute on function public.handle_new_user(), public.reject_non_ifpa_email() from public, anon, authenticated;
grant execute on function public.register_project_view(uuid, text) to anon, authenticated;

-- ---------- Regras de linha (RLS) ----------
alter table public.profiles          enable row level security;
alter table public.admin_users       enable row level security;
alter table public.projects          enable row level security;
alter table public.project_documents enable row level security;
alter table public.project_stats     enable row level security;
alter table public.project_view_log  enable row level security;   -- sem regras: só a função mexe

create policy "Nomes dos autores públicos" on public.profiles for select to anon using (true);
create policy "Perfis visíveis para autenticados" on public.profiles for select to authenticated using (true);
create policy "Usuário atualiza próprio perfil" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "Admin vê o próprio registro" on public.admin_users for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Projetos públicos para leitura" on public.projects for select to anon, authenticated using (true);
create policy "Usuário publica próprio projeto" on public.projects for insert to authenticated
  with check ((select auth.uid()) = user_id and public.is_allowed_email());
create policy "Autor ou admin altera projeto" on public.projects for update to authenticated
  using (public.is_admin() or ((select auth.uid()) = user_id and public.is_allowed_email()))
  with check (public.is_admin() or ((select auth.uid()) = user_id and public.is_allowed_email()));
create policy "Autor ou admin apaga projeto" on public.projects for delete to authenticated
  using (public.is_admin() or (select auth.uid()) = user_id);

create policy "Documentos públicos para leitura" on public.project_documents for select to anon, authenticated using (true);
create policy "Autor ou admin cadastra documento" on public.project_documents for insert to authenticated
  with check (public.is_admin() or ((select auth.uid()) = user_id and public.is_allowed_email()
    and exists (select 1 from public.projects p where p.id = project_documents.project_id and p.user_id = (select auth.uid()))));
create policy "Autor ou admin troca o artigo" on public.project_documents for update to authenticated
  using (public.is_admin() or ((select auth.uid()) = user_id and public.is_allowed_email()))
  with check (public.is_admin() or ((select auth.uid()) = user_id and public.is_allowed_email()));
create policy "Autor ou admin apaga documento" on public.project_documents for delete to authenticated
  using (public.is_admin() or (select auth.uid()) = user_id);

create policy "Visualizações públicas para leitura" on public.project_stats for select to anon, authenticated using (true);

-- ---------- Armazenamento de arquivos (Storage) ----------
-- pastas PRIVADAS: o site mostra os arquivos por links assinados e temporários (6 h)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('sdpi-documents', 'sdpi-documents', false, 10485760, array['application/pdf']),
  ('sdpi-images',    'sdpi-images',    false, 5242880,  array['image/jpeg', 'image/png']);

-- qualquer visitante pode gerar link só dos arquivos publicados em algum projeto
create policy "Ler arquivos publicados SDPI" on storage.objects for select to anon, authenticated
  using (
    (bucket_id = 'sdpi-documents' and exists (select 1 from public.project_documents d where d.file_path = storage.objects.name))
    or (bucket_id = 'sdpi-images' and exists (select 1 from public.projects p where p.image_url = storage.objects.name))
  );
-- usuário logado também lê a própria pasta (para apagar/trocar); admin lê tudo
create policy "Ler a própria pasta SDPI" on storage.objects for select to authenticated
  using (bucket_id in ('sdpi-documents', 'sdpi-images')
    and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin()));
-- cada usuário só envia/apaga dentro da pasta com o próprio id (1ª pasta do caminho)
create policy "Usuário envia documentos SDPI" on storage.objects for insert to authenticated
  with check (bucket_id = 'sdpi-documents' and (storage.foldername(name))[1] = (select auth.uid())::text and public.is_allowed_email());
create policy "Usuário envia imagens SDPI" on storage.objects for insert to authenticated
  with check (bucket_id = 'sdpi-images' and (storage.foldername(name))[1] = (select auth.uid())::text and public.is_allowed_email());
create policy "Usuário apaga próprios documentos SDPI" on storage.objects for delete to authenticated
  using (bucket_id = 'sdpi-documents' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Usuário apaga próprias imagens SDPI" on storage.objects for delete to authenticated
  using (bucket_id = 'sdpi-images' and (storage.foldername(name))[1] = auth.uid()::text);
-- administrador envia e apaga em qualquer pasta
create policy "Admin envia arquivos SDPI" on storage.objects for insert to authenticated
  with check (bucket_id in ('sdpi-documents', 'sdpi-images') and public.is_admin());
create policy "Admin apaga qualquer arquivo SDPI" on storage.objects for delete to authenticated
  using (bucket_id in ('sdpi-documents', 'sdpi-images') and public.is_admin());

-- ---------- Tornar alguém administrador ----------
-- insert into public.admin_users (user_id) values ('UID-DA-PESSOA');
