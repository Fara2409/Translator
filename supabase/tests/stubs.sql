-- Заглушки того, что в Supabase уже есть: роли, auth.uid(), схема realtime.
-- Нужны ТОЛЬКО для проверки правил доступа на локальном Postgres.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;

create schema extensions;
create extension pgcrypto schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

create schema realtime;
create table realtime.messages (
  id bigserial primary key, topic text not null, extension text not null,
  payload jsonb, event text, private boolean default true, inserted_at timestamptz default now()
);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as
  $$ select current_setting('realtime.topic', true) $$;
grant usage on schema realtime to anon, authenticated;
grant select, insert on realtime.messages to authenticated;
grant usage, select on sequence realtime.messages_id_seq to authenticated;

grant usage on schema public to anon, authenticated, service_role;

-- Помощники для проверок
create schema t;
grant usage on schema t to public;
create function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'ПРОВЕРКА НЕ ПРОШЛА: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;
create function t.fails(q text, expected text, msg text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'ПРОВЕРКА НЕ ПРОШЛА: % (ожидали ошибку «%», а её не было)', msg, expected;
exception when others then
  if sqlerrm like 'ПРОВЕРКА НЕ ПРОШЛА%' then raise; end if;
  if position(expected in sqlerrm) = 0 then
    raise exception 'ПРОВЕРКА НЕ ПРОШЛА: % (ожидали «%», получили «%»)', msg, expected, sqlerrm;
  end if;
  raise notice 'ok: %', msg;
end $$;
grant execute on all functions in schema t to public;
