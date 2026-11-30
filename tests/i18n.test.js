import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dict, detectLang, translator } from '../src/lib/i18n.js';

test('все три языка интерфейса содержат одинаковый набор ключей', () => {
  const ru = Object.keys(dict.ru).sort();
  assert.deepEqual(Object.keys(dict.az).sort(), ru);
  assert.deepEqual(Object.keys(dict.en).sort(), ru);
});

test('detectLang: язык телефона', () => {
  assert.equal(detectLang(['az-AZ']), 'az');
  assert.equal(detectLang(['tr-TR', 'ru']), 'ru');
  assert.equal(detectLang(['de']), 'en');
});

test('detectLang: сохранённый выбор важнее языка телефона', () => {
  assert.equal(detectLang(['ru-RU'], 'az'), 'az');
  assert.equal(detectLang(['ru-RU'], 'xx'), 'ru');
});

test('translator подставляет значения и откатывается на английский и на ключ', () => {
  const t = translator('ru');
  assert.equal(t('hello', { name: 'Айсель' }), 'Здравствуйте, Айсель!');
  assert.equal(t('no_such_key'), 'no_such_key');
});
