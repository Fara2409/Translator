import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetLangs } from '../src/room/targets.js';
import { feedReducer, emptyFeed, PAUSE_MS, splitFeed, pinnedSize } from '../src/room/feed.js';

test('targetLangs: уникальные языки остальных, без моего', () => {
  assert.deepEqual(targetLangs('tr', [{ speech_lang: 'ru' }, { speech_lang: 'ru' }, { speech_lang: 'tr' }]), ['ru']);
  assert.deepEqual(targetLangs('ru', [{ speech_lang: 'tr' }, { speech_lang: 'az' }]), ['tr', 'az']);
});

test('Review Focus 5: все на моём языке → переводить некому', () => {
  assert.deepEqual(targetLangs('ru', [{ speech_lang: 'ru' }]), []);
  assert.deepEqual(targetLangs('ru', []), []);
});

test('targetLangs: не больше трёх языков и только известные', () => {
  assert.deepEqual(
    targetLangs('ru', [{ speech_lang: 'tr' }, { speech_lang: 'az' }, { speech_lang: 'en' }, { speech_lang: 'de' }, {}]),
    ['tr', 'az', 'en'],
  );
});

const ev = (o) => ({ u: 'u1', s: 'A', n: 'Ахмет', k: 'out', l: 'ru', t: '', at: 0, ...o });

test('слушатель видит перевод на свой язык и оригинал мелко', () => {
  let st = emptyFeed;
  st = feedReducer(st, ev({ k: 'in', l: null, t: 'Yemek ', at: 0 }), { myId: 'B', myLang: 'ru' });
  st = feedReducer(st, ev({ t: 'Как вам ', at: 100 }), { myId: 'B', myLang: 'ru' });
  st = feedReducer(st, ev({ t: 'ужин?', at: 200 }), { myId: 'B', myLang: 'ru' });
  assert.equal(st.cards.length, 1);
  assert.deepEqual(
    { name: st.cards[0].name, original: st.cards[0].original, translation: st.cards[0].translation },
    { name: 'Ахмет', original: 'Yemek ', translation: 'Как вам ужин?' },
  );
});

test('перевод на чужой язык игнорируется', () => {
  const st = feedReducer(emptyFeed, ev({ l: 'az', t: 'Salam' }), { myId: 'B', myLang: 'ru' });
  assert.equal(st.cards.length, 0);
});

test('говорящий видит свои слова как оригинал', () => {
  let st = feedReducer(emptyFeed, ev({ k: 'in', l: null, t: 'Merhaba' }), { myId: 'A', myLang: 'tr' });
  st = feedReducer(st, ev({ t: 'Привет' }), { myId: 'A', myLang: 'tr' });
  assert.equal(st.cards.length, 1);
  assert.equal(st.cards[0].original, 'Merhaba');
  assert.equal(st.cards[0].mine, true);
});

test('Review Focus 3: двое говорят одновременно — карточки не смешиваются', () => {
  const ctx = { myId: 'C', myLang: 'ru' };
  let st = emptyFeed;
  st = feedReducer(st, ev({ u: 'a1', s: 'A', n: 'Ахмет', t: 'Раз ', at: 0 }), ctx);
  st = feedReducer(st, ev({ u: 'b1', s: 'B', n: 'Айсель', t: 'Один ', at: 50 }), ctx);
  st = feedReducer(st, ev({ u: 'a1', s: 'A', n: 'Ахмет', t: 'два', at: 100 }), ctx);
  st = feedReducer(st, ev({ u: 'b1', s: 'B', n: 'Айсель', t: 'два', at: 150 }), ctx);
  assert.deepEqual(st.cards.map((c) => [c.name, c.translation]), [['Ахмет', 'Раз два'], ['Айсель', 'Один два']]);
});

test(`пауза больше ${PAUSE_MS} мс у того же говорящего — новая карточка`, () => {
  const ctx = { myId: 'B', myLang: 'ru' };
  let st = feedReducer(emptyFeed, ev({ t: 'Первая.', at: 0 }), ctx);
  st = feedReducer(st, ev({ t: 'Вторая.', at: PAUSE_MS + 100 }), ctx);
  assert.deepEqual(st.cards.map((c) => c.translation), ['Первая.', 'Вторая.']);
  st = feedReducer(st, ev({ t: ' И ещё.', at: PAUSE_MS + 1000 }), ctx);
  assert.deepEqual(st.cards.map((c) => c.translation), ['Первая.', 'Вторая. И ещё.']);
});

test('новое нажатие «Говорю» (новый u) — новая карточка', () => {
  const ctx = { myId: 'B', myLang: 'ru' };
  let st = feedReducer(emptyFeed, ev({ u: 'x1', t: 'Да.', at: 0 }), ctx);
  st = feedReducer(st, ev({ u: 'x2', t: 'Нет.', at: 500 }), ctx);
  assert.equal(st.cards.length, 2);
});

test('лента хранит не больше 200 карточек', () => {
  const ctx = { myId: 'B', myLang: 'ru' };
  let st = emptyFeed;
  for (let i = 0; i < 205; i++) st = feedReducer(st, ev({ u: 'u' + i, t: String(i), at: i }), ctx);
  assert.equal(st.cards.length, 200);
  assert.equal(st.cards[0].translation, '5');
});

test('splitFeed: последняя начатая фраза закреплена, история — новые сверху', () => {
  const cards = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const { pinned, history } = splitFeed(cards);
  assert.equal(pinned.id, 'c');
  assert.deepEqual(history.map((c) => c.id), ['b', 'a']);
  assert.deepEqual(splitFeed([]), { pinned: null, history: [] });
});

test('Review: двое говорят — закреплён тот, кто начал последним, второй уходит в историю', () => {
  const ctx = { myId: 'C', myLang: 'ru' };
  let st = feedReducer(emptyFeed, ev({ u: 'a1', s: 'A', n: 'Ахмет', t: 'Раз ', at: 0 }), ctx);
  st = feedReducer(st, ev({ u: 'b1', s: 'B', n: 'Айсель', t: 'Один ', at: 50 }), ctx);
  st = feedReducer(st, ev({ u: 'a1', s: 'A', n: 'Ахмет', t: 'два', at: 100 }), ctx);
  const { pinned, history } = splitFeed(st.cards);
  assert.equal(pinned.name, 'Айсель');
  assert.equal(history[0].translation, 'Раз два', 'Ахмет дописывается в истории');
});

test('быстрый перевод: acceptAnyLang — перевод на любой язык пары показывается', () => {
  const ctx = { myId: 'me', myLang: 'ru', acceptAnyLang: true };
  let st = feedReducer(emptyFeed, ev({ s: 'me', k: 'in', l: null, t: 'Сколько стоит?' }), ctx);
  st = feedReducer(st, ev({ s: 'me', l: 'az', t: 'Neçəyədir?' }), ctx);
  assert.equal(st.cards.length, 1);
  assert.equal(st.cards[0].translation, 'Neçəyədir?');
  assert.equal(st.cards[0].lang, 'az');
});

test('размер шрифта закреплённой фразы уменьшается с длиной', () => {
  assert.equal(pinnedSize('Сколько стоит?'), 30);
  assert.equal(pinnedSize('x'.repeat(90)), 26);
  assert.equal(pinnedSize('x'.repeat(160)), 22);
  assert.equal(pinnedSize('x'.repeat(300)), 19);
});

test('пауза-запасной вариант для деления фраз — 3,5 секунды', () => {
  assert.equal(PAUSE_MS, 3500);
});
