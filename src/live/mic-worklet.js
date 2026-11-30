// Обработчик микрофона (AudioWorklet), перенесён из пробы.
// Переводит звук телефона (обычно 48 кГц) в 16 кГц и отдаёт куски по 100 мс
// (1600 сэмплов) вместе с громкостью куска. Хранится строкой, чтобы
// подключать его через Blob без отдельного файла.
export const WORKLET_SOURCE = `
class Rec extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.t = 0; this.out = new Int16Array(1600); this.n = 0; this.peak = 0; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x) return true;
    while (this.t < x.length) {
      const i = Math.floor(this.t), f = this.t - i;
      const a = x[i], b = i + 1 < x.length ? x[i + 1] : a;
      let s = a + (b - a) * f;
      s = Math.max(-1, Math.min(1, s));
      this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (Math.abs(s) > this.peak) this.peak = Math.abs(s);
      if (this.n === 1600) {
        this.port.postMessage({ pcm: this.out.buffer, peak: this.peak }, [this.out.buffer]);
        this.out = new Int16Array(1600); this.n = 0; this.peak = 0;
      }
      this.t += this.step;
    }
    this.t -= x.length;
    return true;
  }
}
registerProcessor('rec', Rec);
`;
