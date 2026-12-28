-- Kör i Supabases SQL Editor för ett befintligt HMT-projekt.
-- Kolumner för tidigare metadata lämnas kvar i befintliga tabeller så att äldre värden inte raderas.
create table if not exists public.film_reviews (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references auth.users(id),
  reviewer_name text not null default coalesce(auth.jwt() ->> 'email', 'Okänd'),
  movie_title text not null check (char_length(trim(movie_title)) between 1 and 160),
  tmdb_movie_id bigint,
  poster_path text check (poster_path is null or (poster_path like '/%' and char_length(poster_path) <= 300)),
  genre text check (genre is null or char_length(genre) <= 60),
  user_rating smallint not null check (user_rating between 1 and 10),
  review text not null check (char_length(trim(review)) between 1 and 5000),
  created_at timestamptz not null default now()
);

alter table public.film_reviews add column if not exists tmdb_movie_id bigint;
alter table public.film_reviews add column if not exists poster_path text
  check (poster_path is null or (poster_path like '/%' and char_length(poster_path) <= 300));
alter table public.film_reviews add column if not exists poster_fetched_at timestamptz;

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