-- Kör i Supabases SQL Editor om projektet redan använder supabase.sql.
grant update (content) on public.posts to authenticated;

drop policy if exists "Members edit own posts" on public.posts;
create policy "Members edit own posts" on public.posts for update to authenticated
  using (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  with check (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);