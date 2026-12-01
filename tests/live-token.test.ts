import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, MAX_ACTIVE_SESSIONS, DAILY_LIMIT_SECONDS, tokenRequestBody } from '../supabase/functions/live-token/index.ts';

const ROOM = '11111111-2222-3333-4444-555555555555';
const USER = { id: 'aaaaaaaa-0000-0000-0000-000000000001' };

// Поддельные зависимости: по умолчанию всё «хорошо», в тестах меняем нужное.
function fakeDeps(over: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const deps = {
    calls,
    getUser: async (jwt: string) => (jwt === 'good' ? USER : null),
    isMember: async () => true,
    roomOpen: async () => true,
    activeSessions: async () => 0,
    usedSecondsToday: async () => 0,
    insertSessions: async (rows: { target_lang: string }[]) => {
      calls.push('insert');
      return rows.map((r, i) => ({ id: `s${i}`, target_lang: r.target_lang }));
    },
    endSessions: async (ids: string[]) => { calls.push('end:' + ids.join(',')); },
    createGeminiToken: async (lang: string) => {
      calls.push('token:' + lang);
      return { token: 'auth_tokens/' + lang, expires_at: '2026-11-30T13:00:00Z' };
    },
    ...over,
  };
  return deps;
}

const req = (body: unknown, jwt: string | null = 'good', method = 'POST') =>
  new Request('https://x/functions/v1/live-token', {
    method,
    headers: { 'content-type': 'application/json', ...(jwt ? { authorization: 'Bearer ' + jwt } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });

const json = async (res: Response) => ({ status: res.status, body: await res.json() });

test('лимиты совпадают со спецификацией', () => {
  assert.equal(MAX_ACTIVE_SESSIONS, 5);
  assert.equal(DAILY_LIMIT_SECONDS, 3600);
});

test('OPTIONS отвечает для CORS', async () => {
  const res = await handle(new Request('https://x', { method: 'OPTIONS' }), fakeDeps());
  assert.equal(res.status, 204);
  assert.ok(res.headers.get('access-control-allow-origin'));
});

test('без входа → 401', async () => {
  assert.equal((await json(await handle(req({ room_id: ROOM, target_langs: ['ru'] }, null), fakeDeps()))).status, 401);
  assert.equal((await json(await handle(req({ room_id: ROOM, target_langs: ['ru'] }, 'bad'), fakeDeps()))).status, 401);
});

test('неправильный запрос → 400', async () => {
  for (const body of [
    { room_id: ROOM, target_langs: [] },
    { room_id: ROOM, target_langs: ['ru', 'tr', 'az', 'en'] },
    { room_id: ROOM, target_langs: ['de'] },
    { room_id: ROOM, target_langs: ['ru', 'ru'] },
    { room_id: 'not-a-uuid', target_langs: ['ru'] },
    { room_id: 123, target_langs: ['ru'] },
  ]) {
    const r = await json(await handle(req(body), fakeDeps()));
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.error, 'bad_request');
  }
});

test('не участник комнаты → 403 not_member', async () => {
  const r = await json(await handle(req({ room_id: ROOM, target_langs: ['ru'] }), fakeDeps({ isMember: async () => false })));
  assert.deepEqual([r.status, r.body.error], [403, 'not_member']);
});

test('комната закрыта → 403 room_closed', async () => {
  const r = await json(await handle(req({ room_id: ROOM, target_langs: ['ru'] }), fakeDeps({ roomOpen: async () => false })));
  assert.deepEqual([r.status, r.body.error], [403, 'room_closed']);
});

test('дневной лимит исчерпан → 429 daily_limit', async () => {
  const r = await json(await handle(req({ room_id: ROOM, target_langs: ['ru'] }), fakeDeps({ usedSecondsToday: async () => 3600 })));
  assert.deepEqual([r.status, r.body.error], [429, 'daily_limit']);
});

test('занято больше 5 соединений → 409 busy', async () => {
  const deps = fakeDeps({ activeSessions: async () => 4 });
  const r = await json(await handle(req({ room_id: ROOM, target_langs: ['ru', 'az'] }), deps));
  assert.deepEqual([r.status, r.body.error], [409, 'busy']);
  assert.deepEqual(deps.calls, [], 'ничего не создано');
  const ok = await json(await handle(req({ room_id: ROOM, target_langs: ['ru'] }), fakeDeps({ activeSessions: async () => 4 })));
  assert.equal(ok.status, 200, 'ровно 5 — можно');
});

test('успех: по одной сессии и одному токену на язык, сессии записаны до токенов', async () => {
  const deps = fakeDeps();
  const r = await json(await handle(req({ room_id: ROOM, target_langs: ['ru', 'az'] }), deps));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sessions, [
    { session_id: 's0', target_lang: 'ru', token: 'auth_tokens/ru', expires_at: '2026-11-30T13:00:00Z' },
    { session_id: 's1', target_lang: 'az', token: 'auth_tokens/az', expires_at: '2026-11-30T13:00:00Z' },
  ]);
  assert.deepEqual(deps.calls, ['insert', 'token:ru', 'token:az']);
});

