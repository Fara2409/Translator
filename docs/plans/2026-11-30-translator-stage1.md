# Translator — этап 1: план реализации

> **Для исполнителя:** ОБЯЗАТЕЛЬНЫЙ НАВЫК: superpowers:executing-plans (или superpowers:subagent-driven-development). Шаги отмечаются галочками (`- [ ]`).

**Цель:** зарегистрированные пользователи заходят в разовую комнату по QR. Говорящий нажимает «Говорю», и у остальных по ходу речи появляется перевод на их язык.

**Архитектура:**
- Клиент: PWA на React + Vite, лежит на GitHub Pages.
- Телефон говорящего получает от Edge Function `live-token` одноразовые токены Gemini, по одному на каждый язык слушателей, и сам держит WebSocket к `gemini-3.5-live-translate-preview`.
- Расшифровка оригинала и перевода рассылается в приватный канал Supabase Realtime Broadcast `room:<id>`. В базу тексты не пишутся.
- Лимиты:
  - общий: не больше 5 открытых соединений на весь проект;
  - личный: 3600 секунд в день на пользователя.
  Оба считаются в Postgres через `live_sessions` и `usage_daily`.

**Стек:**
- React 19, Vite, `@supabase/supabase-js` v2, `qrcode` (npm);
- Supabase: Postgres, Auth, Realtime, Edge Functions на Deno;
- Gemini Live API (v1beta, ephemeral tokens);
- тесты: `node --test` (Node 22, `--experimental-strip-types`) и локальный Postgres 16.

**Спецификация:** `docs/2026-11-30-translator-design.md`. Все разделы, на которые ссылается план, — оттуда.

## Общие ограничения
- Модель: `models/gemini-3.5-live-translate-preview`. Звук на вход: PCM 16 бит, 16 кГц, моно, куски по 100 мс (1600 сэмплов). `mimeType: 'audio/pcm;rate=16000'`.
- Формат setup (проверен на пробе):
  - `translationConfig` и `responseModalities` внутри `generationConfig`;
  - `inputAudioTranscription` и `outputAudioTranscription` на уровне `setup`;
  - `echoTargetLanguage: false`.
- Языки речи и интерфейса: `ru`, `tr`, `az`, `en`. Интерфейс: RU / AZ / EN, язык по умолчанию — язык устройства.
- Лимиты: `MAX_ACTIVE_SESSIONS = 5`, `DAILY_LIMIT_SECONDS = 3600`. Сессия без отметки конца считается закрытой через 10 минут после старта. После ошибки квоты (1011 или 429) повтор не раньше чем через 30 с.
- Тексты разговоров: никогда в БД и никогда в логах.
- Ключ Gemini только в секретах Supabase (`GEMINI_API_KEY`).
- Права доступа к таблицам выдаём сами: RLS на каждой таблице, `grant` для `authenticated` и отдельно для `service_role`, `revoke all … from anon`.
- `security definer` функции всегда с `set search_path = ''` и `revoke execute … from public, anon`.
- `vite.config.js`: `base: '/Translator/'`. Поля ввода — шрифт 16px.
- Порядок выкладки: SQL → функции Supabase → GitHub.
- Фархаду инструкции даются по одному шагу за раз. SQL и функции — целыми файлами, через запись на его компьютер; после каждой записи сверять размер.

## Что проверить особо (Review Focus)
1. **Говорящий заблокировал экран или свернул приложение посреди речи.** Ожидается: соединение закрывается, `live-end` вызывается при `visibilitychange → hidden`. Если не успел — сессию освобождает правило «10 минут». Тест в задаче 5.
2. **Говорящий забыл выключить «Говорю».** Ожидается: автостоп после 60 с без речи (пик звука ниже 0.02). Тест в задаче 5.
3. **Двое нажали «Говорю» одновременно.** Ожидается: две отдельные карточки, по одной на говорящего, без склейки текстов. Тест в задаче 6.
4. **Комната закрыта или истекла, а кто-то нажал «Говорю».** Ожидается: `live-token` отвечает 403 `room_closed`, телефон пишет «Разговор закончен». Тест в задаче 3.
5. **Все в комнате говорят на одном языке с говорящим.** Ожидается: соединение не открывается и токен не запрашивается, на экране «Переводить некому». Тест в задаче 6.

---

