import { test } from 'node:test';
import assert from 'node:assert/strict';
import { floatToInt16, toBase64, int16Peak } from '../src/live/pcm.js';
import { LiveTranslator, MODEL, liveUrl } from '../src/live/translator.js';
import { SpeakSession, SILENCE_PEAK, SILENCE_STOP_MS, QUOTA_PAUSE_MS } from '../src/live/session.js';

// ---------- pcm ----------
test('floatToInt16: границы и ноль', () => {
  assert.deepEqual(Array.from(floatToInt16(new Float32Array([1, -1, 0, 2, -2]))), [32767, -32768, 0, 32767, -32768]);
});

test('toBase64 совпадает с Buffer', () => {
  const buf = new Int16Array([1, -2, 300, -32768]).buffer;
  assert.equal(toBase64(buf), Buffer.from(buf).toString('base64'));
});

test('int16Peak', () => {
  assert.equal(int16Peak(new Int16Array([0, 0])), 0);
  assert.ok(Math.abs(int16Peak(new Int16Array([0, -16384])) - 0.5) < 0.001);
});

// ---------- LiveTranslator на поддельном WebSocket ----------
class FakeWS {
  static last;
  constructor(url) { this.url = url; this.sent = []; this.readyState = 0; FakeWS.last = this; }
  send(d) { this.sent.push(JSON.parse(d)); }
  close() { this.readyState = 3; this.onclose?.({ code: 1000, reason: '' }); }
  open() { this.readyState = 1; this.onopen?.(); }
  msg(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  serverClose(code, reason) { this.readyState = 3; this.onclose?.({ code, reason }); }
}
FakeWS.OPEN = 1;

function makeTranslator() {
  const ev = { input: [], output: [], turns: 0, errors: [], closed: 0 };
  const tr = new LiveTranslator({ token: 'auth_tokens/abc', targetLang: 'ru', WebSocketImpl: FakeWS });
  tr.onInput = (t, l) => ev.input.push([t, l]);
  tr.onOutput = (t, l) => ev.output.push([t, l]);
  tr.onTurnEnd = () => ev.turns++;
  tr.onError = (c, d) => ev.errors.push(c);
  tr.onClose = () => ev.closed++;
  return { tr, ev };
}

test('адрес соединения: v1beta, constrained, access_token', () => {
  assert.equal(liveUrl('auth_tokens/a b'),
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=auth_tokens%2Fa%20b');
});

test('первое сообщение — setup ровно в проверенной форме', async () => {
  const { tr } = makeTranslator();
  const p = tr.start();
  FakeWS.last.open();
  await p;
  assert.deepEqual(FakeWS.last.sent[0], {
    setup: {
      model: MODEL,
      generationConfig: {
        responseModalities: ['AUDIO'],
        translationConfig: { targetLanguageCode: 'ru', echoTargetLanguage: false },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  });
  assert.equal(MODEL, 'models/gemini-3.5-live-translate-preview');
});

test('звук уходит кусками в realtimeInput', async () => {
  const { tr } = makeTranslator();
  const p = tr.start(); FakeWS.last.open(); await p;
  tr.sendChunk(new Int16Array([1, 2]).buffer);
  assert.deepEqual(FakeWS.last.sent[1], {
    realtimeInput: { audio: { data: toBase64(new Int16Array([1, 2]).buffer), mimeType: 'audio/pcm;rate=16000' } },
  });
});

test('расшифровки и конец фразы', async () => {
  const { tr, ev } = makeTranslator();
  const p = tr.start(); FakeWS.last.open(); await p;
  FakeWS.last.msg({ serverContent: { inputTranscription: { text: 'Merhaba', languageCode: 'tr' } } });
  FakeWS.last.msg({ serverContent: { outputTranscription: { text: 'Привет', languageCode: 'ru' } } });
  FakeWS.last.msg({ serverContent: { turnComplete: true } });
  assert.deepEqual(ev.input, [['Merhaba', 'tr']]);
  assert.deepEqual(ev.output, [['Привет', 'ru']]);
  assert.equal(ev.turns, 1);
});

test('сообщение-Blob тоже разбирается', async () => {
  const { tr, ev } = makeTranslator();
  const p = tr.start(); FakeWS.last.open(); await p;
  await FakeWS.last.onmessage({ data: new Blob([JSON.stringify({ serverContent: { outputTranscription: { text: 'Да' } } })]) });
  assert.deepEqual(ev.output, [['Да', undefined]]);
});

test('превышение квоты → onError("quota")', async () => {
  const { tr, ev } = makeTranslator();
  const p = tr.start(); FakeWS.last.open(); await p;
  FakeWS.last.serverClose(1011, 'RESOURCE_EXHAUSTED');
  assert.deepEqual(ev.errors, ['quota']);
  assert.equal(ev.closed, 1);
});

test('обрыв сервером → onError("closed"); свой stop() — без ошибки', async () => {
  let { tr, ev } = makeTranslator();
  let p = tr.start(); FakeWS.last.open(); await p;
  FakeWS.last.serverClose(1008, 'bad');
  assert.deepEqual(ev.errors, ['closed']);
  ({ tr, ev } = makeTranslator());
  p = tr.start(); FakeWS.last.open(); await p;
  tr.stop();
  assert.deepEqual(ev.errors, []);
});

// ---------- SpeakSession ----------
function makeSession(over = {}) {
  const log = { states: [], sent: [], ended: [], tokenCalls: 0, micStopped: 0, translators: [] };
  let clock = 1_000_000;
  const listeners = {};
  const doc = {
    visibilityState: 'visible',
    addEventListener: (n, f) => { listeners[n] = f; },
    removeEventListener: (n) => { delete listeners[n]; },
  };
  let onChunk = null;
  const deps = {
    me: { id: 'u1', display_name: 'Ахмет' },
    targetLangs: ['ru'],
    now: () => clock,
    doc,
    requestTokens: async (langs) => {
      log.tokenCalls++;
      return { sessions: langs.map((l, i) => ({ session_id: 's' + i, target_lang: l, token: 't' + i })) };
    },
    endSessions: async (ids) => { log.ended.push(ids); },
    send: (payload) => log.sent.push(payload),
    createTranslator: ({ token, targetLang }) => {
      const t = { token, targetLang, chunks: 0, stopped: 0,
        start: async () => {}, sendChunk: () => { t.chunks++; }, stop: () => { t.stopped++; } };
      log.translators.push(t);
      return t;
    },
    mic: { start: async (cb) => { onChunk = cb; }, stop: () => { log.micStopped++; } },
    ...over,
  };
  const s = new SpeakSession(deps);
  s.onState = (st, why) => log.states.push(why ? `${st}:${why}` : st);
  return { s, log, chunk: (peak) => onChunk({ pcm: new Int16Array(1600).buffer, peak }),
    tick: (ms) => { clock += ms; }, hide: () => { doc.visibilityState = 'hidden'; listeners.visibilitychange?.(); } };
}

test('константы из спецификации', () => {
  assert.equal(SILENCE_PEAK, 0.02);
  assert.equal(SILENCE_STOP_MS, 60_000);
  assert.equal(QUOTA_PAUSE_MS, 30_000);
});

test('переводить некому → nobody, токены не запрашиваются', async () => {
  const { s, log } = makeSession({ targetLangs: [] });
  await s.start();
  assert.deepEqual(log.states, ['nobody']);
  assert.equal(log.tokenCalls, 0);
});

test('старт: по переводчику на язык, звук уходит во все, состояние live', async () => {
  const { s, log, chunk } = makeSession({ targetLangs: ['ru', 'az'] });
  await s.start();
  assert.deepEqual(log.states, ['connecting', 'live']);
  assert.deepEqual(log.translators.map((t) => [t.token, t.targetLang]), [['t0', 'ru'], ['t1', 'az']]);
  chunk(0.5);
  assert.deepEqual(log.translators.map((t) => t.chunks), [1, 1]);
});

test('рассылка: оригинал только от первого переводчика, перевод с языком', async () => {
  const { s, log } = makeSession({ targetLangs: ['ru', 'az'] });
  await s.start();
  const [a, b] = log.translators;
  a.onInput('Merhaba'); b.onInput('Merhaba');
  a.onOutput('Привет'); b.onOutput('Salam');
  assert.equal(log.sent.length, 3);
  const u = log.sent[0].u;
  assert.deepEqual(log.sent[0], { u, s: 'u1', n: 'Ахмет', k: 'in', l: null, t: 'Merhaba' });
  assert.deepEqual(log.sent[1], { u, s: 'u1', n: 'Ахмет', k: 'out', l: 'ru', t: 'Привет' });
  assert.deepEqual(log.sent[2], { u, s: 'u1', n: 'Ахмет', k: 'out', l: 'az', t: 'Salam' });
});

test('Review Focus 2: 60 секунд тишины → автостоп и live-end', async () => {
  const { s, log, chunk } = makeSession();
  await s.start();
  for (let i = 0; i < 599; i++) chunk(0.001);
  assert.equal(log.states.at(-1), 'live', 'ещё не остановился');
  chunk(0.001);
  await new Promise((r) => setImmediate(r));
  assert.equal(log.states.at(-1), 'stopped:silence');
  assert.deepEqual(log.ended, [['s0']]);
  assert.equal(log.micStopped, 1);
  assert.equal(log.translators[0].stopped, 1);
});

test('речь сбрасывает счётчик тишины', async () => {
  const { s, log, chunk } = makeSession();
  await s.start();
  for (let i = 0; i < 590; i++) chunk(0.001);
  chunk(0.3);
  for (let i = 0; i < 590; i++) chunk(0.001);
  assert.equal(log.states.at(-1), 'live');
});

test('Review Focus 1: приложение свернули → остановка и live-end', async () => {
  const { s, log, hide } = makeSession();
  await s.start();
  hide();
  await new Promise((r) => setImmediate(r));
  assert.equal(log.states.at(-1), 'stopped:hidden');
  assert.deepEqual(log.ended, [['s0']]);
});

test('повторный stop ничего не делает', async () => {
  const { s, log } = makeSession();
  await s.start();
  await s.stop();
  await s.stop();
  assert.equal(log.ended.length, 1);
});

test('квота: остановка, затем 30 секунд без новых попыток', async () => {
  const { s, log, tick } = makeSession();
  await s.start();
  log.translators[0].onError('quota');
  await new Promise((r) => setImmediate(r));
  assert.equal(log.states.at(-1), 'stopped:quota');
  await s.start();
  assert.equal(log.states.at(-1), 'quota');
  assert.equal(log.tokenCalls, 1, 'Google не дёргаем');
  tick(30_001);
  await s.start();
  assert.equal(log.tokenCalls, 2);
});

test('ответы сервера превращаются в понятные состояния', async () => {
  for (const [error, state] of [['busy', 'busy'], ['daily_limit', 'limit'], ['room_closed', 'room_closed'], ['gemini_error', 'error']]) {
    const { s, log } = makeSession({ requestTokens: async () => ({ error }) });
    await s.start();
    assert.equal(log.states.at(-1), state, error);
  }
});

// ---------- Голос ----------
test('голос перевода: inlineData → onAudio', async () => {
  const { tr } = makeTranslator();
  const got = [];
  tr.onAudio = (b64) => got.push(b64);
  const p = tr.start(); FakeWS.last.open(); await p;
  FakeWS.last.msg({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'QUJD' } }] } } });
  assert.deepEqual(got, ['QUJD']);
});

