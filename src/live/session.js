// Одно нажатие «Нажмите для разговора» = одна сессия.
// 1) сразу включаем микрофон и показываем «Слушаю — говорите»;
//    звук копится (до 10 с), пока берём токены у live-token и подключаемся к Google, —
//    так начало фразы не теряется;
// 2) открываем переводчики (по одному на язык), отдаём им накопленный звук и дальше — живой;
// 3) оригинал и перевод рассылаем (в канал комнаты или в ленту быстрого перевода);
//    конец фразы — по сигналу Google (turnComplete) у переводчика, который её переводил;
// 4) при остановке закрываем всё и сообщаем live-end.
// Остановка: повторное нажатие, 60 с тишины, приложение свернули, ошибка.
//
// onState(state, reason): 'nobody' | 'quota' | 'connecting' | 'live' | 'busy' | 'limit'
//                         | 'room_closed' | 'error' | 'stopped' (+ reason)

export const SILENCE_PEAK = 0.02;
export const SILENCE_STOP_MS = 60_000;
export const QUOTA_PAUSE_MS = 30_000;
export const MAX_BUFFER_CHUNKS = 100; // 10 с звука, пока подключаемся
const CHUNK_MS = 100;

const SERVER_ERRORS = { busy: 'busy', daily_limit: 'limit', room_closed: 'room_closed' };

export class SpeakSession {
  // shouldMute() — истина, пока телефон сам произносит перевод (для будущей озвучки).
  // onAudio(b64, lang) — голос перевода от Google (для будущей озвучки).
  constructor({ me, targetLangs, requestTokens, endSessions, send, createTranslator, mic, doc,
    now = Date.now, shouldMute = () => false, onAudio = () => {} }) {
    Object.assign(this, { me, targetLangs, requestTokens, endSessions, send, createTranslator, mic, doc, now, shouldMute, onAudio });
    this.active = false;
    this.stopping = false;
    this.ready = false;
    this.quotaUntil = 0;
    this.translators = [];
    this.sessionIds = [];
    this.buffer = [];
    this.onState = () => {};
    this._onVis = () => { if (this.doc?.visibilityState === 'hidden') this.stop('hidden'); };
  }

  get isActive() { return this.active; }

  async start() {
    if (this.active) return;
    if (!this.targetLangs.length) return this.onState('nobody');
    if (this.now() < this.quotaUntil) return this.onState('quota');

    this.mic.prepare?.(); // строго до первого await — нужно iPhone
    const run = { cancelled: false }; // чтобы поздние ответы старой сессии не путали новую
    this.run = run;
    this.active = true;
    this.ready = false;
    this.buffer = [];
    this.translators = [];
    this.sessionIds = [];
    this.silentMs = 0;
    this.u = this._newU();
    this.onState('connecting');

    // Ключи просим сразу, параллельно с включением микрофона.
    const tokens = Promise.resolve()
      .then(() => this.requestTokens(this.targetLangs))
      .catch(() => ({ error: 'network' }));

    try {
      await this.mic.start((c) => this._chunk(c));
    } catch (e) {
      this._closeLater(tokens);
      return this._finish(e?.name === 'NotAllowedError' ? 'mic_denied' : 'error');
    }
    if (run.cancelled) { // «Стоп» нажали, пока микрофон включался
      try { this.mic.stop(); } catch { /* уже выключен */ }
      this._closeLater(tokens);
      return;
    }

    this.doc?.addEventListener('visibilitychange', this._onVis);
    this.onState('live'); // «Слушаю — говорите»: звук уже копится

    const res = await tokens;
    if (run.cancelled) { if (res?.sessions) this._safeEnd(res.sessions.map((s) => s.session_id)); return; }
    if (!res?.sessions) return this._finish(null, SERVER_ERRORS[res?.error] || 'error');
    this.sessionIds = res.sessions.map((s) => s.session_id);

    // Голос (на будущее): звучит только у переводчика, приславшего ТЕКСТ перевода в этой фразе.
    // Он же решает, где фраза закончилась.
    this.voice = res.sessions.map(() => ({ open: false, pending: [] }));
    this.translators = res.sessions.map((s, i) => {
      const tr = this.createTranslator({ token: s.token, targetLang: s.target_lang });
      tr.onInput = (text) => { if (i === 0) this._send('in', null, text); };
      tr.onOutput = (text) => { this._send('out', s.target_lang, text); this._openVoice(i, s.target_lang); };
      tr.onAudio = (b64) => this._audio(i, b64, s.target_lang);
      tr.onTurnEnd = () => {
        if (this.voice[i].open) this.u = this._newU(); // фразу переводил этот — она закончилась
        this.voice[i] = { open: false, pending: [] };
      };
      tr.onError = (code) => this.stop(code === 'quota' ? 'quota' : 'error');
      return tr;
    });

    try {
      await Promise.all(this.translators.map((t) => t.start()));
    } catch {
      if (!run.cancelled) return this.stop('error');
      return;
    }
    if (run.cancelled) return;

    // Отдаём накопленное и дальше шлём сразу.
    this.ready = true;
    const buffered = this.buffer;
    this.buffer = [];
    for (const pcm of buffered) for (const t of this.translators) t.sendChunk(pcm);
  }