## Структура файлов
```
.github/workflows/deploy.yml     сборка и выкладка на Pages
index.html, vite.config.js, package.json
public/manifest.webmanifest, public/sw.js, public/icons/*, public/privacy.html
public/spike/index.html          проба (переносится из spike/)
src/main.jsx, src/App.jsx        маршрутизация: вход → профиль → комнаты → разговор
src/supabase.js                  клиент Supabase (URL и publishable key)
src/i18n.js                      словарь RU/AZ/EN + detectLang()
src/auth/*                       перенос экрана входа из Daily-Planner
src/profile/ProfileScreen.jsx    имя + язык речи
src/rooms/RoomsScreen.jsx        создать комнату / войти по ссылке
src/rooms/QrPanel.jsx            QR со ссылкой ?join=<token>
src/room/RoomScreen.jsx          лента, кнопка «Говорю», участники
src/room/feed.js                 чистая логика ленты
src/room/targets.js              чистая логика выбора языков перевода
src/live/pcm.js                  чистые функции для звука
src/live/mic-worklet.js          AudioWorklet (из пробы)
src/live/translator.js           класс LiveTranslator: одно соединение с Gemini
src/live/session.js              SpeakSession: токены + N переводчиков + broadcast + live-end
supabase/sql/001_schema.sql      таблицы, RLS, grant
supabase/sql/002_rooms.sql       security definer функции комнат
supabase/sql/003_realtime.sql    политики для приватного канала room:<id>
supabase/tests/stubs.sql         заглушки auth.uid(), realtime.topic(), realtime.messages
supabase/tests/rls_test.sql      проверки доступа (локальный Postgres)
supabase/functions/live-token/index.ts
supabase/functions/live-end/index.ts
supabase/functions/delete-account/index.ts
tests/*.test.js, tests/*.test.ts тесты на node --test
```

---

### Задача 1: Каркас приложения, PWA, выкладка, три языка

**Файлы:** создать всё из блока «каркас» выше: workflow, vite, manifest, sw, `i18n.js`, `App.jsx` с заглушками экранов. Перенести `spike/index.html` → `public/spike/index.html`.

**Интерфейсы — что задача даёт другим:**
- `t(key: string, vars?: object) => string`;
- `getLang() => 'ru'|'az'|'en'`, `setLang(lang)`;
- `detectLang(navigatorLanguages: string[]) => 'ru'|'az'|'en'`.

- [ ] **Шаг 1: Написать тест** `tests/i18n.test.js`:
  - у `ru`, `az`, `en` одинаковый набор ключей;
  - `detectLang(['az-AZ'])==='az'`, `detectLang(['tr-TR','ru'])==='ru'`, `detectLang(['de'])==='en'`.
- [ ] **Шаг 2:** `node --test tests/` → FAIL (модуля нет).
- [ ] **Шаг 3:** Написать `src/i18n.js` и каркас. `sw.js`: сначала сеть, кэш как запасной вариант, `CACHE = 'translator-v1'`. Workflow: checkout → setup-node 22 → `npm ci` → `npm run build` → upload-pages-artifact → deploy-pages.
- [ ] **Шаг 4:** `node --test tests/` → PASS. Затем `npm install && npm run build` у Фархада → в `dist/` есть `index.html` и `spike/index.html`.
- [ ] **Шаг 5 (Фархад):** Settings → Pages → Source: **GitHub Actions**. Commit, затем Push. Проверить: открываются `fara2409.github.io/Translator/` и `/Translator/spike/`.

### Задача 2: База — таблицы, функции комнат, доступ к каналу

**Файлы:** `supabase/sql/001_schema.sql`, `002_rooms.sql`, `003_realtime.sql`, `supabase/tests/stubs.sql`, `supabase/tests/rls_test.sql`.

**Интерфейсы — что задача даёт другим** (вызываются через `supabase.rpc`):
- Таблицы:
  - `profiles(id uuid pk = auth.users.id, display_name text not null, speech_lang text check in ('ru','tr','az','en'), ui_lang text, created_at)`;
  - `rooms(id uuid pk, created_by uuid, join_token text unique, expires_at timestamptz, closed_at timestamptz)`;
  - `room_members(room_id, user_id, joined_at, pk(room_id,user_id))`;
  - `live_sessions(id uuid pk, user_id, room_id, target_lang, started_at, ended_at)`;
  - `usage_daily(user_id, day date, seconds int, pk(user_id,day))`.
- Функции:
  - `create_room() returns table(room_id uuid, join_token text)`: токен — 24 случайных байта в base64url, `expires_at = now()+6h`, создатель сразу участник;
  - `join_room(p_token text) returns uuid`: ошибка `room_not_found` или `room_closed`;
  - `close_room(p_room uuid) returns void`: только создатель;
  - `is_room_member(p_room uuid) returns boolean`: вспомогательная для RLS, `security definer`, `stable`;
  - `room_is_open(p_room uuid) returns boolean`.
