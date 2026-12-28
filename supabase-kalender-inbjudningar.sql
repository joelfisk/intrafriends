-- Kör i Supabase SQL Editor för att aktivera inbjudningar och svar på kalenderhändelser.

create table if not exists public.calendar_invitations (
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  inviter_id uuid not null default auth.uid() references auth.users(id),
  invitee_id uuid references auth.users(id),
  invitee_email text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'maybe')),
  created_at timestamptz not null default now(),
  primary key (event_id, invitee_email)
);

create table if not exists public.calendar_rsvps (
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id),
  user_name text not null default coalesce(auth.jwt() ->> 'email', 'Okänd'),
  response text not null check (response in ('yes', 'no', 'maybe')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

create table if not exists public.calendar_notifications (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references auth.users(id),
  actor_id uuid references auth.users(id),
  actor_name text not null,
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  event_title text not null,
  type text not null check (type in ('invitation', 'rsvp')),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists calendar_notifications_recipient_idx on public.calendar_notifications (recipient_id, created_at desc);
create index if not exists calendar_invitations_invitee_idx on public.calendar_invitations (invitee_id, event_id);
create index if not exists calendar_rsvps_event_idx on public.calendar_rsvps (event_id);

alter table public.calendar_invitations enable row level security;
alter table public.calendar_rsvps enable row level security;
alter table public.calendar_notifications enable row level security;

revoke all on public.calendar_invitations, public.calendar_rsvps, public.calendar_notifications from anon, authenticated;
grant select on public.calendar_invitations, public.calendar_rsvps to authenticated;
grant insert, update on public.calendar_invitations to authenticated;
grant insert, update on public.calendar_rsvps to authenticated;
grant select, update on public.calendar_notifications to authenticated;
grant usage, select on sequence public.calendar_notifications_id_seq to authenticated;

drop policy if exists "Members read calendar invitations" on public.calendar_invitations;
create policy "Members read calendar invitations" on public.calendar_invitations for select to authenticated
  using (
    coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and (
      inviter_id = auth.uid()
      or invitee_id = auth.uid()
      or lower(invitee_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  );
drop policy if exists "Creators invite calendar members" on public.calendar_invitations;
create policy "Creators invite calendar members" on public.calendar_invitations for insert to authenticated
  with check (
    inviter_id = auth.uid()
    and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and exists (select 1 from public.calendar_events where id = event_id and created_by = auth.uid())
  );
drop policy if exists "Invitees update calendar invitation" on public.calendar_invitations;
create policy "Invitees update calendar invitation" on public.calendar_invitations for update to authenticated
  using (
    invitee_id = auth.uid()
    or lower(invitee_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
  with check (
    invitee_id = auth.uid()
    or lower(invitee_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "Members read calendar rsvps" on public.calendar_rsvps;
create policy "Members read calendar rsvps" on public.calendar_rsvps for select to authenticated
  using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members add own calendar rsvp" on public.calendar_rsvps;
create policy "Members add own calendar rsvp" on public.calendar_rsvps for insert to authenticated
  with check (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members update own calendar rsvp" on public.calendar_rsvps;
create policy "Members update own calendar rsvp" on public.calendar_rsvps for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Recipients read own calendar notifications" on public.calendar_notifications;
create policy "Recipients read own calendar notifications" on public.calendar_notifications for select to authenticated
  using (recipient_id = auth.uid());
drop policy if exists "Recipients update own calendar notifications" on public.calendar_notifications;
create policy "Recipients update own calendar notifications" on public.calendar_notifications for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

create or replace function public.hmt_prepare_calendar_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
  event_title text;
  inviter_name text;
begin
  select id into recipient from auth.users where lower(email) = lower(new.invitee_email) limit 1;
  new.invitee_id := recipient;
  new.invitee_email := lower(trim(new.invitee_email));
  if recipient is not null then
    select title into event_title from public.calendar_events where id = new.event_id;
    select creator_name into inviter_name from public.calendar_events where id = new.event_id;
    insert into public.calendar_notifications (recipient_id, actor_id, actor_name, event_id, event_title, type)
    values (recipient, new.inviter_id, coalesce(inviter_name, 'Någon'), new.event_id, coalesce(event_title, 'Kalenderhändelse'), 'invitation')
    on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists hmt_prepare_calendar_invitation on public.calendar_invitations;
create trigger hmt_prepare_calendar_invitation before insert on public.calendar_invitations
  for each row execute function public.hmt_prepare_calendar_invitation();

create or replace function public.hmt_notify_calendar_rsvp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
  event_title text;
begin
  select created_by, title into recipient, event_title from public.calendar_events where id = new.event_id;
  if recipient is not null and recipient <> new.user_id then
    insert into public.calendar_notifications (recipient_id, actor_id, actor_name, event_id, event_title, type)
    values (recipient, new.user_id, new.user_name, new.event_id, coalesce(event_title, 'Kalenderhändelse'), 'rsvp');
  end if;
  return new;
end $$;

drop trigger if exists hmt_notify_calendar_rsvp on public.calendar_rsvps;
create trigger hmt_notify_calendar_rsvp after insert or update on public.calendar_rsvps
  for each row execute function public.hmt_notify_calendar_rsvp();
