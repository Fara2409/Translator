// Маленькие настройки телефона (язык интерфейса и т. п.) в localStorage.
// В режиме «частного доступа» или при запрете хранилища — просто не запоминаем.

const PREFIX = 'translator:';

export function getSetting(key, fallback = null) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

export function setSetting(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* хранилище недоступно — не страшно */
  }
}
