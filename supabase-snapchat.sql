-- Kör i Supabase SQL Editor efter supabase.sql och supabase-social.sql.
begin;
create extension if not exists pg_cron;

alter table public.posts add column if not exists expires_at timestamptz;
alter table public.posts add column if not exists has_snap_image boolean not null default false;
create index if not exists posts_expiration_idx on public.posts(expires_at) where expires_at is not null;
alter table public.posts drop constraint if exists post_not_empty;
alter table public.posts add constraint post_not_empty
  check (length(trim(content)) > 0 or image_path is not null or has_snap_image);
alter table public.posts drop constraint if exists posts_snap_storage;
alter table public.posts add constraint posts_snap_storage
  check (case when expires_at is null then not has_snap_image else image_path is null end);

-- Inga signerade länkar eller kvarlämnade filer i Storage för tillfälliga bilder.
create table if not exists public.snap_images (
  post_id bigint primary key references public.posts(id) on delete cascade,
  mime text not null check (mime in ('image/jpeg','image/png','image/webp','image/gif')),
  photo bytea not null check (octet_length(photo) between 1 and 5242880)
);
alter table public.snap_images enable row level security;
revoke all on public.snap_images from public, anon, authenticated;

-- Klienten kan inte själv välja eller förlänga tiden.
create or replace function public.hmt_save_snap(
  body_text text, spans jsonb, image_data text default null,
  target_id bigint default null, expected_revision bigint default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  saved public.posts;
  photo_type text;
  photo_bytes bytea;
begin
  if member is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Login required' using errcode = '42501';
  end if;
  -- null behåller aktuell bild, tom sträng tar bort den.
  if coalesce(image_data,'') <> '' then
    if length(image_data) > 6990600 or image_data !~ '^data:image/(jpeg|png|gif|webp);base64,' then
      raise exception 'Invalid image';
    end if;
    photo_type := split_part(split_part(image_data, ';', 1), ':', 2);
    photo_bytes := decode(substr(image_data, strpos(image_data, ',') + 1), 'base64');
  end if;
  if target_id is null then
    insert into public.posts (author_id, content, format_spans, expires_at, has_snap_image)
    values (member, body_text, spans, now() + interval '12 hours', photo_bytes is not null)
    returning * into saved;
  else
    update public.posts set content = body_text, format_spans = spans,
      has_snap_image = case when image_data is null then has_snap_image else photo_bytes is not null end
    where id = target_id and author_id = member and revision = expected_revision and expires_at > now()
    returning * into saved;
    if not found then raise exception 'Post expired or changed'; end if;
  end if;
  if photo_bytes is not null then
    insert into public.snap_images(post_id, mime, photo) values(saved.id, photo_type, photo_bytes)
    on conflict(post_id) do update set mime = excluded.mime, photo = excluded.photo;
  elsif image_data = '' then
    delete from public.snap_images where post_id = saved.id;
  end if;
  return to_jsonb(saved);
end $$;

create or replace function public.hmt_snap_image(target_id bigint)
returns text language sql stable security definer set search_path = '' as $$
  select 'data:' || i.mime || ';base64,' || replace(encode(i.photo,'base64'), E'\n','')
  from public.snap_images i join public.posts p on p.id = i.post_id
  where i.post_id = target_id and p.expires_at > now() and auth.uid() is not null
    and not coalesce((auth.jwt()->>'is_anonymous')::boolean, false)
$$;
revoke all on function public.hmt_save_snap(text,jsonb,text,bigint,bigint), public.hmt_snap_image(bigint) from public, anon, authenticated;
grant execute on function public.hmt_save_snap(text,jsonb,text,bigint,bigint), public.hmt_snap_image(bigint) to authenticated;

-- Spärra läsning och ändring redan vid tidsgränsen, även mellan städjobb.
drop policy if exists active_post on public.posts;
create policy active_post on public.posts as restrictive for all to authenticated
  using (expires_at is null or expires_at > now())
  with check (expires_at is null or expires_at > now());
do $$
declare t text;
begin
  foreach t in array array['post_likes','post_comments','post_notifications'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists active_parent on public.%I',t);
      execute format('create policy active_parent on public.%I as restrictive for all to authenticated
        using (exists (select 1 from public.posts p where p.id = post_id))
        with check (exists (select 1 from public.posts p where p.id = post_id))',t);
    end if;
  end loop;
end $$;

select cron.schedule('hmt-expire-snap-posts', '* * * * *',
  $job$delete from public.posts where expires_at <= now()$job$);
notify pgrst, 'reload schema';
commit;
