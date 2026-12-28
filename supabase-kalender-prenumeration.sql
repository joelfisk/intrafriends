-- Kör efter supabase-kalender.sql. En personlig, återkallbar länk per medlem.
begin;
create schema if not exists hmt_private;
revoke all on schema hmt_private from public, anon, authenticated;
create table if not exists hmt_private.calendar_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token text unique not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table hmt_private.calendar_links enable row level security;
revoke all on hmt_private.calendar_links from public, anon, authenticated;

create or replace function public.hmt_calendar_link(operation text default 'read')
returns text language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := auth.uid();
  result text;
begin
  if member_id is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Login required' using errcode = '42501';
  end if;
  if operation = 'revoke' then
    delete from hmt_private.calendar_links where user_id = member_id;
    return null;
  elsif operation = 'create' then
    insert into hmt_private.calendar_links(user_id) values (member_id) on conflict do nothing;
  elsif operation is distinct from 'read' then
    raise exception 'Invalid operation';
  end if;
  select token into result from hmt_private.calendar_links where user_id = member_id;
  return result;
end $$;
revoke all on function public.hmt_calendar_link(text) from public, anon, authenticated;
grant execute on function public.hmt_calendar_link(text) to authenticated;

alter table public.calendar_events add column if not exists feed_revision integer not null default 0;
alter table public.calendar_events add column if not exists feed_modified timestamptz;
create or replace function hmt_private.bump_calendar_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.feed_revision := old.feed_revision + 1;
  new.feed_modified := now();
  return new;
end $$;
drop trigger if exists hmt_calendar_revision on public.calendar_events;
create trigger hmt_calendar_revision before update on public.calendar_events
  for each row execute function hmt_private.bump_calendar_revision();

-- Bara Edge-funktionen får läsa exporten. Inga svar, adresser eller användar-ID:n.
create or replace function public.hmt_calendar_feed(link_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'details', e.details, 'date', e.event_date,
      'starts', (e.event_date + e.event_time) at time zone 'Europe/Stockholm',
      'modified', coalesce(e.feed_modified, e.created_at), 'revision', e.feed_revision
    ) order by e.event_date, e.event_time, e.id), '[]'::jsonb)
    from public.calendar_events e
  )
  where exists (
    select 1 from hmt_private.calendar_links l join auth.users u on u.id = l.user_id
    where l.token = link_token and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  );
$$;
revoke all on function public.hmt_calendar_feed(text) from public, anon, authenticated;
grant execute on function public.hmt_calendar_feed(text) to service_role;
commit;
