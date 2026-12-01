import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJoinInput } from '../src/join/parse.js';
import { quickTargets, swapPair, defaultPair } from '../src/quick/pair.js';

test('parseJoinInput: 6 цифр — с пробелом и без', () => {
  assert.deepEqual(parseJoinInput('123456'), { code: '123456' });
  assert.deepEqual(parseJoinInput(' 123 456 '), { code: '123456' });
});

test('parseJoinInput: ссылка из QR', () => {
  assert.deepEqual(parseJoinInput('https://fara2409.github.io/Translator/?join=abc-_XYZ123'), { token: 'abc-_XYZ123' });
});

test('parseJoinInput: чужая ссылка и мусор — null', () => {
  assert.equal(parseJoinInput('https://evil.example/?join=abc'), null);
  assert.equal(parseJoinInput('12345'), null);
  assert.equal(parseJoinInput('hello'), null);
  assert.equal(parseJoinInput(''), null);
});

test('quickTargets: оба языка пары, без повторов', () => {
  assert.deepEqual(quickTargets(['ru', 'az']), ['ru', 'az']);
  assert.deepEqual(quickTargets(['ru', 'ru']), ['ru']);
  assert.deepEqual(quickTargets(['ru', 'de']), ['ru']);
});

test('swapPair и defaultPair', () => {
  assert.deepEqual(swapPair(['ru', 'az']), ['az', 'ru']);
  assert.deepEqual(defaultPair('ru'), ['ru', 'az']);
  assert.deepEqual(defaultPair('az'), ['az', 'ru']);
  assert.deepEqual(defaultPair('tr'), ['tr', 'ru']);
  assert.deepEqual(defaultPair('en'), ['en', 'az']);
});
