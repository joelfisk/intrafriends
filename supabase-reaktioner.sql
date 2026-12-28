-- Kör efter supabase-social.sql, supabase-reels.sql och kalender- och filmtabellerna.
begin;
create table if not exists public.calendar_comments (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id),
  author_name text not null default coalesce(auth.jwt()->>'email', 'Okänd'),
  content text not null check (length(trim(content)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists calendar_comments_event_idx on public.calendar_comments(event_id,created_at);
alter table public.calendar_comments enable row level security;
revoke all on public.calendar_comments from public, anon, authenticated;
grant select, insert(event_id,content) on public.calendar_comments to authenticated;
drop policy if exists calendar_discussion on public.calendar_comments;
create policy calendar_discussion on public.calendar_comments for select to authenticated
  using (exists (select 1 from public.calendar_events e where e.id = event_id));
drop policy if exists calendar_comment_add on public.calendar_comments;
create policy calendar_comment_add on public.calendar_comments for insert to authenticated
  with check (author_id = auth.uid() and exists (select 1 from public.calendar_events e where e.id = event_id));

-- Återanvänd nuvarande tabeller så att befintliga reaktioner finns kvar.
alter table public.post_likes add column if not exists reaction text not null default '❤️';
alter table public.reel_reactions drop constraint if exists reel_reactions_reaction_check;
alter table public.reel_reactions add column if not exists actor_name text;
update public.reel_reactions r set actor_name = coalesce(u.email, 'Okänd')
  from auth.users u where u.id = r.user_id and r.actor_name is null;
alter table public.reel_reactions alter column actor_name set not null;
alter table public.reel_reactions alter column actor_name set default coalesce(auth.jwt()->>'email','Okänd');
update public.reel_reactions set reaction = case reaction
  when 'laugh' then '😂' when 'heart' then '❤️' when 'fire' then '🔥' when 'skull' then '💀' end
  where reaction in ('laugh','heart','fire','skull');

-- Varje reaktion har en riktig främmande nyckel med automatisk borttagning.
do $$
declare r record;
begin
  for r in select * from (values
    ('post_likes','posts','bigint'),
    ('post_comment_reactions','post_comments','bigint'),
    ('film_reactions','film_reviews','uuid'),
    ('reel_reactions','reels','uuid'),
    ('reel_comment_reactions','reel_comments','uuid'),
    ('event_reactions','calendar_events','uuid'),
    ('event_comment_reactions','calendar_comments','uuid')
  ) as targets(tbl,parent_tbl,id_type) loop
    execute format('create table if not exists public.%I (
      post_id %s not null references public.%I(id) on delete cascade,
      user_id uuid not null default auth.uid() references auth.users(id),
      actor_name text not null default coalesce(auth.jwt()->>''email'',''Okänd''),
      reaction text not null, primary key(post_id,user_id))',r.tbl,r.id_type,r.parent_tbl);
    execute format('alter table public.%I drop constraint if exists reaction_length',r.tbl);
    execute format('alter table public.%I add constraint reaction_length check (char_length(trim(reaction)) between 1 and 32)',r.tbl);
    execute format('alter table public.%I enable row level security',r.tbl);
    execute format('revoke all on public.%I from public, anon, authenticated',r.tbl);
    execute format('grant select, insert(post_id,reaction), delete on public.%I to authenticated',r.tbl);
    execute format('drop policy if exists reaction_visible on public.%I',r.tbl);
    execute format('create policy reaction_visible on public.%I for select to authenticated
      using (not coalesce((auth.jwt()->>''is_anonymous'')::boolean,false)
        and exists (select 1 from public.%I p where p.id = %I.post_id))',r.tbl,r.parent_tbl,r.tbl);
    execute format('drop policy if exists reaction_own on public.%I',r.tbl);
    execute format('create policy reaction_own on public.%I for all to authenticated
      using (user_id=auth.uid() and not coalesce((auth.jwt()->>''is_anonymous'')::boolean,false)
        and exists (select 1 from public.%I p where p.id = %I.post_id))',r.tbl,r.parent_tbl,r.tbl);
  end loop;
end $$;
grant update(reaction) on public.post_likes to authenticated;

-- Byt reaktion i en transaktion. RLS gäller även här.
create or replace function public.hmt_react(target_table text, target_id text, emoji text)
returns void language plpgsql security invoker set search_path = '' as $$
declare id_type text;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then
    raise exception 'Login required' using errcode = '42501';
  end if;
  case
    when target_table in ('post_likes','post_comment_reactions') then id_type := 'bigint';
    when target_table in ('film_reactions','reel_reactions','reel_comment_reactions',
      'event_reactions','event_comment_reactions') then id_type := 'uuid';
    else raise exception 'Invalid target';
  end case;
  if target_table = 'post_likes' and emoji is not null then
    insert into public.post_likes(post_id,reaction) values(target_id::bigint,emoji)
      on conflict(post_id,user_id) do update set reaction = excluded.reaction;
    return;
  end if;
  execute format('delete from public.%I where post_id=$1::%s and user_id=auth.uid()',target_table,id_type)
    using target_id;
  if emoji is not null then
    execute format('insert into public.%I(post_id,reaction) values ($1::%s,$2)',target_table,id_type)
      using target_id,emoji;
  end if;
end $$;
revoke all on function public.hmt_react(text,text,text) from public, anon;
grant execute on function public.hmt_react(text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
