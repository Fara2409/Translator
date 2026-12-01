// Что ввели или отсканировали при входе в разговор:
//   6 цифр (можно с пробелами)        → { code }
//   ссылка нашего приложения ?join=…  → { token }
//   всё остальное                      → null
const OUR_ORIGIN = 'https://fara2409.github.io';

export function parseJoinInput(text) {
  const s = String(text || '').trim();
  const digits = s.replace(/\s/g, '');
  if (/^[0-9]{6}$/.test(digits)) return { code: digits };
  try {
    const u = new URL(s);
    const token = u.searchParams.get('join');
    if (u.origin === OUR_ORIGIN && token && /^[A-Za-z0-9_-]{8,64}$/.test(token)) return { token };
  } catch { /* не ссылка */ }
  return null;
}
