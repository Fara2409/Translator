// Переводы интерфейса: русский, азербайджанский, английский.
// Язык ИНТЕРФЕЙСА (кнопки, подписи) — отдельно от языка РЕЧИ в профиле.
// Новые слова добавляем сразу во все три словаря: тест это проверяет.

export const LANGS = { ru: 'RU', az: 'AZ', en: 'EN' };

export const dict = {
  ru: {
    appName: 'Переводчик',
    loading: 'Загрузка…',
    hello: 'Здравствуйте, {name}!',
    tagline: 'Говорите на своём языке — остальные сразу читают перевод.',
    comingSoon: 'Скоро здесь появится вход в приложение.',
  },
  az: {
    appName: 'Tərcüməçi',
    loading: 'Yüklənir…',
    hello: 'Salam, {name}!',
    tagline: 'Öz dilinizdə danışın — digərləri tərcüməni dərhal oxuyur.',
    comingSoon: 'Tezliklə burada tətbiqə giriş olacaq.',
  },
  en: {
    appName: 'Translator',
    loading: 'Loading…',
    hello: 'Hello, {name}!',
    tagline: 'Speak your own language — everyone else reads the translation instantly.',
    comingSoon: 'Sign-in will appear here soon.',
  },
};

// Язык: сохранённый выбор → первый подходящий язык телефона → английский.
export function detectLang(languages = [], saved = null) {
  if (saved && dict[saved]) return saved;
  for (const l of languages) {
    const code = String(l || '').slice(0, 2).toLowerCase();
    if (dict[code]) return code;
  }
  return 'en';
}

// t('hello', { name: 'Айсель' }) → «Здравствуйте, Айсель!»
export const translator = (lang) => (key, vars) => {
  let s = dict[lang]?.[key] ?? dict.en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
};
