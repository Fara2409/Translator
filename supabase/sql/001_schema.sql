-- ============================================================
-- Translator · 001 · Таблицы и правила доступа
-- Живёт в ОБЩЕМ проекте Supabase с Daily Planner: всё переводчика — с приставкой tr_.
-- Выполнять в Supabase → SQL Editor целиком, ПЕРВЫМ.
-- Права выдаём явно: автоматическая выдача прав в проекте выключена.
-- ============================================================

-- ---------- Профиль: имя и язык речи ----------
create table public.tr_profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  speech_lang  text not null check (speech_lang in ('ru', 'tr', 'az', 'en')),
  ui_lang      text not null default 'ru' check (ui_lang in ('ru', 'az', 'en')),
  created_at   timestamptz not null default now()
);

-- ---------- Комнаты разговора ----------
-- Разовая комната живёт 6 часов или до закрытия создателем.
create table public.tr_rooms (
  id          uuid primary key default gen_random_uuid(),
  created_by  uuid not null references auth.users (id) on delete cascade,
  join_token  text not null unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '6 hours',
  closed_at   timestamptz
);

create table public.tr_room_members (
  room_id   uuid not null references public.tr_rooms (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index tr_room_members_user_idx on public.tr_room_members (user_id);

-- ---------- Учёт соединений с переводчиком ----------
-- Пишет и читает только сервер (Edge Functions через service_role).
-- Тексты разговоров здесь НЕ хранятся — только время.
create table public.tr_live_sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  room_id     uuid references public.tr_rooms (id) on delete set null,
  target_lang text not null check (target_lang in ('ru', 'tr', 'az', 'en')),
  started_at  timestamptz not null default now(),
  ended_at    timestamptz
);
create index tr_live_sessions_open_idx on public.tr_live_sessions (started_at) where ended_at is null;

create table public.tr_usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  day     date not null,
  seconds integer not null default 0 check (seconds >= 0),
  primary key (user_id, day)
);

-- ---------- Вспомогательные функции для правил доступа ----------
-- security definer: читают room_members в обход RLS, иначе правила зациклятся.
create or replace function public.tr_is_room_member(p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tr_room_members m
    where m.room_id = p_room and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.tr_room_is_open(p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tr_rooms r
    where r.id = p_room and r.closed_at is null and r.expires_at > now()
  );
$$;

-- Есть ли у меня общая комната с этим человеком (чтобы видеть его имя и язык).
create or replace function public.tr_shares_room_with(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.tr_room_members a
    join public.tr_room_members b on b.room_id = a.room_id
    where a.user_id = (select auth.uid()) and b.user_id = p_user
  );
$$;

revoke execute on function public.tr_is_room_member(uuid)   from public, anon;
revoke execute on function public.tr_room_is_open(uuid)     from public, anon;
revoke execute on function public.tr_shares_room_with(uuid) from public, anon;
grant  execute on function public.tr_is_room_member(uuid)   to authenticated, service_role;
grant  execute on function public.tr_room_is_open(uuid)     to authenticated, service_role;
grant  execute on function public.tr_shares_room_with(uuid) to authenticated, service_role;

-- ---------- RLS ----------
alter table public.tr_profiles      enable row level security;
alter table public.tr_rooms         enable row level security;
alter table public.tr_room_members  enable row level security;
alter table public.tr_live_sessions enable row level security;
alter table public.tr_usage_daily   enable row level security;

-- Профили: свой — читать и менять; чужой — только читать, если есть общая комната.
create policy tr_profiles_select on public.tr_profiles for select to authenticated
  using (id = (select auth.uid()) or public.tr_shares_room_with(id));
create policy tr_profiles_insert on public.tr_profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy tr_profiles_update on public.tr_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Комнаты и участники: видят только участники. Записывать — только через функции (002).
create policy tr_rooms_select on public.tr_rooms for select to authenticated
  using (public.tr_is_room_member(id));
create policy tr_room_members_select on public.tr_room_members for select to authenticated
  using (public.tr_is_room_member(room_id));

-- Свой расход минут можно посмотреть.
create policy tr_usage_daily_select on public.tr_usage_daily for select to authenticated
  using (user_id = (select auth.uid()));

-- live_sessions: политик для пользователей нет — доступ только у сервера.

-- ---------- Права ----------
revoke all on public.tr_profiles, public.tr_rooms, public.tr_room_members,
              public.tr_live_sessions, public.tr_usage_daily from anon, authenticated;

grant select, insert, update on public.tr_profiles     to authenticated;
grant select                 on public.tr_rooms        to authenticated;
grant select                 on public.tr_room_members to authenticated;
grant select                 on public.tr_usage_daily  to authenticated;

grant all on public.tr_profiles, public.tr_rooms, public.tr_room_members,
             public.tr_live_sessions, public.tr_usage_daily to service_role;
