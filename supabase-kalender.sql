-- Kör i Supabases SQL Editor för ett befintligt HMT-projekt.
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