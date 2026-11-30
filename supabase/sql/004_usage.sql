-- ============================================================
-- Translator · 004 · Учёт минут и удаление данных переводчика
-- Выполнять в Supabase → SQL Editor целиком, ПОСЛЕ 003.
-- ============================================================

-- Закрыть свои открытые соединения и засчитать время (вызывает только сервер,
-- функция live-end). Всё в одной команде: повторный вызов ничего не удвоит.
-- Одно соединение засчитывается максимум на 600 секунд.
-- Возвращает, сколько соединений закрыто.
create or replace function public.tr_end_sessions(p_user uuid, p_ids uuid[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count   integer;
  v_seconds integer;
begin
  with closed as (
    update public.tr_live_sessions s
       set ended_at = now()
     where s.id = any (p_ids) and s.user_id = p_user and s.ended_at is null
    returning least(extract(epoch from now() - s.started_at), 600)::integer as secs
  )
  select count(*), coalesce(sum(secs), 0) into v_count, v_seconds from closed;

  if v_count > 0 then
    insert into public.tr_usage_daily as u (user_id, day, seconds)
    values (p_user, (now() at time zone 'utc')::date, v_seconds)
    on conflict (user_id, day) do update set seconds = u.seconds + excluded.seconds;
  end if;

  return v_count;
end $$;

revoke execute on function public.tr_end_sessions(uuid, uuid[]) from public, anon, authenticated;
grant  execute on function public.tr_end_sessions(uuid, uuid[]) to service_role;

-- Удалить ВСЕ свои данные переводчика: профиль, свои комнаты, участие в чужих,
-- учёт минут. Сам аккаунт остаётся — он общий с Daily Planner.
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
  delete from public.tr_profiles      where id = v_uid;
end $$;

revoke execute on function public.tr_delete_my_data() from public, anon;
grant  execute on function public.tr_delete_my_data() to authenticated;
