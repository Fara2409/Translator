// «Говорю»: одно нажатие = одна сессия.
// 1) берём токены у live-token (по одному на язык слушателей),
// 2) открываем переводчики и микрофон, звук уходит во все переводчики,
// 3) оригинал и перевод рассылаем в канал комнаты,
// 4) при остановке закрываем всё и сообщаем live-end.
// Сама остановка: повторное нажатие, 60 с тишины, приложение свернули, ошибка.
//
// onState(state, reason): 'nobody' | 'quota' | 'connecting' | 'live' | 'busy' | 'limit'
//                         | 'room_closed' | 'error' | 'stopped' (+ reason)

export const SILENCE_PEAK = 0.02;
export const SILENCE_STOP_MS = 60_000;
export const QUOTA_PAUSE_MS = 30_000;
const CHUNK_MS = 100;

const SERVER_ERRORS = { busy: 'busy', daily_limit: 'limit', room_closed: 'room_closed' };

export class SpeakSession {
  // shouldMute() — истина, пока телефон сам произносит перевод: звук с микрофона не шлём,
//                   иначе приложение переведёт собственный голос.
// onAudio(b64, lang) — голос перевода от Google (для озвучки).
  constructor({ me, targetLangs, requestTokens, endSessions, send, createTranslator, mic, doc,
    now = Date.now, shouldMute = () => false, onAudio = () => {} }) {
    Object.assign(this, { me, targetLangs, requestTokens, endSessions, send, createTranslator, mic, doc, now, shouldMute, onAudio });
    this.active = false;
    this.stopping = false;
    this.cancelled = false;
    this.quotaUntil = 0;
    this.translators = [];
    this.sessionIds = [];
    this.onState = () => {};
    this._onVis = () => { if (this.doc?.visibilityState === 'hidden') this.stop('hidden'); };
  }

  get isActive() { return this.active; }

  async start() {
    if (this.active) return;
    if (!this.targetLangs.length) return this.onState('nobody');
    if (this.now() < this.quotaUntil) return this.onState('quota');

    this.mic.prepare?.(); // строго до первого await — нужно iPhone
    this.active = true;
    this.cancelled = false;
    this.silentMs = 0;
    this.onState('connecting');

    let res;
    try { res = await this.requestTokens(this.targetLangs); } catch { res = { error: 'network' }; }
    if (!res?.sessions) {
      this.active = false;
      return this.onState(SERVER_ERRORS[res?.error] || 'error');
    }
    this.sessionIds = res.sessions.map((s) => s.session_id);
    if (this.cancelled) return this._finish('user');

    this.u = `${this.me.id}:${this.now()}`; // одна «реплика» на одно нажатие
    // Голос: звучит только у переводчика, который в этой фразе прислал ТЕКСТ перевода.
    // Второй переводчик в это время повторяет ваши же слова голосом (без текста) —
    // если играть оба, они перемешиваются в «робота». Пока текста нет, голос ждёт.
    this.voice = res.sessions.map(() => ({ open: false, pending: [] }));
    this.translators = res.sessions.map((s, i) => {
      const tr = this.createTranslator({ token: s.token, targetLang: s.target_lang });
      tr.onInput = (text) => { if (i === 0) this._send('in', null, text); };
      tr.onOutput = (text) => { this._send('out', s.target_lang, text); this._openVoice(i, s.target_lang); };
      tr.onAudio = (b64) => this._audio(i, b64, s.target_lang);
      tr.onTurnEnd = () => { this.voice[i] = { open: false, pending: [] }; };
      tr.onError = (code) => this.stop(code === 'quota' ? 'quota' : 'error');
      return tr;
    });

    try {
      await Promise.all(this.translators.map((t) => t.start()));
      await this.mic.start((c) => this._chunk(c));
    } catch (e) {
      return this.stop(e?.name === 'NotAllowedError' ? 'mic_denied' : 'error');
    }
    if (this.cancelled) return this._finish('user');

    this.doc?.addEventListener('visibilitychange', this._onVis);
    this.onState('live');
  }

  _audio(i, b64, lang) {
    const v = this.voice[i];
    if (v.open) this.onAudio(b64, lang);
    else if (v.pending.length < 300) v.pending.push(b64); // ~30 с запаса, дальше не копим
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
    if (this.shouldMute()) return; // телефон говорит — не слушаем и тишину не считаем
    for (const t of this.translators) t.sendChunk(pcm);
    this.silentMs = peak < SILENCE_PEAK ? this.silentMs + CHUNK_MS : 0;
    if (this.silentMs >= SILENCE_STOP_MS) this.stop('silence');
  }

  async stop(reason = 'user') {
    if (!this.active || this.stopping) return;
    if (!this.sessionIds.length) { this.cancelled = true; return; } // ещё ждём токены
    await this._finish(reason);
  }

  async _finish(reason) {
    this.stopping = true;
    this.doc?.removeEventListener('visibilitychange', this._onVis);
    try { this.mic.stop(); } catch { /* уже выключен */ }
    for (const t of this.translators) { try { t.stop(); } catch { /* уже закрыт */ } }
    const ids = this.sessionIds;
    this.translators = [];
    this.sessionIds = [];
    try { if (ids.length) await this.endSessions(ids); } catch { /* сервер сам закроет через 10 минут */ }
    if (reason === 'quota') this.quotaUntil = this.now() + QUOTA_PAUSE_MS;
    this.active = false;
    this.stopping = false;
    this.onState('stopped', reason);
  }
}
