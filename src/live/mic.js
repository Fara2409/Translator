// Микрофон телефона. prepare() вызывать прямо в обработчике нажатия кнопки:
// iPhone разрешает звук только «по жесту» пользователя.
// Использует общий звуковой движок (audio.js) — тот же, что озвучивает перевод.
import { WORKLET_SOURCE } from './mic-worklet.js';
import { audioContext, unlockAudio } from './audio.js';

const withWorklet = new WeakSet(); // в какие движки обработчик уже загружен (дважды нельзя)

export function createMic() {
  let stream = null, node = null, src = null, wakeLock = null;

  return {
    prepare() {
      unlockAudio();
    },
    async start(onChunk) {
      const ctx = unlockAudio();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!withWorklet.has(ctx)) {
        const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
        try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
        withWorklet.add(ctx);
      }
      unlockAudio(); // включение микрофона на iPhone может приглушить движок — будим ещё раз
      src = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, 'rec');
      node.port.onmessage = (e) => onChunk(e.data);
      src.connect(node);
      try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* не критично */ }
    },
    stop() {
      // Сам движок не закрываем: в нём может доигрывать голос перевода.
      if (node) { node.port.onmessage = null; node.disconnect(); node = null; }
      if (src) { src.disconnect(); src = null; }
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
      if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    },
  };
}
