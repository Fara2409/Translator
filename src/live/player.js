// Озвучка перевода: Google присылает голос кусками PCM 16 бит, 24 кГц (base64).
// Куски ставятся в очередь друг за другом. isBusy() — истина, пока звучит голос
// и ещё 300 мс после: в это время микрофон «на паузе» (см. SpeakSession.shouldMute).

export const TAIL_MS = 300;

export function createPlayer() {
  let ctx = null;
  let enabled = false;
  let playUntil = 0; // время ctx, до которого уже запланирован звук
  const sources = new Set();

  const ensure = () => {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };

  return {
    // Вызывать по нажатию кнопки (жест пользователя нужен iPhone для звука).
    setEnabled(on) {
      enabled = on;
      if (on) ensure();
      else this.stop();
    },
    get enabled() { return enabled; },
    play(b64) {
      if (!enabled) return;
      const c = ensure();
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
      playUntil = Math.max(playUntil, c.currentTime + 0.05);
      src.start(playUntil);
      playUntil += buf.duration;
      sources.add(src);
      src.onended = () => sources.delete(src);
    },
    isBusy() {
      return !!ctx && enabled && ctx.currentTime < playUntil + TAIL_MS / 1000;
    },
    stop() {
      for (const s of sources) { try { s.stop(); } catch { /* уже закончился */ } }
      sources.clear();
      playUntil = 0;
    },
  };
}