test('пока телефон говорит (shouldMute), звук не уходит и тишина не считается', async () => {
  let muted = true;
  const { s, log, chunk } = makeSession({ shouldMute: () => muted });
  await s.start();
  for (let i = 0; i < 700; i++) chunk(0.001);
  assert.equal(log.translators[0].chunks, 0, 'ничего не отправлено');
  assert.equal(log.states.at(-1), 'live', 'автостоп не сработал');
  muted = false;
  chunk(0.5);
  assert.equal(log.translators[0].chunks, 1);
});

test('голос звучит только у переводчика, который прислал текст перевода (на пробе: ru:29 az:28 → «робот»)', async () => {
  const heard = [];
  const { s, log } = makeSession({ targetLangs: ['az', 'ru'], onAudio: (b64, lang) => heard.push([b64, lang]) });
  await s.start();
  const [az, ru] = log.translators;
  // Вы говорите по-русски: оба присылают голос, но текст перевода — только переводчик на az.
  az.onAudio('A1'); ru.onAudio('R1');
  assert.deepEqual(heard, [], 'пока нет текста — голос ждёт');
  az.onOutput('Bu çörək ');
  assert.deepEqual(heard, [['A1', 'az']], 'текст пришёл — накопленный голос az звучит по порядку');
  az.onAudio('A2'); ru.onAudio('R2');
  assert.deepEqual(heard, [['A1', 'az'], ['A2', 'az']], 'голос ru (повтор ваших слов) не звучит');
});

