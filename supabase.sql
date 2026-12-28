-- Kör en gång i Supabases SQL Editor för ett nytt projekt.
create table if not exists public.posts (
  id bigint generated always as identity primary key,
  author_id uuid not null default auth.uid() references auth.users(id),
  author_name text not null default coalesce(auth.jwt() ->> 'email', 'Okänd'),
  content text not null default '' check (char_length(content) <= 2000),
  format_spans jsonb not null default '[]'::jsonb,
  revision bigint not null default 0,
  image_path text,
  created_at timestamptz not null default now(),
  constraint post_not_empty check (length(trim(content)) > 0 or image_path is not null),
  constraint posts_format_spans_valid check (jsonb_typeof(format_spans) = 'array' and octet_length(format_spans::text) <= 65536)
);

create or replace function public.hmt_increment_post_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  return new;
end $$;

drop trigger if exists hmt_post_revision on public.posts;
create trigger hmt_post_revision before update on public.posts
  for each row execute function public.hmt_increment_post_revision();

alter table public.posts enable row level security;
create unique index if not exists posts_image_path_unique on public.posts (image_path) where image_path is not null;
revoke all on public.posts from anon, authenticated;
grant select on public.posts to authenticated;
grant insert (content, format_spans, image_path) on public.posts to authenticated;
grant update (content, format_spans, image_path) on public.posts to authenticated;
grant delete on public.posts to authenticated;
grant usage, select on sequence public.posts_id_seq to authenticated;

drop policy if exists "Members read posts" on public.posts;
create policy "Members read posts" on public.posts for select to authenticated
  using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members create posts" on public.posts;
create policy "Members create posts" on public.posts for insert to authenticated
  with check (
    coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and author_id = auth.uid()
    and (image_path is null or split_part(image_path, '/', 1) = auth.uid()::text)
  );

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

create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users(id),
  creator_name text not null default coalesce(auth.jwt() ->> 'email', 'Okänd'),
  title text not null check (char_length(trim(title)) between 1 and 120),
  event_date date not null,
  event_time time,
  details text not null default '' check (char_length(details) <= 1000),
  created_at timestamptz not null default now()
);

alter table public.calendar_events enable row level security;
revoke all on public.calendar_events from anon, authenticated;
grant select on public.calendar_events to authenticated;
grant insert (title, event_date, event_time, details) on public.calendar_events to authenticated;
grant update (title, event_date, event_time, details) on public.calendar_events to authenticated;
grant delete on public.calendar_events to authenticated;

drop policy if exists "Members read calendar events" on public.calendar_events;
create policy "Members read calendar events" on public.calendar_events for select to authenticated
  using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members create calendar events" on public.calendar_events;
create policy "Members create calendar events" on public.calendar_events for insert to authenticated
  with check (created_by = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members edit own calendar events" on public.calendar_events;
create policy "Members edit own calendar events" on public.calendar_events for update to authenticated
  using (created_by = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  with check (created_by = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members delete own calendar events" on public.calendar_events;
create policy "Members delete own calendar events" on public.calendar_events for delete to authenticated
  using (created_by = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

create table if not exists public.film_reviews (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references auth.users(id),
  reviewer_name text not null default coalesce(auth.jwt() ->> 'email', 'Okänd'),
  movie_title text not null check (char_length(trim(movie_title)) between 1 and 160),
  tmdb_movie_id bigint,
  poster_path text check (poster_path is null or (poster_path like '/%' and char_length(poster_path) <= 300)),
  poster_fetched_at timestamptz,
  genre text check (genre is null or char_length(genre) <= 60),
  user_rating smallint not null check (user_rating between 1 and 10),
  review text not null check (char_length(trim(review)) between 1 and 5000),
  created_at timestamptz not null default now()
);

create or replace function public.stamp_film_poster_fetch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.tmdb_movie_id is null or new.poster_path is null then
    new.poster_fetched_at := null;
  elsif tg_op = 'INSERT' then
    new.poster_fetched_at := now();
  elsif new.tmdb_movie_id is distinct from old.tmdb_movie_id or new.poster_path is distinct from old.poster_path then
    new.poster_fetched_at := now();
  end if;
  return new;
end $$;

drop trigger if exists film_poster_fetch_timestamp on public.film_reviews;
create trigger film_poster_fetch_timestamp before insert or update on public.film_reviews
  for each row execute function public.stamp_film_poster_fetch();

create or replace function public.clear_expired_tmdb_posters() returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.film_reviews
  set tmdb_movie_id = null, poster_path = null, poster_fetched_at = null
  where tmdb_movie_id is not null
    and (poster_fetched_at is null or poster_fetched_at < now() - interval '179 days');
end $$;

revoke all on function public.clear_expired_tmdb_posters() from public, anon;
grant execute on function public.clear_expired_tmdb_posters() to authenticated;

alter table public.film_reviews enable row level security;
revoke all on public.film_reviews from anon, authenticated;
grant select on public.film_reviews to authenticated;
grant insert (movie_title, tmdb_movie_id, poster_path, genre, user_rating, review) on public.film_reviews to authenticated;
grant update (movie_title, tmdb_movie_id, poster_path, genre, user_rating, review) on public.film_reviews to authenticated;
grant delete on public.film_reviews to authenticated;

drop policy if exists "Members read film reviews" on public.film_reviews;
create policy "Members read film reviews" on public.film_reviews for select to authenticated
  using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members create own film reviews" on public.film_reviews;
create policy "Members create own film reviews" on public.film_reviews for insert to authenticated
  with check (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members edit own film reviews" on public.film_reviews;
create policy "Members edit own film reviews" on public.film_reviews for update to authenticated
  using (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  with check (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members delete own film reviews" on public.film_reviews;
create policy "Members delete own film reviews" on public.film_reviews for delete to authenticated
  using (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-images', 'post-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

drop policy if exists "Members read post images" on storage.objects;
create policy "Members read post images" on storage.objects for select to authenticated
  using (
    bucket_id = 'post-images' and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and ((storage.foldername(name))[1] = auth.uid()::text
      or exists (select 1 from public.posts where posts.image_path = storage.objects.name))
  );
drop policy if exists "Members upload post images" on storage.objects;
create policy "Members upload post images" on storage.objects for insert to authenticated
  with check (bucket_id = 'post-images' and (storage.foldername(name))[1] = auth.uid()::text
    and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members remove own post images" on storage.objects;
create policy "Members remove own post images" on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and (storage.foldername(name))[1] = auth.uid()::text
    and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and not exists (select 1 from public.posts where posts.image_path = storage.objects.name));