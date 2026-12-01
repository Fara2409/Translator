-- Проверка входа по 6-значному коду и защиты от подбора (005).
\set ON_ERROR_STOP on
\set G '''99999999-0000-0000-0000-000000000009'''
\set H '''88888888-0000-0000-0000-000000000008'''

insert into auth.users values (:G), (:H);
insert into public.tr_profiles (id, display_name, speech_lang) values (:G, 'Г', 'ru'), (:H, 'Х', 'tr');

begin; set local role authenticated; select set_config('request.jwt.claim.sub', :G, true);
select room_id as room, join_token as tok, join_code as code from public.tr_create_room() \gset
select t.ok(:'code' ~ '^[0-9]{6}$', 'код комнаты — ровно 6 цифр');
commit;

begin; set local role authenticated; select set_config('request.jwt.claim.sub', :H, true);
select t.ok(public.tr_join_room_by_code(:'code') = :'room'::uuid, 'вход по коду');
select t.ok(public.tr_join_room_by_code(:'code') = :'room'::uuid, 'повторный вход по коду не ломается');
select t.ok(public.tr_join_room_by_code(' ' || substr(:'code', 1, 3) || ' ' || substr(:'code', 4) || ' ') = :'room'::uuid, 'пробелы в коде не мешают');
select t.ok(public.tr_join_room_by_code('abc') is null, 'не цифры — не найдено');
commit;
select t.ok((select count(*) from public.tr_join_attempts where user_id = :H) = 1, 'неверная попытка записана, хотя ответ — null');

-- Подбор: после 10 неверных попыток за час — блок даже для верного кода
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :H, true);
select public.tr_join_room_by_code(lpad(i::text, 6, '0')) from generate_series(1, 9) i
  where lpad(i::text, 6, '0') <> :'code';
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :H, true);
select t.fails(format('select public.tr_join_room_by_code(%L)', :'code'), 'too_many_attempts', 'после 10 неудач — блок на час');
commit;
-- через час можно снова
update public.tr_join_attempts set at = now() - interval '61 minutes' where user_id = :H;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :H, true);
select t.ok(public.tr_join_room_by_code(:'code') = :'room'::uuid, 'через час блок снимается');
commit;

-- Пользователь не видит чужие попытки и не может их писать
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :G, true);
select t.fails('select * from public.tr_join_attempts', 'permission denied', 'попытки закрыты для пользователей');
commit;

-- Закрытая комната по коду не находится, код освобождается
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :G, true);
select public.tr_close_room(:'room');
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :H, true);
select t.ok(public.tr_join_room_by_code(:'code') is null, 'закрытая комната по коду не находится');
commit;

-- Истёкшая комната по коду не находится
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :G, true);
select room_id as room2, join_code as code2 from public.tr_create_room() \gset
commit;
update public.tr_rooms set expires_at = now() - interval '1 minute' where id = :'room2';
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :H, true);
select t.ok(public.tr_join_room_by_code(:'code2') is null, 'истёкшая комната по коду не находится');
commit;

begin; set local role anon;
select t.fails($$select public.tr_join_room_by_code('123456')$$, 'permission denied', 'anon не может входить по коду');
commit;

-- Вход по ссылке (токену) по-прежнему работает
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :G, true);
select room_id as room3, join_token as tok3 from public.tr_create_room() \gset
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :H, true);
select t.ok(public.tr_join_room(:'tok3') = :'room3'::uuid, 'вход по ссылке работает как раньше');
commit;

\echo 'ВСЕ ПРОВЕРКИ КОДА ПРОШЛИ'
