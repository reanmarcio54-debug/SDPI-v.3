-- =====================================================================
-- SDPI v14 - um artigo (PDF) por projeto + arquivos com links seguros
-- Aplicar DEPOIS de publicar o código v14 na Vercel (o código v13 usa
-- links públicos e pararia de abrir os PDFs).
-- =====================================================================

-- 1) Um artigo por projeto: o banco recusa um segundo PDF no mesmo projeto
create unique index if not exists project_documents_um_por_projeto
  on public.project_documents (project_id);

-- 2) Trocar o artigo na edição: autor (com e-mail permitido) ou admin
grant update (file_name, file_path, file_size) on public.project_documents to authenticated;
create policy "Autor ou admin troca o artigo" on public.project_documents for update to authenticated
  using (public.is_admin() or ((select auth.uid()) = user_id and public.is_allowed_email()))
  with check (public.is_admin() or ((select auth.uid()) = user_id and public.is_allowed_email()));

-- 3) Pastas privadas: nada abre mais por endereço público fixo
update storage.buckets set public = false where id in ('sdpi-documents', 'sdpi-images');

-- 4) Quem pode gerar link (ler) cada arquivo
drop policy if exists "Leitura pública dos documentos SDPI" on storage.objects;
drop policy if exists "Leitura pública das imagens SDPI" on storage.objects;

-- qualquer visitante: só arquivos que estão publicados em algum projeto
create policy "Ler arquivos publicados SDPI" on storage.objects for select to anon, authenticated
  using (
    (bucket_id = 'sdpi-documents' and exists (
        select 1 from public.project_documents d where d.file_path = storage.objects.name))
    or
    (bucket_id = 'sdpi-images' and exists (
        select 1 from public.projects p where p.image_url = storage.objects.name))
  );

-- usuário logado: também os arquivos da própria pasta (necessário para apagar/trocar); admin: todos
create policy "Ler a própria pasta SDPI" on storage.objects for select to authenticated
  using (
    bucket_id in ('sdpi-documents', 'sdpi-images')
    and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin())
  );
