-- ============================================================
-- Translator · 005 · Вход в разговор по 6-значному коду
-- Выполнять в Supabase → SQL Editor целиком, ПОСЛЕ 004.
-- QR — для тех, кто рядом; 6 цифр — для тех, кто далеко.
-- Защита от подбора: не больше 10 неверных кодов в час на человека.
-- ============================================================

-- ---------- Код у комнаты ----------
alter table public.tr_rooms add column if not exists join_code text check (join_code ~ '^[0-9]{6}$');

-- Среди открытых комнат код не повторяется.
create unique index if not exists tr_rooms_open_code_idx on public.tr_rooms (join_code) where closed_at is null;

-- Свободный код: случайные 6 цифр, которых нет у открытых комнат.
create or replace function public.tr_new_join_code()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code text;
begin
  loop
    v_code := lpad(floor(random() * 1000000)::int::text, 6, '0');
    exit when not exists (select 1 from public.tr_rooms r where r.join_code = v_code and r.closed_at is null);
  end loop;
  return v_code;
end $$;
revoke execute on function public.tr_new_join_code() from public, anon, authenticated;

-- Открытым комнатам, созданным раньше, — тоже код.
update public.tr_rooms set join_code = public.tr_new_join_code()
 where join_code is null and closed_at is null;

-- ---------- Создание комнаты теперь возвращает и код ----------
-- Тип ответа меняется, поэтому функцию сначала удаляем.
drop function if exists public.tr_create_room();

create function public.tr_create_room()
returns table (room_id uuid, join_token text, join_code text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid   uuid := auth.uid();
  v_room  uuid;
  v_token text;
  v_code  text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.tr_profiles p where p.id = v_uid) then
    raise exception 'no_profile';
  end if;
  -- Не больше 3 открытых комнат от одного человека одновременно.
  if (select count(*) from public.tr_rooms r
      where r.created_by = v_uid and r.closed_at is null and r.expires_at > now()) >= 3 then
    raise exception 'too_many_rooms';
  end if;

  -- 24 случайных байта → 32 символа, безопасных для ссылки.
  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  v_code  := public.tr_new_join_code();

  insert into public.tr_rooms (created_by, join_token, join_code) values (v_uid, v_token, v_code)
  returning id into v_room;
  insert into public.tr_room_members (room_id, user_id) values (v_room, v_uid);

  return query select v_room, v_token, v_code;
end $$;

revoke execute on function public.tr_create_room() from public, anon;
grant  execute on function public.tr_create_room() to authenticated;

-- ---------- Неудачные попытки (для защиты от подбора) ----------
create table if not exists public.tr_join_attempts (
  user_id uuid not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists tr_join_attempts_user_idx on public.tr_join_attempts (user_id, at);
alter table public.tr_join_attempts enable row level security;
revoke all on public.tr_join_attempts from anon, authenticated;
grant all on public.tr_join_attempts to service_role;

-- ---------- Вход по коду ----------
-- Возвращает id комнаты или null, если код не подошёл (тогда попытка записывается).
-- Неверный код — не ошибка, а null: иначе отметка о попытке откатилась бы вместе с ошибкой.
-- После 10 неудач за час — ошибка too_many_attempts.
create or replace function public.tr_join_room_by_code(p_code text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_code text := regexp_replace(coalesce(p_code, ''), '\s', '', 'g');
  v_room uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.tr_profiles p where p.id = v_uid) then
    raise exception 'no_profile';
  end if;
  if (select count(*) from public.tr_join_attempts a
      where a.user_id = v_uid and a.at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many_attempts';
  end if;

  select r.id into v_room from public.tr_rooms r
   where v_code ~ '^[0-9]{6}$' and r.join_code = v_code
     and r.closed_at is null and r.expires_at > now();

  if v_room is null then
    insert into public.tr_join_attempts (user_id) values (v_uid);
    return null;
  end if;

  if exists (select 1 from public.tr_room_members m where m.room_id = v_room and m.user_id = v_uid) then
    return v_room;
  end if;
  if (select count(*) from public.tr_room_members m where m.room_id = v_room) >= 10 then
    raise exception 'room_full';
  end if;
  insert into public.tr_room_members (room_id, user_id) values (v_room, v_uid);
  return v_room;
end $$;

revoke execute on function public.tr_join_room_by_code(text) from public, anon;
grant  execute on function public.tr_join_room_by_code(text) to authenticated;

-- Удаление своих данных переводчика — теперь и попытки входа.
create or replace function public.tr_delete_my_data()
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  delete from public.tr_rooms         where created_by = v_uid;
  delete from public.tr_room_members  where user_id = v_uid;
  delete from public.tr_live_sessions where user_id = v_uid;
  delete from public.tr_usage_daily   where user_id = v_uid;
  delete from public.tr_join_attempts where user_id = v_uid;
  delete from public.tr_profiles      where id = v_uid;
end $$;
