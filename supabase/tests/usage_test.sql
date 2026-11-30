-- Проверка учёта минут и удаления данных переводчика (004).
\set ON_ERROR_STOP on
\set U '''eeeeeeee-0000-0000-0000-000000000005'''
\set V '''ffffffff-0000-0000-0000-000000000006'''

insert into auth.users values (:U), (:V);
insert into public.tr_profiles (id, display_name, speech_lang) values (:U, 'У', 'ru'), (:V, 'В', 'tr');

-- Сессии: s1 и s2 — мои (2 и 15 минут назад), s3 — чужая.
insert into public.tr_live_sessions (id, user_id, target_lang, started_at) values
  ('00000000-0000-0000-0000-0000000000a1', :U, 'tr', now() - interval '2 minutes'),
  ('00000000-0000-0000-0000-0000000000a2', :U, 'az', now() - interval '15 minutes'),
  ('00000000-0000-0000-0000-0000000000a3', :V, 'ru', now() - interval '1 minute');

-- Пользователь не может вызвать серверную функцию напрямую
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :U, true);
select t.fails($$select public.tr_end_sessions('eeeeeeee-0000-0000-0000-000000000005', array['00000000-0000-0000-0000-0000000000a1']::uuid[])$$,
  'permission denied', 'tr_end_sessions доступна только серверу');
commit;

begin; set local role service_role;
-- закрываем свою и чужую — чужая должна остаться открытой
select t.ok(public.tr_end_sessions(:U, array['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a3']::uuid[]) = 1,
  'закрыта только своя сессия');
commit;
select t.ok((select ended_at is null from public.tr_live_sessions where id = '00000000-0000-0000-0000-0000000000a3'), 'чужая сессия не тронута');
select t.ok((select seconds between 115 and 125 from public.tr_usage_daily where user_id = :U), 'засчитано около 120 секунд');

begin; set local role service_role;
select t.ok(public.tr_end_sessions(:U, array['00000000-0000-0000-0000-0000000000a1']::uuid[]) = 0, 'повторное закрытие ничего не делает');
commit;
select t.ok((select seconds between 115 and 125 from public.tr_usage_daily where user_id = :U), 'секунды не удвоились');

begin; set local role service_role;
select public.tr_end_sessions(:U, array['00000000-0000-0000-0000-0000000000a2']::uuid[]);
commit;
select t.ok((select seconds between 715 and 725 from public.tr_usage_daily where user_id = :U), 'старая сессия засчитана максимум 600 секунд');

-- Удаление своих данных переводчика
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :U, true);
select room_id as r_u from public.tr_create_room() \gset
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :V, true);
select room_id as r_v, join_token as t_v from public.tr_create_room() \gset
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :U, true);
select public.tr_join_room(:'t_v');
select public.tr_delete_my_data();
commit;
select t.ok((select count(*) from public.tr_profiles where id = :U) = 0, 'профиль удалён');
select t.ok((select count(*) from public.tr_rooms where id = :'r_u') = 0, 'мои комнаты удалены');
select t.ok((select count(*) from public.tr_room_members where user_id = :U) = 0, 'я вышел из чужих комнат');
select t.ok((select count(*) from public.tr_rooms where id = :'r_v') = 1, 'чужая комната осталась');
select t.ok((select count(*) from public.tr_usage_daily where user_id = :U) = 0, 'учёт минут удалён');
select t.ok((select count(*) from public.tr_live_sessions where user_id = :U) = 0, 'сессии удалены');
select t.ok((select count(*) from auth.users where id = :U) = 1, 'сам аккаунт (общий с Daily Planner) остался');
select t.ok((select count(*) from public.tr_profiles where id = :V) = 1, 'данные другого человека не тронуты');

begin; set local role anon;
select t.fails('select public.tr_delete_my_data()', 'permission denied', 'anon не может удалять');
commit;

\echo 'ВСЕ ПРОВЕРКИ УЧЁТА ПРОШЛИ'