- RLS:
  - `profiles`: читать свой профиль и профили тех, с кем есть общая комната; менять только свой;
  - `rooms` и `room_members`: select только участникам; прямые insert/update/delete запрещены (всё через функции);
  - `live_sessions` и `usage_daily`: только `service_role`, а `authenticated` может читать свои строки `usage_daily`.
- `003_realtime.sql`: политики на `realtime.messages` для select и insert при `realtime.topic() = 'room:' || room_id` и `public.is_room_member(room_id)`; комната должна быть открыта.

- [ ] **Шаг 1: Написать `rls_test.sql`.** Три пользователя: A — создатель, B — вошёл по токену, C — посторонний. Каждая проверка выполняется под `set local role authenticated` + `set local request.jwt.claim.sub`. Проверки:
  - C не видит комнату и участников;
  - C не может `insert into room_members` напрямую;
  - `join_room('wrong')` → ошибка `room_not_found`;
  - после `close_room` вызов `join_room` → `room_closed`;
  - B не может закрыть комнату A;
  - B видит `display_name` A, а C — не видит;
  - `authenticated` не читает `live_sessions`;
  - политика realtime: B проходит для `room:<id>`, C не проходит;
  - `anon` не может вызвать ни одну функцию.
- [ ] **Шаг 2:** Поднять локальный кластер, применить `stubs.sql` и `rls_test.sql` без схемы → FAIL.
- [ ] **Шаг 3:** Написать 001–003.
- [ ] **Шаг 4:** Применить `stubs.sql` + 001–003 + `rls_test.sql` → все проверки PASS. Каждая проверка сравнивает ожидаемое с полученным через `raise exception`.
- [ ] **Шаг 5 (Фархад):**
  1. Новый проект Supabase `translator`, регион Frankfurt.
  2. Выключить автоматическую выдачу прав новым таблицам.
  3. В SQL Editor по очереди выполнить 001, 002, 003, вставляя каждый файл целиком.
  4. Realtime → Settings: выключить «Allow public access».
- [ ] **Шаг 6:** Commit `supabase/sql`, `supabase/tests`.

### Задача 3: Функция `live-token`

**Файлы:** `supabase/functions/live-token/index.ts`, `tests/live-token.test.ts`.

**Интерфейсы:**
- Даёт клиенту: `POST { room_id: string, target_langs: string[] }` с JWT пользователя → ответ:
  - `200 { sessions: [{ session_id, target_lang, token, expires_at }] }`;
  - или ошибка: `401 unauthorized`, `400 bad_request`, `403 not_member | room_closed`, `409 busy`, `429 daily_limit`, `502 gemini_error`.
- Внутри: `export async function handle(req: Request, deps: Deps): Promise<Response>`.
  - `Deps = { getUser(jwt), isMember(room,user), roomOpen(room), activeSessions(), usedSecondsToday(user), insertSessions(rows), createGeminiToken(lang), now() }`.
  - `Deno.serve` вызывается только при `typeof Deno !== 'undefined'`, с настоящими зависимостями: service-role клиент и `fetch` на `https://generativelanguage.googleapis.com/v1beta/auth_tokens`.
- Тело запроса токена:
  ```
  { uses: 1, expireTime: now+30m, newSessionExpireTime: now+1m,
    liveConnectConstraints: { model: MODEL, config: {
      responseModalities: ['AUDIO'], inputAudioTranscription: {}, outputAudioTranscription: {},
      translationConfig: { targetLanguageCode: lang, echoTargetLanguage: false } } } }
  ```

- [ ] **Шаг 1:** Тесты с поддельными `deps`:
  - нет JWT → 401;
  - `target_langs` пустой, длиннее 3 или с языком вне списка → 400;
  - не участник → 403 `not_member`;
  - комната закрыта → 403 `room_closed`;
  - `activeSessions()+len > 5` → 409 `busy`;
  - `usedSecondsToday >= 3600` → 429 `daily_limit`;
  - успех → 200, по одной сессии на язык, `insertSessions` вызван до `createGeminiToken`, `createGeminiToken` получил ровно язык из запроса;
  - Gemini вернул ошибку → 502, и строки сессий помечены `ended_at`;
  - в `console.log` нет `room_id` и текстов (перехватить `console`).
