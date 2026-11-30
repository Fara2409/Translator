// ============================================================
// Translator · Edge Function «live-end»
// Телефон говорящего сообщает: «я закончил, соединения закрыты».
// Отмечаем конец и засчитываем время в дневной лимит (SQL-функция
// tr_end_sessions делает это одной командой — повтор ничего не удвоит).
//
// Запрос:  POST { session_ids: [...] }  + вход пользователя
// Ответ:   200 { closed: n }
// Ошибки:  401 unauthorized · 400 bad_request · 500 server_error
// ============================================================

// Deno есть только на сервере Supabase; в тестах на компьютере его нет.
const Deno = (globalThis as any).Deno;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ALLOWED_ORIGINS = ['https://fara2409.github.io', 'http://localhost:5173'];

function cors(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

export type Deps = {
  getUser(jwt: string): Promise<{ id: string } | null>;
  endSessions(userId: string, ids: string[]): Promise<number>;
};

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

  try {
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const user = jwt ? await deps.getUser(jwt) : null;
    if (!user) return reply(401, { error: 'unauthorized' });

    let body: any = null;
    try { body = await req.json(); } catch { /* пусто */ }
    const ids = body?.session_ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 3 || !ids.every((x) => typeof x === 'string' && UUID.test(x))) {
      return reply(400, { error: 'bad_request' });
    }

    const closed = await deps.endSessions(user.id, ids);
    return reply(200, { closed });
  } catch {
    console.error('live-end: unexpected error');
    return reply(500, { error: 'server_error' });
  }
}

// ---------- Настоящие зависимости (только на сервере Supabase) ----------
function serviceKey() {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    const first = Object.values(keys)[0];
    if (typeof first === 'string' && first) return first;
  } catch {
    /* нет нового формата */
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

if (Deno) {
  const { createClient } = await import('npm:@supabase/supabase-js@2');
  const admin = createClient(Deno.env.get('SUPABASE_URL'), serviceKey(), {
    auth: { persistSession: false },
  });

  const deps: Deps = {
    async getUser(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      return error || !data?.user ? null : { id: data.user.id };
    },
    async endSessions(userId, ids) {
      const { data, error } = await admin.rpc('tr_end_sessions', { p_user: userId, p_ids: ids });
      if (error) throw error;
      return data ?? 0;
    },
  };

  Deno.serve((req: Request) => handle(req, deps));
}
