// infinitykeys delete: there is no undo, so it only acts when it is clear which key is meant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempHome } from './helpers.js';

tempHome();
const { Vault, regLabel } = await import('../src/core/vault.js');
const vault = new Vault().init();
const cli = (...args) => spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js'), ...args], { env: process.env, encoding: 'utf8' });
const add = (name, where) => vault.addKey({ name, provider: 'groq', secret: `fake-${where}-key-0000000000` });
const left = () => vault.read().keys.map(k => k.secret.split('-')[1]);
const label = k => regLabel(vault.getKey(k.id).regNo);

test('two keys with one name: it lists both and deletes neither; the K- number then picks one', () => {
  const work = add('Groq', 'work'), home = add('Groq', 'home');
  const r = cli('delete', 'groq');
  assert.equal(r.status, 1);
  for (const k of [work, home]) assert.match(r.stderr, new RegExp(`${label(k)}\\b.*Groq`));
  assert.doesNotMatch(r.stdout + r.stderr, /fake-(work|home)-key/, 'no secrets');
  assert.deepEqual(left(), ['work', 'home']);

  const one = cli('delete', label(home).toLowerCase());
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /deleted Groq/);
  assert.deepEqual(left(), ['work']);
  assert.equal(cli('delete', 'GROQ').status, 0, 'one key with that name: nothing to ask');
  assert.deepEqual(left(), []);
});

test('the long id still works, and an unknown name deletes nothing', () => {
  const a = add('A', 'a'); add('B', 'b');
  const none = cli('delete', 'nope'); assert.equal(none.status, 1); assert.match(none.stderr, /nope/);
  assert.equal(cli('delete').status, 1);
  assert.equal(cli('delete', a.id).status, 0);
  assert.deepEqual(left(), ['b']);
});

test('a key that is named like another key\'s number is not picked by accident', () => {
  const real = add('C', 'c'); add(label(real), 'decoy');
  const r = cli('delete', label(real));
  assert.equal(r.status, 1); assert.ok(left().includes('c') && left().includes('decoy'));
});