test('после конца фразы — заново: следующую фразу может озвучить другой переводчик', async () => {
  const heard = [];
  const { s, log } = makeSession({ targetLangs: ['az', 'ru'], onAudio: (b64, lang) => heard.push([b64, lang]) });
  await s.start();
  const [az, ru] = log.translators;
  az.onOutput('Salam'); az.onAudio('A1');
  az.onTurnEnd(); ru.onTurnEnd();
  // Продавец отвечает по-азербайджански → переводит ru.
  az.onAudio('A2'); ru.onAudio('R1'); ru.onOutput('Здравствуйте');
  assert.deepEqual(heard, [['A1', 'az'], ['R1', 'ru']]);
});


// ---------- Быстрый старт ----------
function deferred() { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; }

test('быстрый старт: «говорите» сразу, звук копится, пока подключаемся, и уходит по порядку', async () => {
  const d = deferred();
  const { s, log, chunk } = makeSession({ targetLangs: ['az', 'ru'], requestTokens: () => d.p });
  const started = s.start();
  await new Promise((r) => setImmediate(r));
  assert.equal(log.states.at(-1), 'live', 'микрофон уже слушает, хотя ключей ещё нет');
  chunk(0.5); chunk(0.5); chunk(0.5);
  assert.equal(log.translators.length, 0, 'переводчиков ещё нет');
  d.resolve({ sessions: [{ session_id: 's0', target_lang: 'az', token: 't0' }, { session_id: 's1', target_lang: 'ru', token: 't1' }] });
  await started;
  assert.deepEqual(log.translators.map((t) => t.chunks), [3, 3], 'накопленные 3 куска ушли в оба переводчика');
  chunk(0.5);
  assert.deepEqual(log.translators.map((t) => t.chunks), [4, 4]);
});

