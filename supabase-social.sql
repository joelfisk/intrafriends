-- Kör en gång i Supabase SQL Editor för kommentarer, hjärtan och personliga notiser.

create table if not exists public.post_likes (
  post_id bigint not null references public.posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id),
  actor_name text not null default coalesce(auth.jwt() ->> 'email', 'Okänd'),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.post_comments (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.posts(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id),
  author_name text not null default coalesce(auth.jwt() ->> 'email', 'Okänd'),
  content text not null check (char_length(trim(content)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table if not exists public.post_notifications (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references auth.users(id),
  actor_id uuid not null references auth.users(id),
  actor_name text not null,
  post_id bigint not null references public.posts(id) on delete cascade,
  comment_id bigint references public.post_comments(id) on delete cascade,
  type text not null check (type in ('like', 'comment')),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists post_notifications_recipient_idx on public.post_notifications (recipient_id, created_at desc);
create index if not exists post_comments_post_idx on public.post_comments (post_id, created_at);
create index if not exists post_likes_post_idx on public.post_likes (post_id);

alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.post_notifications enable row level security;

revoke all on public.post_likes, public.post_comments, public.post_notifications from anon, authenticated;
grant select on public.post_likes, public.post_comments to authenticated;
grant insert, delete on public.post_likes to authenticated;
grant insert (post_id, content) on public.post_comments to authenticated;
grant select, update on public.post_notifications to authenticated;
grant usage, select on sequence public.post_comments_id_seq, public.post_notifications_id_seq to authenticated;

drop policy if exists "Members read post likes" on public.post_likes;
create policy "Members read post likes" on public.post_likes for select to authenticated
  using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members add own post like" on public.post_likes;
create policy "Members add own post like" on public.post_likes for insert to authenticated
  with check (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members remove own post like" on public.post_likes;
create policy "Members remove own post like" on public.post_likes for delete to authenticated
  using (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

drop policy if exists "Members read post comments" on public.post_comments;
create policy "Members read post comments" on public.post_comments for select to authenticated
  using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Members add post comments" on public.post_comments;
create policy "Members add post comments" on public.post_comments for insert to authenticated
  with check (author_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

drop policy if exists "Recipients read own notifications" on public.post_notifications;
create policy "Recipients read own notifications" on public.post_notifications for select to authenticated
  using (recipient_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Recipients update own notifications" on public.post_notifications;
create policy "Recipients update own notifications" on public.post_notifications for update to authenticated
  using (recipient_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  with check (recipient_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

create or replace function public.hmt_notify_post_like() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
begin
  if tg_op = 'INSERT' then
    select author_id into recipient from public.posts where id = new.post_id;
    if recipient is not null and recipient <> new.user_id then
      insert into public.post_notifications (recipient_id, actor_id, actor_name, post_id, type)
      values (recipient, new.user_id, new.actor_name, new.post_id, 'like');
    end if;
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists hmt_post_like_notification on public.post_likes;
create trigger hmt_post_like_notification after insert on public.post_likes
  for each row execute function public.hmt_notify_post_like();

create or replace function public.hmt_notify_post_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
begin
  select author_id into recipient from public.posts where id = new.post_id;
  if recipient is not null and recipient <> new.author_id then
    insert into public.post_notifications (recipient_id, actor_id, actor_name, post_id, comment_id, type)
    values (recipient, new.author_id, new.author_name, new.post_id, new.id, 'comment');
  end if;
  return new;
end $$;

drop trigger if exists hmt_post_comment_notification on public.post_comments;
create trigger hmt_post_comment_notification after insert on public.post_comments
  for each row execute function public.hmt_notify_post_comment();
