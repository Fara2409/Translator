-- ============================================================
-- Translator · 003 · Доступ к каналу разговора (Realtime)
-- Выполнять в Supabase → SQL Editor целиком, ПОСЛЕ 002.
-- Канал называется room:<id комнаты>. Читать и писать в него
-- (перевод, «кто в комнате») могут только участники открытой комнаты.
-- Канал приватный (private: true в приложении), поэтому эти правила работают
-- без изменения общих настроек Realtime — Daily Planner они не затрагивают.
-- «Allow public access» в Realtime → Settings НЕ выключать: на нём работает Daily Planner.
-- ============================================================

create or replace function public.tr_can_use_room_topic(p_topic text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_room uuid;
begin
  if p_topic is null or p_topic !~ '^room:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_room := substr(p_topic, 6)::uuid;
  return public.tr_is_room_member(v_room) and public.tr_room_is_open(v_room);
end $$;

revoke execute on function public.tr_can_use_room_topic(text) from public, anon;
grant  execute on function public.tr_can_use_room_topic(text) to authenticated;

drop policy if exists tr_room_channel_read  on realtime.messages;
drop policy if exists tr_room_channel_write on realtime.messages;

create policy tr_room_channel_read on realtime.messages for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.tr_can_use_room_topic((select realtime.topic()))
  );

create policy tr_room_channel_write on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.tr_can_use_room_topic((select realtime.topic()))
  );
