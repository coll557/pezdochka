-- NEXORA 1.0
-- Выполнять один раз в новом проекте Supabase.
-- Эта миграция не создаёт пользователей и демонстрационные данные.

begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  first_name text not null,
  last_name text not null default '',
  bio text not null default '',
  avatar_path text,
  created_at timestamptz not null default now(),

  constraint valid_username check (
    username ~ '^[a-z0-9_]{3,24}$'
  ),

  constraint valid_first_name check (
    char_length(btrim(first_name)) between 1 and 50
  ),

  constraint valid_last_name check (
    char_length(last_name) <= 50
  ),

  constraint valid_bio check (
    char_length(bio) <= 300
  ),

  constraint valid_avatar_path check (
    avatar_path is null or (
      split_part(avatar_path, '/', 1) = id::text
      and avatar_path ~
        '^[0-9a-f-]+/[0-9a-f-]+\.(jpg|png|webp)$'
    )
  )
);

create unique index profiles_username_unique
  on public.profiles(lower(username));

create table public.blocked_users (
  owner_id uuid not null references public.profiles(id)
    on delete cascade,
  blocked_id uuid not null references public.profiles(id)
    on delete cascade,
  created_at timestamptz not null default now(),
  primary key(owner_id, blocked_id),
  constraint not_block_self check(owner_id <> blocked_id)
);

create index blocked_reverse_idx
  on public.blocked_users(blocked_id, owner_id);

create table public.direct_chats (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles(id)
    on delete cascade,
  user_b uuid not null references public.profiles(id)
    on delete cascade,
  created_at timestamptz not null default now(),

  constraint sorted_users check(user_a < user_b),
  constraint one_direct_chat unique(user_a, user_b)
);

create index chats_user_b_idx
  on public.direct_chats(user_b);

create table public.messages (
  id uuid primary key default gen_random_uuid(),

  seq bigint generated always as identity unique,

  chat_id uuid not null references public.direct_chats(id)
    on delete cascade,

  sender_id uuid not null references public.profiles(id)
    on delete cascade,

  client_message_id uuid not null,

  body text not null,

  created_at timestamptz not null default clock_timestamp(),
  edited_at timestamptz,
  deleted_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,

  constraint message_deduplication
    unique(sender_id, client_message_id),

  constraint valid_message_length check (
    (
      deleted_at is null
      and char_length(btrim(body)) between 1 and 4000
      and char_length(body) <= 4000
    )
    or (
      deleted_at is not null and body = ''
    )
  )
);

create index messages_history_idx
  on public.messages(chat_id, seq desc);

create index messages_sender_rate_idx
  on public.messages(sender_id, created_at desc);

create index messages_unread_idx
  on public.messages(chat_id, sender_id)
  where read_at is null and deleted_at is null;

-- Включаем RLS.

alter table public.profiles enable row level security;
alter table public.blocked_users enable row level security;
alter table public.direct_chats enable row level security;
alter table public.messages enable row level security;

revoke all on public.profiles from anon, authenticated;
revoke all on public.blocked_users from anon, authenticated;
revoke all on public.direct_chats from anon, authenticated;
revoke all on public.messages from anon, authenticated;

grant select on public.profiles to authenticated;

grant insert(
  id, username, first_name, last_name, bio, avatar_path
) on public.profiles to authenticated;

grant update(
  username, first_name, last_name, bio, avatar_path
) on public.profiles to authenticated;

grant select on public.blocked_users to authenticated;
grant insert(owner_id, blocked_id)
  on public.blocked_users to authenticated;
grant delete on public.blocked_users to authenticated;

grant select on public.direct_chats to authenticated;
grant select on public.messages to authenticated;

-- Проверка двусторонней блокировки.
-- Функция принимает только другого пользователя.
-- Текущий пользователь определяется по JWT.

