-- Kör i Supabases SQL Editor för ett befintligt HMT-projekt.
-- Denna uppdatering tar inte bort några inlägg eller bilder.
create unique index if not exists posts_image_path_unique on public.posts (image_path) where image_path is not null;

grant update (content, image_path) on public.posts to authenticated;
grant delete on public.posts to authenticated;

drop policy if exists "Members edit own posts" on public.posts;
create policy "Members edit own posts" on public.posts for update to authenticated
  using (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  with check (
    author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and (image_path is null or split_part(image_path, '/', 1) = auth.uid()::text)
  );

drop policy if exists "Members delete own posts" on public.posts;
create policy "Members delete own posts" on public.posts for delete to authenticated
  using (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

drop policy if exists "Members read post images" on storage.objects;
create policy "Members read post images" on storage.objects for select to authenticated
  using (
    bucket_id = 'post-images' and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and ((storage.foldername(name))[1] = auth.uid()::text
      or exists (select 1 from public.posts where posts.image_path = storage.objects.name))
  );

drop policy if exists "Members remove own post images" on storage.objects;
create policy "Members remove own post images" on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and (storage.foldername(name))[1] = auth.uid()::text
    and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and not exists (select 1 from public.posts where posts.image_path = storage.objects.name));