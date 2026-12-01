// Озвучка перевода: Google присылает голос кусками PCM 16 бит, 24 кГц (base64).
// Куски ставятся в очередь друг за другом. isBusy() — истина, пока звучит голос
// и ещё 300 мс после: в это время микрофон «на паузе» (см. SpeakSession.shouldMute).
// Звучит через общий движок (audio.js) — тот же, что у микрофона.
import { audioContext, unlockAudio } from './audio.js';

export const TAIL_MS = 300;

export function createPlayer() {
  let enabled = false;
  let playUntil = 0; // время движка, до которого уже запланирован звук
  let chunks = 0;    // для проверки на телефоне: сколько кусков голоса сыграно
  let skipped = 0;   // …и сколько пришло, пока голос выключен
  let late = 0;      // сколько кусков опоздало (очередь уже доиграла → слышна пауза)
  const byLang = {}; // от какого переводчика пришёл голос
  const sources = new Set();

  return {
    // Вызывать по нажатию кнопки (жест пользователя нужен iPhone для звука).
    setEnabled(on) {
      enabled = on;
      if (on) unlockAudio();
      else this.stop();
    },
    get enabled() { return enabled; },
    play(b64, lang = '?') {
      if (!enabled) { skipped++; return; }
      const c = unlockAudio();
      const bin = atob(b64);
      const pcm = new Int16Array(bin.length >> 1);
      for (let i = 0; i < pcm.length; i++) {
        const v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
        pcm[i] = v > 0x7fff ? v - 0x10000 : v;
      }
      const buf = c.createBuffer(1, pcm.length, 24000);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      if (chunks > 0 && playUntil < c.currentTime) late++;
      byLang[lang] = (byLang[lang] || 0) + 1;
      playUntil = Math.max(playUntil, c.currentTime + 0.05);
      src.start(playUntil);
      playUntil += buf.duration;
      chunks++;
      sources.add(src);
      src.onended = () => sources.delete(src);
    },
    isBusy() {
      return enabled && audioContext().currentTime < playUntil + TAIL_MS / 1000;
    },
    stats() {
      return { chunks, skipped, late, byLang: { ...byLang }, state: audioContext().state, rate: audioContext().sampleRate };
    },
    stop() {
      for (const s of sources) { try { s.stop(); } catch { /* уже закончился */ } }
      sources.clear();
      playUntil = 0;
    },
  };
}