- [ ] **Шаг 2:** `node --experimental-strip-types --test tests/live-token.test.ts` → FAIL.
- [ ] **Шаг 3:** Написать `handle`. Активные сессии: `ended_at is null and started_at > now()-10min`.
- [ ] **Шаг 4:** Тесты → PASS.
- [ ] **Шаг 5 (Фархад):** Edge Functions → создать `live-token`, вставить файл целиком, выключить «Verify JWT with legacy secret». В Secrets добавить `GEMINI_API_KEY`: новый ключ проекта translator, а не тестовый с телефона.
- [ ] **Шаг 6:** Проверить вживую: из консоли браузера на сайте после входа вызвать функцию с `target_langs:['ru']` → 200 и токен. Если Google отверг форму `liveConnectConstraints`, исправить по тексту ошибки и записать правильную форму в спецификацию, раздел 4.
- [ ] **Шаг 7:** Commit.

### Задача 4: Функция `live-end` и удаление аккаунта

**Файлы:** `supabase/functions/live-end/index.ts`, `supabase/functions/delete-account/index.ts`, `tests/live-end.test.ts`.

**Интерфейсы:**
- `live-end`: `POST { session_ids: string[] }` → `200 { closed: n }`. Закрывает только свои незакрытые сессии. Секунды считает сервер: `min(now-started_at, 600)`, прибавляет их в `usage_daily` за текущий день UTC.
- `delete-account`: `POST {}` → удаляет пользователя через admin API. Зависимые строки удаляются каскадом (`on delete cascade` в 001).

- [ ] **Шаг 1:** Тесты:
  - чужой `session_id` игнорируется;
  - повторный вызов не прибавляет секунды второй раз;
  - сессия старше 10 минут прибавляет 600, а не больше.
- [ ] **Шаг 2:** FAIL. **Шаг 3:** код. **Шаг 4:** PASS.
- [ ] **Шаг 5 (Фархад):** создать обе функции в панели Supabase.
- [ ] **Шаг 6:** Commit.

### Задача 5: Звук и соединение с Gemini на клиенте

**Файлы:** `src/live/pcm.js`, `src/live/mic-worklet.js`, `src/live/translator.js`, `src/live/session.js`, `tests/pcm.test.js`, `tests/translator.test.js`.

**Интерфейсы:**
- `pcm.js`:
  - `floatToInt16(f32: Float32Array) => Int16Array`;
  - `toBase64(buf: ArrayBuffer) => string`;
  - `int16Peak(i16: Int16Array) => number` (0..1).
- `LiveTranslator`:
  - конструктор `new LiveTranslator({ token, targetLang, WebSocketImpl = WebSocket })`;
  - методы `start()`, `sendChunk(int16Buffer)`, `stop()`;
  - события: `onInput(text, langCode)`, `onOutput(text, langCode)`, `onTurnEnd()`, `onError(code: 'quota'|'closed'|'network', detail)`, `onClose()`;
  - URL: `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=<token>`;
  - сообщения от сервера могут прийти как Blob → `await data.text()`.
- `SpeakSession`:
  - конструктор `new SpeakSession({ supabase, channel, roomId, me, targetLangs })`;
  - методы `start()` и `stop(reason)`;
  - события `onState('connecting'|'live'|'stopped'|'busy'|'quota'|'limit'|'room_closed'|'nobody')`;
  - рассылает `channel.send({ type:'broadcast', event:'tr', payload: { u: utteranceId, s: me.id, n: me.display_name, k:'in'|'out', l: targetLang|null, t: text } })`. Оригинал (`k:'in'`) отправляет только первый переводчик;
  - автостоп после 60 с подряд с пиком меньше 0.02;
  - `stop` при `document.visibilityState==='hidden'`;
  - после `quota` следующий `start()` разрешён не раньше чем через 30 с.

- [ ] **Шаг 1:** Тесты `pcm.test.js`: `floatToInt16([1,-1,0])` → `[32767,-32768,0]`; `toBase64` совпадает с `Buffer.from(...).toString('base64')`.
- [ ] **Шаг 2:** Тесты `translator.test.js` на поддельном WebSocket:
  - первое отправленное сообщение — `setup` ровно по форме из «Общих ограничений»;
  - `serverContent.inputTranscription` → `onInput`;
  - `outputTranscription` → `onOutput`;
  - `turnComplete` → `onTurnEnd`;
  - закрытие с кодом 1011 или причиной `quota`/`RESOURCE_EXHAUSTED` → `onError('quota')`.
  - Тест автостопа (Review Focus 2): `SpeakSession` с поддельными часами и 600 тихими кусками → `onState('stopped')` и вызван `live-end`.
  - Тест скрытия (Review Focus 1): `visibilitychange` → hidden → `live-end` вызван.
- [ ] **Шаг 3:** `node --test tests/` → FAIL. **Шаг 4:** код (worklet перенести из пробы). **Шаг 5:** PASS.
- [ ] **Шаг 6:** Commit.

### Задача 6: Комната и лента

