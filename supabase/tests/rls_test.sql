-- Проверка правил доступа. Запуск: stubs.sql → 001–003 → этот файл (psql, ON_ERROR_STOP).
-- A — создатель комнаты, B — вошёл по ссылке, C — посторонний.
\set ON_ERROR_STOP on
\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
\set C '''cccccccc-0000-0000-0000-000000000003'''

insert into auth.users values (:A), (:B), (:C);

-- ---------- Профили ----------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :A, true);
insert into public.tr_profiles (id, display_name, speech_lang) values (:A, 'Ахмет', 'tr');
select t.fails($$insert into public.tr_profiles (id, display_name, speech_lang) values ('bbbbbbbb-0000-0000-0000-000000000002', 'Чужой', 'ru')$$,
  'row-level security', 'нельзя создать профиль за другого');
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :B, true);
insert into public.tr_profiles (id, display_name, speech_lang) values (:B, 'Бабушка', 'ru');
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :C, true);
insert into public.tr_profiles (id, display_name, speech_lang) values (:C, 'Посторонний', 'en');
commit;

-- ---------- Без входа ----------
begin; set local role anon;
select t.fails('select public.tr_create_room()', 'permission denied', 'anon не может создать комнату');
select t.fails($$select public.tr_join_room('x')$$, 'permission denied', 'anon не может войти в комнату');
select t.fails('select * from public.tr_profiles', 'permission denied', 'anon не читает профили');
commit;

-- ---------- A создаёт комнату ----------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :A, true);
select room_id as room, join_token as tok from public.tr_create_room() \gset
select t.ok(length(:'tok') >= 32, 'токен комнаты длинный и случайный');
select t.ok((select count(*) from public.tr_room_members where room_id = :'room') = 1, 'создатель сразу участник');
commit;

-- ---------- C — посторонний ----------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :C, true);
select t.ok((select count(*) from public.tr_rooms) = 0, 'C не видит комнату');
select t.ok((select count(*) from public.tr_room_members) = 0, 'C не видит участников');
select t.ok((select count(*) from public.tr_profiles where id <> auth.uid()) = 0, 'C не видит чужие профили');
select t.fails(format('insert into public.tr_room_members (room_id, user_id) values (%L, %L)', :'room', :C),
  'permission denied', 'C не может записать себя в комнату напрямую');
select t.fails($$select public.tr_join_room('wrong-token')$$, 'room_not_found', 'неверный токен');
select t.fails('select public.tr_close_room(' || quote_literal(:'room') || ')', 'not_owner', 'C не может закрыть чужую комнату');
select set_config('realtime.topic', 'room:' || :'room', true);
select t.fails($$insert into realtime.messages (topic, extension, event, payload) values (realtime.topic(), 'broadcast', 'tr', '{}')$$,
  'row-level security', 'C не может писать в канал комнаты');
select t.ok((select count(*) from realtime.messages) = 0, 'C не может читать канал комнаты');
commit;

-- ---------- B входит по ссылке ----------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :B, true);
select t.ok(public.tr_join_room(:'tok') = :'room'::uuid, 'B вошёл по токену');
select t.ok(public.tr_join_room(:'tok') = :'room'::uuid, 'повторный вход не ломается');
select t.ok((select count(*) from public.tr_room_members where room_id = :'room') = 2, 'B видит двух участников');
select t.ok((select display_name from public.tr_profiles where id = :A) = 'Ахмет', 'B видит имя A');
select t.fails('select public.tr_close_room(' || quote_literal(:'room') || ')', 'not_owner', 'B не может закрыть комнату A');
update public.tr_profiles set display_name = 'взлом' where id = :A;
select t.ok((select display_name from public.tr_profiles where id = :A) = 'Ахмет', 'B не может менять профиль A');
select t.fails('select * from public.tr_live_sessions', 'permission denied', 'live_sessions закрыта для пользователей');
select set_config('realtime.topic', 'room:' || :'room', true);
insert into realtime.messages (topic, extension, event, payload) values (realtime.topic(), 'broadcast', 'tr', '{}');
select t.ok((select count(*) from realtime.messages) = 1, 'B пишет и читает канал своей комнаты');
select set_config('realtime.topic', 'room:not-a-uuid', true);
select t.ok((select count(*) from realtime.messages) = 0, 'кривое имя канала — доступа нет');
commit;

-- C всё ещё не видит профиль B
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :C, true);
select t.ok((select count(*) from public.tr_profiles where id = :B) = 0, 'C не видит профиль B');
commit;

-- ---------- Свой профиль можно менять ----------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :B, true);
update public.tr_profiles set speech_lang = 'az' where id = :B;
select t.ok((select speech_lang from public.tr_profiles where id = :B) = 'az', 'B меняет свой язык');
select t.fails($$update public.tr_profiles set speech_lang = 'de' where id = auth.uid()$$, 'check', 'язык только из списка');
commit;

-- ---------- Закрытие ----------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :A, true);
select public.tr_close_room(:'room');
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :C, true);
select t.fails(format('select public.tr_join_room(%L)', :'tok'), 'room_closed', 'в закрытую комнату не войти');
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :B, true);
select set_config('realtime.topic', 'room:' || :'room', true);
select t.fails($$insert into realtime.messages (topic, extension, event, payload) values (realtime.topic(), 'broadcast', 'tr', '{}')$$,
  'row-level security', 'в канал закрытой комнаты писать нельзя');
commit;

-- ---------- Истёкшая комната ----------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :A, true);
select room_id as room2, join_token as tok2 from public.tr_create_room() \gset
commit;
update public.tr_rooms set expires_at = now() - interval '1 minute' where id = :'room2';
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :C, true);
select t.fails(format('select public.tr_join_room(%L)', :'tok2'), 'room_closed', 'в истёкшую комнату не войти');
commit;

-- ---------- Без профиля комнату не создать ----------
insert into auth.users values ('dddddddd-0000-0000-0000-000000000004');
begin; set local role authenticated; select set_config('request.jwt.claim.sub', 'dddddddd-0000-0000-0000-000000000004', true);
select t.fails('select public.tr_create_room()', 'no_profile', 'без профиля комнату не создать');
commit;

-- ---------- Удаление аккаунта убирает всё ----------
delete from auth.users where id = :A;
select t.ok((select count(*) from public.tr_rooms where created_by = :A) = 0, 'комнаты A удалены вместе с аккаунтом');
select t.ok((select count(*) from public.tr_profiles where id = :A) = 0, 'профиль A удалён');

\echo 'ВСЕ ПРОВЕРКИ ПРОШЛИ'
