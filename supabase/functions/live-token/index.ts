// ============================================================
// Translator · Edge Function «live-token»
// Выдаёт телефону говорящего одноразовые ключи (токены) к живому переводчику
// Google — по одному на каждый язык слушателей. Сам ключ Gemini остаётся здесь.
//
// Запрос:  POST { room_id?, target_langs: ['ru', ...] }  + вход пользователя
//          без room_id — «быстрый перевод» на одном телефоне (комната не проверяется)
// Ответ:   200 { sessions: [{ session_id, target_lang, token, expires_at }] }
// Ошибки:  401 unauthorized · 400 bad_request · 403 not_member | room_closed
//          429 daily_limit · 409 busy · 502 gemini_error · 500 server_error
//
// Секреты (Edge Functions → Secrets): TRANSLATE_GEMINI_KEY
// В логах — никаких личных данных и текстов.
// ============================================================

// Deno есть только на сервере Supabase; в тестах на компьютере его нет.
const Deno = (globalThis as any).Deno;

export const MODEL = 'models/gemini-3.5-live-translate-preview';
export const MAX_ACTIVE_SESSIONS = 5;      // на весь проект одновременно (лимит Google 20K TPM)
export const DAILY_LIMIT_SECONDS = 3600;   // 60 минут речи в день на человека
const LANGS = ['ru', 'tr', 'az', 'en'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Запросы принимаем только с нашего сайта (и с компьютера при разработке).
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
  isMember(roomId: string, userId: string): Promise<boolean>;
  roomOpen(roomId: string): Promise<boolean>;
  activeSessions(): Promise<number>;
  usedSecondsToday(userId: string): Promise<number>;
  insertSessions(rows: { user_id: string; room_id: string | null; target_lang: string }[]): Promise<{ id: string; target_lang: string }[]>;
  endSessions(ids: string[]): Promise<void>;
  createGeminiToken(lang: string): Promise<{ token: string; expires_at: string }>;
};

// Тело запроса к Google на одноразовый токен: одно соединение, 30 минут,
// начать его нужно в течение минуты. Модель и язык зашиты в токен.
export function tokenRequestBody(lang: string, now: Date) {
  return {
    uses: 1,
    expireTime: new Date(now.getTime() + 30 * 60_000).toISOString(),
    newSessionExpireTime: new Date(now.getTime() + 60_000).toISOString(),
    // В REST-запросе поле называется bidiGenerateContentSetup (не liveConnectConstraints —
    // так оно называется только в библиотеках Google). Внутри — тот же setup, что телефон
    // отправляет по WebSocket. Всё, что здесь указано, Google закрепляет за токеном.
    bidiGenerateContentSetup: {
      model: MODEL,
      generationConfig: {
        responseModalities: ['AUDIO'],
        translationConfig: { targetLanguageCode: lang, echoTargetLanguage: false },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
}

function parseBody(b: any): { roomId: string | null; langs: string[] } | null {
  if (!b) return null;
  const solo = b.room_id === undefined || b.room_id === null;
  if (!solo && (typeof b.room_id !== 'string' || !UUID.test(b.room_id))) return null;
  const langs = b.target_langs;
  if (!Array.isArray(langs) || langs.length < 1 || langs.length > 3) return null;
  if (!langs.every((l) => LANGS.includes(l)) || new Set(langs).size !== langs.length) return null;
  return { roomId: solo ? null : b.room_id, langs };
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
  const fail = (status: number, error: string) => reply(status, { error });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');

  try {
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const user = jwt ? await deps.getUser(jwt) : null;
    if (!user) return fail(401, 'unauthorized');

    let body: unknown = null;
    try { body = await req.json(); } catch { /* пустое или не JSON */ }
    const p = parseBody(body);
    if (!p) return fail(400, 'bad_request');

    if (p.roomId) {
      if (!(await deps.isMember(p.roomId, user.id))) return fail(403, 'not_member');
      if (!(await deps.roomOpen(p.roomId))) return fail(403, 'room_closed');
    }
    if ((await deps.usedSecondsToday(user.id)) >= DAILY_LIMIT_SECONDS) return fail(429, 'daily_limit');
    if ((await deps.activeSessions()) + p.langs.length > MAX_ACTIVE_SESSIONS) return fail(409, 'busy');

    // Сначала отмечаем сессии (чтобы их сразу видел счётчик занятости), потом берём токены.
    const sessions = await deps.insertSessions(
      p.langs.map((l) => ({ user_id: user.id, room_id: p.roomId, target_lang: l })),
    );

    const out = [];
    try {
      for (const s of sessions) {
        const t = await deps.createGeminiToken(s.target_lang);
        out.push({ session_id: s.id, target_lang: s.target_lang, token: t.token, expires_at: t.expires_at });
      }
    } catch {
      await deps.endSessions(sessions.map((s) => s.id));
      console.error('live-token: gemini token request failed');
      return fail(502, 'gemini_error');
    }
    return reply(200, { sessions: out });
  } catch {
    console.error('live-token: unexpected error');
    return fail(500, 'server_error');
  }
}

// ---------- Настоящие зависимости (только на сервере Supabase) ----------
// Секретный ключ Supabase: новый формат (SUPABASE_SECRET_KEYS) или старый — как в Daily Planner.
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
  const geminiKey = Deno.env.get('TRANSLATE_GEMINI_KEY');

  const deps: Deps = {
    async getUser(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      return error || !data?.user ? null : { id: data.user.id };
    },
    async isMember(roomId, userId) {
      const { data, error } = await admin.from('tr_room_members').select('user_id')
        .eq('room_id', roomId).eq('user_id', userId).maybeSingle();
      if (error) throw error;
      return !!data;
    },
    async roomOpen(roomId) {
      const { data, error } = await admin.from('tr_rooms').select('closed_at, expires_at')
        .eq('id', roomId).maybeSingle();
      if (error) throw error;
      return !!data && !data.closed_at && new Date(data.expires_at) > new Date();
    },
    async activeSessions() {
      const since = new Date(Date.now() - 10 * 60_000).toISOString();
      const { count, error } = await admin.from('tr_live_sessions').select('id', { count: 'exact', head: true })
        .is('ended_at', null).gt('started_at', since);
      if (error) throw error;
      return count ?? 0;
    },
    async usedSecondsToday(userId) {
      const day = new Date().toISOString().slice(0, 10);
      const { data, error } = await admin.from('tr_usage_daily').select('seconds')
        .eq('user_id', userId).eq('day', day).maybeSingle();
      if (error) throw error;
      return data?.seconds ?? 0;
    },
    async insertSessions(rows) {
      const { data, error } = await admin.from('tr_live_sessions').insert(rows).select('id, target_lang');
      if (error) throw error;
      // Возвращаем в том же порядке, что и запрошенные языки.
      return rows.map((r) => data.find((d: any) => d.target_lang === r.target_lang));
    },
    async endSessions(ids) {
      await admin.from('tr_live_sessions').update({ ended_at: new Date().toISOString() }).in('id', ids);
    },
    async createGeminiToken(lang) {
      const body = tokenRequestBody(lang, new Date());
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
        method: 'POST',
        headers: { 'x-goog-api-key': geminiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        // Текст ошибки Google описывает только наш запрос (какое поле не так) —
        // личных данных в нём нет, а без него не понять, что исправить.
        const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400);
        console.error('live-token: gemini status ' + res.status + ' ' + detail);
        throw new Error('gemini');
      }
      const j = await res.json();
      return { token: j.name, expires_at: body.expireTime };
    },
  };

  Deno.serve((req: Request) => handle(req, deps));
}
