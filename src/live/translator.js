// Одно соединение с живым переводчиком Google на один язык перевода.
// Вход: одноразовый токен от нашей функции live-token.
// Выход: события onInput (оригинал), onOutput (перевод), onTurnEnd, onError, onClose.
import { toBase64 } from './pcm.js';

export const MODEL = 'models/gemini-3.5-live-translate-preview';

export const liveUrl = (token) =>
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained' +
  '?access_token=' + encodeURIComponent(token);

const QUOTA = /quota|exhausted|exceeded|rate/i;

export class LiveTranslator {
  constructor({ token, targetLang, WebSocketImpl = globalThis.WebSocket }) {
    this.token = token;
    this.targetLang = targetLang;
    this.WS = WebSocketImpl;
    this.ws = null;
    this.stopped = false;
    this.onInput = () => {};
    this.onOutput = () => {};
    this.onTurnEnd = () => {};
    this.onError = () => {};
    this.onClose = () => {};
    this.onAudio = () => {}; // голос перевода: base64, PCM 16 бит, 24 кГц
  }

  start() {
    return new Promise((resolve, reject) => {
      let opened = false;
      const ws = new this.WS(liveUrl(this.token));
      this.ws = ws;

      ws.onopen = () => {
        opened = true;
        // Форма setup проверена на пробе 30.11.2026.
        ws.send(JSON.stringify({
          setup: {
            model: MODEL,
            generationConfig: {
              responseModalities: ['AUDIO'],
              translationConfig: { targetLanguageCode: this.targetLang, echoTargetLanguage: false },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        }));
        resolve();
      };

      ws.onmessage = (ev) => this._message(ev.data);

      ws.onclose = (ev) => {
        if (!opened && !this.stopped) reject(new Error('network'));
        if (!this.stopped) {
          const quota = ev.code === 1011 || QUOTA.test(ev.reason || '');
          this.onError(quota ? 'quota' : 'closed', `${ev.code} ${ev.reason || ''}`.trim());
        }
        this.stopped = true;
        this.onClose();
      };
    });
  }

  async _message(data) {
    let text = data;
    if (typeof Blob !== 'undefined' && data instanceof Blob) text = await data.text();
    else if (data instanceof ArrayBuffer) text = new TextDecoder().decode(data);
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.inputTranscription?.text) this.onInput(sc.inputTranscription.text, sc.inputTranscription.languageCode);
    if (sc.outputTranscription?.text) this.onOutput(sc.outputTranscription.text, sc.outputTranscription.languageCode);
    for (const part of sc.modelTurn?.parts || []) {
      if (part.inlineData?.data) this.onAudio(part.inlineData.data);
    }
    if (sc.turnComplete || sc.generationComplete) this.onTurnEnd();
  }

  sendChunk(int16Buffer) {
    if (!this.ws || this.ws.readyState !== 1 || this.stopped) return;
    this.ws.send(JSON.stringify({
      realtimeInput: { audio: { data: toBase64(int16Buffer), mimeType: 'audio/pcm;rate=16000' } },
    }));
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    try { this.ws?.close(); } catch { /* уже закрыт */ }
  }
}