**Файлы:** `src/room/targets.js`, `src/room/feed.js`, `src/room/RoomScreen.jsx`, `src/rooms/RoomsScreen.jsx`, `src/rooms/QrPanel.jsx`, `tests/targets.test.js`, `tests/feed.test.js`.

**Интерфейсы:**
- `targetLangs(myLang: string, others: {speech_lang}[]) => string[]`: уникальные языки остальных без моего, не больше 3.
- `feedReducer(state, event) => state`:
  - событие `{ u, s, n, k, l, t, at }` или `{ type:'turnEnd', s }`;
  - состояние `{ cards: [{ id, speakerId, name, original, translation, lang }] }`;
  - зритель с языком `myLang` берёт `k:'out'` только при `l===myLang`;
  - новая карточка — при новом `u` или паузе больше 2000 мс у того же говорящего;
  - свои слова говорящий видит как оригинал.
- Канал: `supabase.channel('room:'+id, { config: { private: true, broadcast: { self: true }, presence: { key: me.id } } })`. Presence-данные: `{ name, speech_lang }`.
- QR: ссылка `https://fara2409.github.io/Translator/?join=<token>`. Если пользователь не вошёл в аккаунт, ссылка сохраняется и после входа вызывается `join_room`.

- [ ] **Шаг 1: Тесты.**
  - `targetLangs('tr',[{speech_lang:'ru'},{speech_lang:'ru'},{speech_lang:'tr'}])` → `['ru']`;
  - `targetLangs('ru',[{speech_lang:'ru'}])` → `[]` (Review Focus 5: при пустом списке `SpeakSession` даёт `onState('nobody')` и не вызывает `live-token`);
  - лента: два говорящих с чередующимися событиями → две карточки без смешивания (Review Focus 3);
  - пауза 2100 мс → новая карточка;
  - событие `k:'out'` с `l:'az'` у зрителя `ru` игнорируется.
- [ ] **Шаг 2:** FAIL. **Шаг 3:** код и экраны. Перевод — 26px, оригинал — 15px, Wake Lock, `403 room_closed` → «Разговор закончен» (Review Focus 4). **Шаг 4:** PASS.
- [ ] **Шаг 5:** Commit.

### Задача 7: Вход и профиль

**Файлы:** `src/auth/*`, перенесённые из репозитория Daily-Planner (Claude читает его папку с разрешения Фархада); `src/profile/ProfileScreen.jsx`; `public/privacy.html`.

**Интерфейсы:**
- `useSession() => { session, loading }`;
- `useProfile() => { profile, save({display_name, speech_lang, ui_lang}) }`.
- Без профиля приложение показывает только `ProfileScreen`.

- [ ] **Шаг 1:** Перенести экран входа с режимами «вход / регистрация / код из письма / забыли пароль / новый пароль» и Turnstile, заменить ключи и адреса на проект translator.
- [ ] **Шаг 2 (Фархад, по одному):**
  1. Google OAuth client для нового адреса.
  2. Supabase → Providers → Google; URL Configuration: `https://fara2409.github.io/Translator/`.
  3. Brevo SMTP и шаблоны писем — как в Daily Planner.
  4. Turnstile: новый сайт или добавить hostname к существующему; secret — в Attack Protection.
- [ ] **Шаг 3:** `privacy.html` на 3 языках:
  - голос уходит в Google для перевода;
  - разговоры не хранятся;
  - хранятся имя, язык и учёт минут;
  - удаление аккаунта — кнопка в профиле.
- [ ] **Шаг 4:** Проверка: регистрация по почте и вход через Google на iPhone и на Android; новый пользователь попадает на экран профиля.
- [ ] **Шаг 5:** Commit.

### Задача 8: Выкладка и проверка за столом

- [ ] **Шаг 1:** Выкладка по порядку: SQL (задача 2) → функции (задачи 3–4) → Commit и Push клиента.
- [ ] **Шаг 2:** Два телефона, установленные на экран «Домой»: iPhone с языком `ru`, Samsung с языком `tr`.
  1. Создать комнату и войти по QR.
  2. Турецкая речь → русский текст на iPhone по ходу фразы.
  3. Русская речь → турецкий на Samsung.
- [ ] **Шаг 3:** Проверить пять пунктов Review Focus руками.
- [ ] **Шаг 4:** AI Studio → Rate limits: записать фактический TPM на минуту речи в спецификацию, раздел 6, и при необходимости поправить `MAX_ACTIVE_SESSIONS`.
- [ ] **Шаг 5:** Удалить тестовый ключ с пробы. Папку `public/spike/` удалить или оставить — решает Фархад.
