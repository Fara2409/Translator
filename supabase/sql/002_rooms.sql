-- ============================================================
-- Translator · 002 · Функции комнат
-- Выполнять в Supabase → SQL Editor целиком, ПОСЛЕ 001.
-- Вступать в комнату и закрывать её можно только через эти функции.
-- Ошибки (текст ошибки → что показать человеку):
--   not_authenticated, no_profile, too_many_rooms,
--   room_not_found, room_closed, room_full, not_owner
-- ============================================================

-- Создать разовую комнату. Создатель сразу становится участником.
create or replace function public.tr_create_room()
returns table (room_id uuid, join_token text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid   uuid := auth.uid();
  v_room  uuid;
  v_token text;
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

  insert into public.tr_rooms (created_by, join_token) values (v_uid, v_token)
  returning id into v_room;
  insert into public.tr_room_members (room_id, user_id) values (v_room, v_uid);

  return query select v_room, v_token;
end $$;

-- Войти в комнату по токену из QR-кода. Повторный вход ничего не ломает.
create or replace function public.tr_join_room(p_token text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_room public.tr_rooms%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.tr_profiles p where p.id = v_uid) then
    raise exception 'no_profile';
  end if;

  select * into v_room from public.tr_rooms r where r.join_token = p_token;
  if not found then raise exception 'room_not_found'; end if;
  if v_room.closed_at is not null or v_room.expires_at <= now() then
    raise exception 'room_closed';
  end if;

  if exists (select 1 from public.tr_room_members m where m.room_id = v_room.id and m.user_id = v_uid) then
    return v_room.id;
  end if;
  -- Не больше 10 человек в комнате.
  if (select count(*) from public.tr_room_members m where m.room_id = v_room.id) >= 10 then
    raise exception 'room_full';
  end if;

  insert into public.tr_room_members (room_id, user_id) values (v_room.id, v_uid);
  return v_room.id;
end $$;

-- Закрыть комнату (только создатель). После этого в неё не войти и канал закрыт.
create or replace function public.tr_close_room(p_room uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.tr_rooms r where r.id = p_room and r.created_by = v_uid) then
    raise exception 'not_owner';
  end if;
  update public.tr_rooms set closed_at = now() where id = p_room and closed_at is null;
end $$;

revoke execute on function public.tr_create_room()     from public, anon;
revoke execute on function public.tr_join_room(text)   from public, anon;
revoke execute on function public.tr_close_room(uuid)  from public, anon;
grant  execute on function public.tr_create_room()     to authenticated;
grant  execute on function public.tr_join_room(text)   to authenticated;
grant  execute on function public.tr_close_room(uuid)  to authenticated;