test('Google отказал → 502, сессии сразу закрыты', async () => {
  const deps = fakeDeps({ createGeminiToken: async () => { throw new Error('quota'); } });
  const r = await json(await handle(req({ room_id: ROOM, target_langs: ['ru', 'az'] }), deps));
  assert.deepEqual([r.status, r.body.error], [502, 'gemini_error']);
  assert.ok(deps.calls.includes('end:s0,s1'));
});

test('в логах нет id комнаты, пользователя и подробностей', async () => {
  const logged: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
  try {
    await handle(req({ room_id: ROOM, target_langs: ['ru'] }), fakeDeps({ createGeminiToken: async () => { throw new Error('secret detail ' + ROOM); } }));
    await handle(req({ room_id: ROOM, target_langs: ['ru'] }), fakeDeps({ isMember: async () => { throw new Error('db ' + USER.id); } }));
  } finally {
    Object.assign(console, orig);
  }
  const all = logged.join('\n');
  assert.ok(!all.includes(ROOM) && !all.includes(USER.id) && !all.includes('secret detail'), all);
});

test('тело запроса токена: модель, перевод на нужный язык, одно использование', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  const b = tokenRequestBody('ru', now);
  assert.equal(b.uses, 1);
  assert.equal(b.expireTime, '2026-11-30T12:30:00.000Z');
  assert.equal(b.newSessionExpireTime, '2026-11-30T12:01:00.000Z');
  // В «сыром» REST-запросе поле называется bidiGenerateContentSetup (liveConnectConstraints —
  // только имя в библиотеках Google; Google ответил 400 «Unknown name»). Внутри — тот же setup,
  // что телефон шлёт по WebSocket (форма проверена на пробе).
  assert.equal('liveConnectConstraints' in b, false);
  assert.deepEqual(b.bidiGenerateContentSetup, {
    model: 'models/gemini-3.5-live-translate-preview',
    generationConfig: {
      responseModalities: ['AUDIO'],
      translationConfig: { targetLanguageCode: 'ru', echoTargetLanguage: false },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  });
});

test('быстрый перевод: без room_id → 200, комната не проверяется, сессии без комнаты', async () => {
  const rows: unknown[] = [];
  const deps = fakeDeps({
    isMember: async () => { throw new Error('не должен вызываться'); },
    roomOpen: async () => { throw new Error('не должен вызываться'); },
    insertSessions: async (r: { target_lang: string }[]) => { rows.push(...r); return r.map((x, i) => ({ id: 's' + i, target_lang: x.target_lang })); },
  });
  const r = await json(await handle(req({ target_langs: ['ru', 'az'] }), deps));
  assert.equal(r.status, 200);
  assert.equal(r.body.sessions.length, 2);
  assert.deepEqual(rows.map((x: any) => x.room_id), [null, null]);
});

test('быстрый перевод: лимиты те же', async () => {
  const r1 = await json(await handle(req({ target_langs: ['ru'] }), fakeDeps({ usedSecondsToday: async () => 3600 })));
  assert.equal(r1.status, 429);
  const r2 = await json(await handle(req({ room_id: null, target_langs: ['ru', 'az'] }), fakeDeps({ activeSessions: async () => 4 })));
  assert.equal(r2.status, 409);
});
