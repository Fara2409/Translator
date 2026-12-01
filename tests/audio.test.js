import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Поддельный Web Audio — чтобы проверить, что звуковой «движок» один на всё приложение.
let created = 0;
class FakeCtx {
  constructor() { created++; this.state = 'suspended'; this.resumes = 0; this.modules = 0; this.currentTime = 0; this.destination = {}; this.closed = 0;
    this.audioWorklet = { addModule: async () => { this.modules++; } }; }
  resume() { this.resumes++; this.state = 'running'; return Promise.resolve(); }
  close() { this.closed++; this.state = 'closed'; return Promise.resolve(); }
  createBuffer(ch, len) { return { duration: len / 24000, getChannelData: () => new Float32Array(len) }; }
  createBufferSource() { return { connect() {}, start() {}, stop() {}, set onended(f) {} }; }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
}
globalThis.window = { AudioContext: FakeCtx };
globalThis.AudioWorkletNode = class { constructor() { this.port = {}; } disconnect() {} };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } } });
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};

const { audioContext, unlockAudio, resetAudioForTests } = await import('../src/live/audio.js');
const { createMic } = await import('../src/live/mic.js');
const { createPlayer } = await import('../src/live/player.js');

beforeEach(() => { resetAudioForTests(); created = 0; });

test('один общий звуковой движок на микрофон и голос', async () => {
  const mic = createMic();
  const player = createPlayer();
  mic.prepare();
  await mic.start(() => {});
  player.setEnabled(true);
  player.play(Buffer.from(new Int16Array(240).buffer).toString('base64'));
  assert.equal(created, 1, 'создан ровно один AudioContext');
});

test('unlockAudio будит движок и из «interrupted» (так iPhone глушит звук при включении микрофона)', () => {
  const c = audioContext();
  c.state = 'interrupted';
  unlockAudio();
  assert.equal(c.resumes, 1);
  assert.equal(c.state, 'running');
});

test('остановка микрофона не закрывает общий движок — голос может доиграть', async () => {
  const mic = createMic();
  mic.prepare();
  await mic.start(() => {});
  mic.stop();
  assert.equal(audioContext().closed, 0);
});

test('повторный запуск микрофона не регистрирует обработчик звука второй раз', async () => {
  const mic = createMic();
  mic.prepare(); await mic.start(() => {}); mic.stop();
  mic.prepare(); await mic.start(() => {}); mic.stop();
  assert.equal(audioContext().modules, 1);
});

test('плеер считает полученные куски голоса (для проверки на телефоне)', () => {
  const player = createPlayer();
  player.setEnabled(true);
  const b64 = Buffer.from(new Int16Array(240).buffer).toString('base64');
  player.play(b64);
  player.play(b64);
  assert.equal(player.stats().chunks, 2);
  assert.equal(player.stats().state, 'running');
});

test('если голос выключен — куски не играются, но считаются как пропущенные', () => {
  const player = createPlayer();
  player.play(Buffer.from(new Int16Array(240).buffer).toString('base64'));
  assert.equal(player.stats().chunks, 0);
  assert.equal(player.stats().skipped, 1);
});

test('диагностика: куски по языкам и «опоздавшие» куски (между ними была пауза)', () => {
  const player = createPlayer();
  player.setEnabled(true);
  const c = audioContext();
  const b64 = Buffer.from(new Int16Array(2400).buffer).toString('base64'); // 0,1 с звука
  c.currentTime = 0;
  player.play(b64, 'az');
  player.play(b64, 'az');          // пришёл вовремя — встал в очередь без паузы
  c.currentTime = 5;               // следующий кусок опоздал: очередь уже доиграла
  player.play(b64, 'ru');
  const s = player.stats();
  assert.deepEqual(s.byLang, { az: 2, ru: 1 });
  assert.equal(s.late, 1);
});