create function public.is_blocked(other_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is null or exists (
    select 1 from public.blocked_users b
    where
      (b.owner_id = auth.uid() and b.blocked_id = other_user)
      or
      (b.owner_id = other_user and b.blocked_id = auth.uid())
  );
$$;

revoke all on function public.is_blocked(uuid)
  from public, anon;
grant execute on function public.is_blocked(uuid)
  to authenticated;

create policy profiles_read
on public.profiles for select
to authenticated
using (
  id = (select auth.uid())
  or not public.is_blocked(id)
);

create policy profiles_insert
on public.profiles for insert
to authenticated
with check (id = (select auth.uid()));

create policy profiles_update
on public.profiles for update
to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

create policy blocks_read
on public.blocked_users for select
to authenticated
using (owner_id = (select auth.uid()));

create policy blocks_insert
on public.blocked_users for insert
to authenticated
with check (owner_id = (select auth.uid()));

create policy blocks_delete
on public.blocked_users for delete
to authenticated
using (owner_id = (select auth.uid()));

create policy direct_chats_read
on public.direct_chats for select
to authenticated
using (
  user_a = (select auth.uid())
  or user_b = (select auth.uid())
);

create policy messages_read
on public.messages for select
to authenticated
using (
  exists (
    select 1 from public.direct_chats c
    where c.id = messages.chat_id
      and (
        c.user_a = (select auth.uid())
        or c.user_b = (select auth.uid())
      )
  )
);

-- Запись в messages и direct_chats разрешена только через RPC.
-- Прямых INSERT/UPDATE/DELETE прав у клиента нет.

create function public.username_available(candidate text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth.uid() is not null
    and lower(candidate) ~ '^[a-z0-9_]{3,24}$'
    and not exists (
      select 1 from public.profiles p
      where lower(p.username) = lower(candidate)
        and p.id <> auth.uid()
    );
$$;

create function public.search_profiles(
  query_text text,
  page_number integer default 0
)
returns setof public.profiles
language sql
stable
security invoker
set search_path = ''
as $$
  select p.*
  from public.profiles p
  where auth.uid() is not null
    and p.id <> auth.uid()
    and char_length(btrim(query_text)) between 1 and 100
    and (
      strpos(
        lower(p.username),
        lower(btrim(query_text))
      ) > 0
      or strpos(
        lower(p.first_name || ' ' || p.last_name),
        lower(btrim(query_text))
      ) > 0
    )
  order by
    (lower(p.username) = lower(btrim(query_text))) desc,
    p.username
  limit 20
  offset greatest(0, least(page_number, 1000)) * 20;
$$;

create function public.open_direct_chat(other_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  low_user uuid;
  high_user uuid;
  result_id uuid;
begin
  if me is null or other_user is null or me = other_user then
    raise exception 'invalid_recipient';
  end if;

  if public.is_blocked(other_user) then
    raise exception 'blocked';
  end if;

  if not exists (
    select 1 from public.profiles where id = me
  ) or not exists (
    select 1 from public.profiles where id = other_user
  ) then
    raise exception 'profile_missing';
  end if;

  low_user := least(me, other_user);
  high_user := greatest(me, other_user);

  insert into public.direct_chats(user_a, user_b)
  values(low_user, high_user)
  on conflict(user_a, user_b) do nothing
  returning id into result_id;

  if result_id is null then
    select id into result_id
    from public.direct_chats
    where user_a = low_user and user_b = high_user;
  end if;

  return result_id;
end;
$$;

create function public.send_message(
  target_chat uuid,
  message_body text,
  client_id uuid
)
returns public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  other_user uuid;
  result_message public.messages;
begin
  if me is null or client_id is null then
    raise exception 'not_authenticated';
  end if;

  if message_body is null
    or char_length(btrim(message_body)) = 0
    or char_length(message_body) > 4000 then
    raise exception 'invalid_message';
  end if;

  -- Сериализация отправок одного пользователя.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(me::text, 0)
  );

  select * into result_message
  from public.messages
  where sender_id = me and client_message_id = client_id;

  if found then
    if result_message.chat_id <> target_chat then
      raise exception 'invalid_client_id';
    end if;
    return result_message;
  end if;

  select
    case when c.user_a = me then c.user_b else c.user_a end
  into other_user
  from public.direct_chats c
  where c.id = target_chat and me in(c.user_a, c.user_b);

  if other_user is null then
    raise exception 'access_denied';
  end if;

  if public.is_blocked(other_user) then
    raise exception 'blocked';
  end if;

  if (
    select count(*)
    from public.messages
    where sender_id = me
      and created_at > clock_timestamp() - interval '10 seconds'
  ) >= 15 then
    raise exception 'rate_limit';
  end if;

  insert into public.messages(
    chat_id, sender_id, body, client_message_id
  )
  values(
    target_chat, me, message_body, client_id
  )
  returning * into result_message;

  return result_message;
end;
$$;

create function public.edit_message(
  target_message uuid,
  new_body text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new_body is null
    or char_length(btrim(new_body)) = 0
    or char_length(new_body) > 4000 then
    raise exception 'invalid_message';
  end if;

  update public.messages m
  set body = new_body,
      edited_at = clock_timestamp()
  where m.id = target_message
    and m.sender_id = auth.uid()
    and m.deleted_at is null
    and exists (
      select 1 from public.direct_chats c
      where c.id = m.chat_id
        and auth.uid() in (c.user_a, c.user_b)
        and not public.is_blocked(
          case when c.user_a = auth.uid()
            then c.user_b else c.user_a end
        )
    );

  if not found then
    raise exception 'access_denied';
  end if;
end;
$$;

create function public.delete_message(target_message uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.messages
  set body = '',
      deleted_at = clock_timestamp()
  where id = target_message
    and sender_id = auth.uid()
    and deleted_at is null;

  if not found then
    raise exception 'access_denied';
  end if;
end;
$$;

-- Устройство подтверждает только конкретные полученные сообщения.
-- Чужие статусы менять невозможно.

create function public.ack_messages(
  message_ids uuid[],
  mark_read boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
    or cardinality(message_ids) > 200 then
    raise exception 'access_denied';
  end if;

  update public.messages m
  set
    delivered_at = coalesce(m.delivered_at, clock_timestamp()),
    read_at = case
      when mark_read then coalesce(m.read_at, clock_timestamp())
      else m.read_at
    end
  where m.id = any(message_ids)
    and m.sender_id <> auth.uid()
    and m.deleted_at is null
    and (
      m.delivered_at is null
      or (mark_read and m.read_at is null)
    )
    and exists (
      select 1 from public.direct_chats c
      where c.id = m.chat_id
        and auth.uid() in (c.user_a, c.user_b)
    );
end;
$$;

-- Диалоги появляются в списке только после первого сообщения.

create function public.get_inbox()
returns table(
  chat_id uuid,
  other_id uuid,
  username text,
  first_name text,
  last_name text,
  bio text,
  avatar_path text,
  last_body text,
  last_time timestamptz,
  last_seq bigint,
  unread bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id,
    p.id,
    p.username,
    p.first_name,
    p.last_name,
    p.bio,
    p.avatar_path,
    case when latest.deleted_at is not null
      then 'Сообщение удалено'
      else latest.body end,
    latest.created_at,
    latest.seq,
    (
      select count(*)
      from public.messages um
      where um.chat_id = c.id
        and um.sender_id <> auth.uid()
        and um.read_at is null
        and um.deleted_at is null
    )
  from public.direct_chats c
  join public.profiles p on p.id = (
    case when c.user_a = auth.uid()
      then c.user_b else c.user_a end
  )
  join lateral (
    select m.*
    from public.messages m
    where m.chat_id = c.id
    order by m.seq desc
    limit 1
  ) latest on true
  where auth.uid() in(c.user_a, c.user_b)
  order by latest.seq desc;
$$;

-- Запрещаем анонимный вызов всех RPC проекта.

revoke all on function public.username_available(text)
  from public, anon;

revoke all on function public.search_profiles(text, integer)
  from public, anon;

revoke all on function public.open_direct_chat(uuid)
  from public, anon;

revoke all on function public.send_message(uuid, text, uuid)
  from public, anon;

revoke all on function public.edit_message(uuid, text)
  from public, anon;

revoke all on function public.delete_message(uuid)
  from public, anon;

revoke all on function public.ack_messages(uuid[], boolean)
  from public, anon;

revoke all on function public.get_inbox()
  from public, anon;

grant execute on function public.username_available(text)
  to authenticated;

grant execute on function public.search_profiles(text, integer)
  to authenticated;

grant execute on function public.open_direct_chat(uuid)
  to authenticated;

grant execute on function public.send_message(uuid, text, uuid)
  to authenticated;

grant execute on function public.edit_message(uuid, text)
  to authenticated;

grant execute on function public.delete_message(uuid)
  to authenticated;

grant execute on function public.ack_messages(uuid[], boolean)
  to authenticated;

grant execute on function public.get_inbox()
  to authenticated;

-- Приватный Storage Bucket для фотографий профиля.

insert into storage.buckets(
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values(
  'avatars',
  'avatars',
  false,
  5242880,
  array['image/jpeg','image/png','image/webp']
);

create policy nexora_avatar_upload
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy nexora_avatar_read
on storage.objects for select
to authenticated
using (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (
      select 1 from public.profiles p
      where p.avatar_path = name
        and not public.is_blocked(p.id)
    )
  )
);

create policy nexora_avatar_delete
on storage.objects for delete
to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Подключение PostgreSQL Changes к Supabase Realtime.

alter publication supabase_realtime
  add table public.messages;

alter publication supabase_realtime
  add table public.direct_chats;

commit;