  _newU() { return `${this.me.id}:${this.now()}:${Math.random().toString(36).slice(2, 7)}`; }

  _audio(i, b64, lang) {
    const v = this.voice[i];
    if (v.open) this.onAudio(b64, lang);
    else if (v.pending.length < 300) v.pending.push(b64);
  }

  _openVoice(i, lang) {
    const v = this.voice[i];
    if (v.open) return;
    v.open = true;
    for (const b of v.pending) this.onAudio(b, lang);
    v.pending = [];
  }

  _send(k, l, t) {
    this.send({ u: this.u, s: this.me.id, n: this.me.display_name, k, l, t });
  }

  _chunk({ pcm, peak }) {
    if (!this.active || this.stopping) return;
    if (this.shouldMute()) return;
    if (this.ready) {
      for (const t of this.translators) t.sendChunk(pcm);
    } else if (this.buffer.length < MAX_BUFFER_CHUNKS) {
      this.buffer.push(pcm);
    }
    this.silentMs = peak < SILENCE_PEAK ? this.silentMs + CHUNK_MS : 0;
    if (this.silentMs >= SILENCE_STOP_MS) this.stop('silence');
  }

  async stop(reason = 'user') {
    if (!this.active || this.stopping) return;
    await this._finish(reason);
  }

  // Ключи ещё не пришли, а сессия уже закончилась — вернём их серверу, когда придут.
  _closeLater(tokens) {
    tokens.then((res) => { if (res?.sessions) this._safeEnd(res.sessions.map((s) => s.session_id)); });
  }

  _safeEnd(ids) {
    if (ids.length) Promise.resolve(this.endSessions(ids)).catch(() => { /* сервер закроет сам через 10 минут */ });
  }

  // state — что показать вместо 'stopped' (например 'busy' после ответа сервера).
  async _finish(reason, state = 'stopped') {
    if (this.run) this.run.cancelled = true;
    this.stopping = true;
    this.ready = false;
    this.doc?.removeEventListener('visibilitychange', this._onVis);
    try { this.mic.stop(); } catch { /* уже выключен */ }
    for (const t of this.translators) { try { t.stop(); } catch { /* уже закрыт */ } }
    const ids = this.sessionIds;
    this.translators = [];
    this.sessionIds = [];
    this.buffer = [];
    if (reason === 'quota') this.quotaUntil = this.now() + QUOTA_PAUSE_MS;
    this.active = false;
    this.stopping = false;
    if (state === 'stopped') this.onState('stopped', reason);
    else this.onState(state);
    try { if (ids.length) await this.endSessions(ids); } catch { /* сервер сам закроет через 10 минут */ }
  }
}
