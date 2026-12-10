// Which keys go in the Vault's Uncensored section. Made-up keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isUncensored, namedUncensored, splitUncensored, tagUncensored } from '../src/renderer/uncensored.js';

test('a key whose name says the model is uncensored belongs to the section, whatever its provider', () => {
  for (const name of ['Gemma-4-12B-Heretic (UI)', 'Qwen3-VL-8B-Abliterated', 'my UNCENSORED key', 'qwen abliteration']) {
    assert.equal(isUncensored({ name, provider: 'custom' }), true, name);
    assert.equal(isUncensored({ name, provider: 'openrouter' }), true, name);
  }
  for (const name of ['OPENAI_API_KEY', 'Ollama Local (Qwen 3.5 4B)', '', undefined]) assert.equal(isUncensored({ name }), false, String(name));
});

test('the uncensored tag puts any key in the section', () => {
  assert.equal(isUncensored({ name: 'Venice', tags: ['work', 'Uncensored'] }), true);
  assert.equal(isUncensored({ name: 'Venice', tags: ['work', 'censored'] }), false);
  assert.equal(namedUncensored('Venice'), false);
});

test('every key lands in exactly one group, in its own order', () => {
  const keys = [{ name: 'a' }, { name: 'b heretic' }, { name: 'c' }, { name: 'd', tags: ['uncensored'] }];
  const { uncensored, others } = splitUncensored(keys);
  assert.deepEqual(uncensored.map(k => k.name), ['b heretic', 'd']);
  assert.deepEqual(others.map(k => k.name), ['a', 'c']);
});

test('the checkbox adds or removes only the uncensored tag in the tags box', () => {
  assert.equal(tagUncensored('', true), 'uncensored');
  assert.equal(tagUncensored('work, home', true), 'work, home, uncensored');
  assert.equal(tagUncensored('work, Uncensored', true), 'work, Uncensored');
  assert.equal(tagUncensored('work, Uncensored, home', false), 'work, home');
});
