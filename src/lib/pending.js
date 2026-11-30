// Открыли ссылку из QR-кода (?join=токен) — запоминаем токен до входа в аккаунт,
// а после входа сразу заходим в разговор.
const KEY = 'translator:join';

export function capturePendingJoin() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('join');
  if (!token) return;
  try { localStorage.setItem(KEY, token); } catch { /* хранилище недоступно */ }
  params.delete('join');
  const rest = params.toString();
  window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
}

export function takePendingJoin() {
  try {
    const t = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    return t;
  } catch {
    return null;
  }
}