test('быстрый старт: копим не больше 10 секунд звука', async () => {
  const d = deferred();
  const { s, log, chunk } = makeSession({ requestTokens: () => d.p });
  const started = s.start();
  await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 150; i++) chunk(0.5);
  d.resolve({ sessions: [{ session_id: 's0', target_lang: 'ru', token: 't0' }] });
  await started;
  assert.equal(log.translators[0].chunks, 100);
});

test('быстрый старт: «Стоп» до подключения — микрофон выключен сразу, сессии потом закрыты', async () => {
  const d = deferred();
  const { s, log } = makeSession({ requestTokens: () => d.p });
  const started = s.start();
  await new Promise((r) => setImmediate(r));
  await s.stop('user');
  assert.equal(log.micStopped, 1);
  assert.equal(log.states.at(-1), 'stopped:user');
  d.resolve({ sessions: [{ session_id: 's0', target_lang: 'ru', token: 't0' }] });
  await started;
  assert.deepEqual(log.ended, [['s0']], 'выданные ключи вернули серверу');
  assert.equal(log.translators.length, 0, 'к Google не подключались');
  assert.equal(s.isActive, false);
});

test('быстрый старт: ошибка сервера после «говорите» — микрофон выключается, понятное сообщение', async () => {
  const { s, log } = makeSession({ requestTokens: async () => ({ error: 'busy' }) });
  await s.start();
  assert.equal(log.states.at(-1), 'busy');
  assert.equal(log.micStopped, 1);
  assert.equal(s.isActive, false);
});

// ---------- Границы фраз по сигналу Google ----------
test('конец фразы от Google: следующая фраза идёт новой карточкой (новый u)', async () => {
  const { s, log } = makeSession({ targetLangs: ['az', 'ru'] });
  await s.start();
  const [az, ru] = log.translators;
  az.onInput('Сколько стоит?'); az.onOutput('Neçəyədir?');
  az.onTurnEnd(); ru.onTurnEnd();
  az.onInput('А это?'); az.onOutput('Bəs bu?');
  const us = log.sent.map((p) => p.u);
  assert.equal(us[0], us[1], 'одна фраза — один u');
  assert.notEqual(us[1], us[2], 'после конца фразы — новый u');
  assert.equal(us[2], us[3]);
});

test('конец фразы у молчащего переводчика не режет фразу пополам', async () => {
  const { s, log } = makeSession({ targetLangs: ['az', 'ru'] });
  await s.start();
  const [az, ru] = log.translators;
  az.onInput('Сколько '); az.onOutput('Neçə');
  ru.onTurnEnd(); // ru в этой фразе ничего не переводил
  az.onInput('стоит?'); az.onOutput('yədir?');
  const us = new Set(log.sent.map((p) => p.u));
  assert.equal(us.size, 1);
});

test('«Стоп», пока микрофон ещё включается, — микрофон не остаётся включённым', async () => {
  const d = deferred();
  let micOn = false;
  const { s, log } = makeSession({
    mic: { start: async () => { await d.p; micOn = true; }, stop: () => { micOn = false; log.micStopped++; } },
  });
  const started = s.start();
  await s.stop('user');
  d.resolve();
  await started;
  assert.equal(micOn, false);
  assert.deepEqual(log.ended, [['s0']]);
});
