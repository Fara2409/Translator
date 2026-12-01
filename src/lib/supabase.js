// Подключение к Supabase. Проект ОБЩИЙ с Daily Planner (лимит бесплатного тарифа —
// 2 проекта), поэтому и вход общий: те же аккаунты, что в планировщике.
//
// Оба значения ПУБЛИЧНЫЕ — их можно держать в коде и на GitHub:
// адрес проекта и publishable key. Что кому можно, решают правила RLS в базе.
// СЕКРЕТНЫЙ ключ (sb_secret_...) сюда никогда не кладём.
import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://jwjnxxbcjpxcdcceloel.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_J4NaMfZJyQpyrabQjG35yw_qhUPkBrt';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
    // Отдельное место хранения входа: у переводчика и планировщика один адрес
    // сайта (fara2409.github.io), но выход из одного не должен выкидывать из другого.
    storageKey: 'translator-auth',
  },
});

// Вход через Google. После выбора аккаунта Google вернёт человека на этот же адрес.
export function signInWithGoogle() {
  return supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + import.meta.env.BASE_URL,
      queryParams: { prompt: 'select_account' },
    },
  });
}

export const signOut = () => supabase.auth.signOut();

// ---------- Вход по email и паролю (как в Daily Planner) ----------
// Подтверждение почты и сброс пароля — 6-значным КОДОМ из письма.
// captcha — одноразовый токен Cloudflare Turnstile.
const opts = (captcha) => (captcha ? { captchaToken: captcha } : {});

export const signInWithPassword = (email, password, captcha) =>
  supabase.auth.signInWithPassword({ email, password, options: opts(captcha) });

export const signUp = (email, password, captcha) =>
  supabase.auth.signUp({ email, password, options: opts(captcha) });

export const resendSignupCode = (email, captcha) =>
  supabase.auth.resend({ type: 'signup', email, options: opts(captcha) });

export async function verifySignupCode(email, token) {
  let res = await supabase.auth.verifyOtp({ email, token, type: 'email' });
  if (res.error) res = await supabase.auth.verifyOtp({ email, token, type: 'signup' });
  return res;
}

export const sendResetCode = (email, captcha) => supabase.auth.resetPasswordForEmail(email, opts(captcha));

export async function resetPassword(email, token, password) {
  const { error } = await supabase.auth.verifyOtp({ email, token, type: 'recovery' });
  if (error) return { error };
  return supabase.auth.updateUser({ password });
}

// ---------- Серверные функции переводчика ----------
// Возвращает ответ функции или { error: 'код' }.
// keepalive — чтобы запрос ушёл, даже если приложение сворачивают.
export async function callFunction(name, body, { keepalive = false } = {}) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { error: 'unauthorized' };
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      keepalive,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return res.ok ? json : { error: json.error || 'error' };
  } catch {
    return { error: 'network' };
  }
}

// Ошибка SQL-функции (raise exception 'room_closed') → код для перевода.
const RPC_ERRORS = ['room_not_found', 'room_closed', 'room_full', 'too_many_rooms', 'too_many_attempts', 'no_profile', 'not_owner'];
export function rpcErrorKey(error) {
  const code = RPC_ERRORS.find((c) => error?.message?.includes(c));
  return code ? `err_${code}` : 'err_generic';
}
