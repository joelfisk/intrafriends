-- Kör en gång i Supabase SQL Editor för Reels corner.
begin;
create table if not exists public.reels (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references auth.users(id),
  author_name text not null default coalesce(auth.jwt()->>'email', 'Okänd'),
  url text not null check (length(url) between 10 and 512 and url like 'https://%'),
  content text not null default '' check (length(content) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists reels_created_idx on public.reels (created_at desc, id desc);

create table if not exists public.reel_reactions (
  post_id uuid not null references public.reels(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id),
  reaction text not null check (reaction in ('laugh','heart','skull','fire')),
  primary key (post_id, user_id, reaction)
);
create table if not exists public.reel_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.reels(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id),
  author_name text not null default coalesce(auth.jwt()->>'email', 'Okänd'),
  content text not null check (length(trim(content)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists reel_comments_post_idx on public.reel_comments (post_id, created_at);

alter table public.reels enable row level security;
alter table public.reel_reactions enable row level security;
alter table public.reel_comments enable row level security;
revoke all on public.reels, public.reel_reactions, public.reel_comments from public, anon, authenticated;
grant select on public.reels, public.reel_reactions, public.reel_comments to authenticated;
grant insert (url, content), delete on public.reels to authenticated;
grant insert (post_id, reaction), delete on public.reel_reactions to authenticated;
grant insert (post_id, content) on public.reel_comments to authenticated;

do $$
declare t text;
begin
  foreach t in array array['reels','reel_comments','reel_reactions'] loop
    execute format('drop policy if exists member_read on public.%I', t);
    execute format('create policy member_read on public.%I for select to authenticated
      using (auth.uid() is not null and not coalesce((auth.jwt()->>''is_anonymous'')::boolean,false))', t);
    execute format('drop policy if exists member_add on public.%I', t);
    execute format('create policy member_add on public.%I for insert to authenticated
      with check (%I = auth.uid() and not coalesce((auth.jwt()->>''is_anonymous'')::boolean,false))',
      t, case when t = 'reel_reactions' then 'user_id' else 'author_id' end);
  end loop;
end $$;
drop policy if exists delete_own on public.reels;
create policy delete_own on public.reels for delete to authenticated using (author_id = auth.uid());
drop policy if exists delete_own on public.reel_reactions;
create policy delete_own on public.reel_reactions for delete to authenticated using (user_id = auth.uid());
notify pgrst, 'reload schema';
commit;
