// Чистые функции для звука: перевод в 16-битный PCM и base64.
// Gemini ждёт на вход PCM 16 бит, 16 кГц, моно, куски по 100 мс.

export function floatToInt16(f32) {
  const out = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) {
    const s = Math.max(-1, Math.min(1, f32[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Самый громкий сэмпл куска, от 0 до 1 — для проверки тишины.
export function int16Peak(i16) {
  let p = 0;
  for (let i = 0; i < i16.length; i++) {
    const v = Math.abs(i16[i]);
    if (v > p) p = v;
  }
  return p / 0x8000;
}
