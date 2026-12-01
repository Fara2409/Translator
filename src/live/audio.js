// Один звуковой «движок» (AudioContext) на всё приложение — и для микрофона, и для голоса.
// На iPhone, если их два, включение микрофона глушит второй (состояние «interrupted»),
// и голос перевода пропадает. Так было устроено и на пробной странице — там голос работал.
//
// unlockAudio() вызывать прямо в обработчике нажатия: iPhone разрешает звук только «по жесту».

let ctx = null;

export function audioContext() {
  if (!ctx || ctx.state === 'closed') ctx = new (window.AudioContext || window.webkitAudioContext)();
  return ctx;
}

export function unlockAudio() {
  const c = audioContext();
  if (c.state !== 'running') c.resume().catch(() => {});
  return c;
}

export function resetAudioForTests() { ctx = null; }
