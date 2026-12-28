-- Kör efter supabase-social.sql. Gäller kommentarer i det vanliga flödet.
begin;
alter table public.post_comments add column if not exists revision integer not null default 0;
alter table public.post_comments add column if not exists edited_at timestamptz;

create table if not exists public.post_comment_history (
  comment_id bigint not null references public.post_comments(id) on delete cascade,
  revision integer not null,
  content text not null,
  written_at timestamptz not null,
  primary key (comment_id, revision)
);
alter table public.post_comment_history enable row level security;
revoke all on public.post_comment_history from public, anon, authenticated;
grant select on public.post_comment_history to authenticated;
drop policy if exists "Read visible comment history" on public.post_comment_history;
create policy "Read visible comment history" on public.post_comment_history
  for select to authenticated using (
    exists (select 1 from public.post_comments c join public.posts p on p.id = c.post_id
            where c.id = comment_id)
  );

-- Bevara serverns avsändare, tidsstämplar och versionsnummer.
revoke insert, update on public.post_comments from authenticated;
grant insert (post_id, content), update (content) on public.post_comments to authenticated;
drop policy if exists "Edit own comments" on public.post_comments;
create policy "Edit own comments" on public.post_comments for update to authenticated
  using (author_id = auth.uid() and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
    and exists (select 1 from public.posts p where p.id = post_id))
  with check (author_id = auth.uid());

create or replace function public.hmt_record_comment_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.content is distinct from old.content then
    insert into public.post_comment_history(comment_id, revision, content, written_at)
      values (old.id, old.revision, old.content, coalesce(old.edited_at, old.created_at));
    new.revision := old.revision + 1;
    new.edited_at := now();
  end if;
  return new;
end $$;
drop trigger if exists hmt_record_comment_edit on public.post_comments;
create trigger hmt_record_comment_edit before update of content on public.post_comments
  for each row execute function public.hmt_record_comment_edit();
notify pgrst, 'reload schema';
commit;
