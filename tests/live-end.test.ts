import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../supabase/functions/live-end/index.ts';

const USER = { id: 'aaaaaaaa-0000-0000-0000-000000000001' };
const S1 = '00000000-0000-0000-0000-0000000000a1';
const S2 = '00000000-0000-0000-0000-0000000000a2';

function fakeDeps(over: Record<string, unknown> = {}) {
  const calls: unknown[] = [];
  return {
    calls,
    getUser: async (jwt: string) => (jwt === 'good' ? USER : null),
    endSessions: async (userId: string, ids: string[]) => { calls.push([userId, ids]); return ids.length; },
    ...over,
  };
}

const req = (body: unknown, jwt: string | null = 'good') =>
  new Request('https://x/functions/v1/live-end', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(jwt ? { authorization: 'Bearer ' + jwt } : {}) },
    body: JSON.stringify(body),
  });

test('без входа → 401', async () => {
  const res = await handle(req({ session_ids: [S1] }, null), fakeDeps());
  assert.equal(res.status, 401);
});

test('неправильный запрос → 400', async () => {
  for (const body of [{}, { session_ids: [] }, { session_ids: ['x'] }, { session_ids: [S1, S1, S1, S1] }]) {
    const res = await handle(req(body), fakeDeps());
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

test('закрывает сессии от имени вошедшего пользователя', async () => {
  const deps = fakeDeps();
  const res = await handle(req({ session_ids: [S1, S2] }), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { closed: 2 });
  assert.deepEqual(deps.calls, [[USER.id, [S1, S2]]]);
});

test('ошибка базы → 500 без подробностей в логах', async () => {
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
  try {
    const res = await handle(req({ session_ids: [S1] }), fakeDeps({ endSessions: async () => { throw new Error('db ' + USER.id); } }));
    assert.equal(res.status, 500);
  } finally {
    console.error = orig;
  }
  assert.ok(!logged.join('\n').includes(USER.id));
});
