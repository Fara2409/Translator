// Лента разговора: из потока кусочков текста собирает карточки «кто — что сказал».
// Событие из канала: { u, s, n, k: 'in'|'out', l, t, at }
//   u — одно нажатие «Говорю», s/n — кто говорит, k — оригинал или перевод,
//   l — язык перевода, t — кусочек текста, at — когда пришло (мс).
// Карточка продолжается, пока тот же человек в том же нажатии говорит без паузы > PAUSE_MS.

// Главное деление фраз — по сигналу Google (новый u после конца фразы, см. session.js).
// Пауза — запасной вариант, если сигнал не пришёл.
export const PAUSE_MS = 3500;
const MAX_CARDS = 200;

export const emptyFeed = { cards: [] };

// acceptAnyLang — для быстрого перевода на одном телефоне: показываем перевод на любой язык пары.
export function feedReducer(state, e, { myId, myLang, acceptAnyLang = false }) {
  if (e.k === 'out' && !acceptAnyLang && e.l !== myLang) return state; // перевод не на мой язык
  if (!e.t) return state;

  const cards = state.cards.slice();
  let idx = -1;
  for (let i = cards.length - 1; i >= 0; i--) {
    const c = cards[i];
    if (c.u === e.u && c.speakerId === e.s) {
      if (e.at - c.lastAt <= PAUSE_MS) idx = i;
      break;
    }
  }

  if (idx === -1) {
    cards.push({
      id: `${e.u}:${e.at}:${cards.length}`,
      u: e.u,
      speakerId: e.s,
      name: e.n,
      mine: e.s === myId,
      original: '',
      translation: '',
      lastAt: e.at,
    });
    idx = cards.length - 1;
  }

  const c = { ...cards[idx], lastAt: e.at };
  if (e.k === 'in') c.original += e.t;
  else { c.translation += e.t; c.lang = e.l; }
  cards[idx] = c;

  return { cards: cards.length > MAX_CARDS ? cards.slice(cards.length - MAX_CARDS) : cards };
}

// Для экрана: последняя начатая фраза — закреплена крупно; остальные — история, новые сверху.
export function splitFeed(cards) {
  if (!cards.length) return { pinned: null, history: [] };
  return { pinned: cards[cards.length - 1], history: cards.slice(0, -1).reverse() };
}

// Размер шрифта закреплённой фразы: длинная фраза — мельче, чтобы помещалась без прокрутки.
export function pinnedSize(text) {
  const n = (text || '').length;
  if (n <= 60) return 30;
  if (n <= 120) return 26;
  if (n <= 200) return 22;
  return 19;
}
