-- Kör i Supabases SQL Editor för ett befintligt HMT-projekt.
-- Befintliga inlägg och bilder behålls oförändrade.
alter table public.posts add column if not exists format_spans jsonb not null default '[]'::jsonb;
alter table public.posts add column if not exists revision bigint not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'posts_format_spans_valid' and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts add constraint posts_format_spans_valid
      check (jsonb_typeof(format_spans) = 'array' and octet_length(format_spans::text) <= 65536);
  end if;
end $$;

create or replace function public.hmt_increment_post_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  return new;
end $$;

drop trigger if exists hmt_post_revision on public.posts;
create trigger hmt_post_revision before update on public.posts
  for each row execute function public.hmt_increment_post_revision();

grant insert (content, format_spans, image_path) on public.posts to authenticated;
grant update (content, format_spans, image_path) on public.posts to authenticated;