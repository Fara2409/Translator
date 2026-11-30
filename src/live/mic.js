// Микрофон телефона. prepare() вызывать прямо в обработчике нажатия кнопки:
// iPhone разрешает звук только «по жесту» пользователя.
import { WORKLET_SOURCE } from './mic-worklet.js';

export function createMic() {
  let ctx = null, stream = null, node = null, src = null, wakeLock = null;

  return {
    prepare() {
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume();
    },
    async start(onChunk) {
      this.prepare();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
      try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
      src = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, 'rec');
      node.port.onmessage = (e) => onChunk(e.data);
      src.connect(node);
      try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* не критично */ }
    },
    stop() {
      if (node) { node.port.onmessage = null; node.disconnect(); node = null; }
      if (src) { src.disconnect(); src = null; }
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
      if (ctx) { ctx.close().catch(() => {}); ctx = null; }
      if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    },
  };
}
