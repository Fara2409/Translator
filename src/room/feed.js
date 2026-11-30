// Лента разговора: из потока кусочков текста собирает карточки «кто — что сказал».
// Событие из канала: { u, s, n, k: 'in'|'out', l, t, at }
//   u — одно нажатие «Говорю», s/n — кто говорит, k — оригинал или перевод,
//   l — язык перевода, t — кусочек текста, at — когда пришло (мс).
// Карточка продолжается, пока тот же человек в том же нажатии говорит без паузы > PAUSE_MS.

export const PAUSE_MS = 2000;
const MAX_CARDS = 200;

export const emptyFeed = { cards: [] };

export function feedReducer(state, e, { myId, myLang }) {
  if (e.k === 'out' && e.l !== myLang) return state; // перевод не на мой язык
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
  else c.translation += e.t;
  cards[idx] = c;

  return { cards: cards.length > MAX_CARDS ? cards.slice(cards.length - MAX_CARDS) : cards };
}
