// Electron's clipboard reads and writes return promises; this stand-in does the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSecretCopy, createClipboardWatcher } from '../src/main/secret-clipboard.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
const FAKE = 'sk-proj-fakefakefake0000000000';

function asyncClipboard(text = '') {
  return {
    text, failWrite: false, failRead: false,
    async readText() { if (this.failRead) throw new Error('read failed'); return this.text; },
    async writeText(v) { if (this.failWrite) throw new Error('write failed'); this.text = v; },
    clear() { this.text = ''; }
  };
}
const tick = async (t, ms) => { t.mock.timers.tick(ms); await settle(); };
const fakeTime = t => t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

test('a copied secret is cleared when its time is up, and not before', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard();
  await createSecretCopy({ clipboard, clearMs: () => 30_000 })(FAKE);
  await tick(t, 29_999);
  assert.equal(clipboard.text, FAKE);
  await tick(t, 1);
  assert.equal(clipboard.text, '');
});

test('something copied later is left alone', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard();
  await createSecretCopy({ clipboard, clearMs: () => 30_000 })(FAKE);
  clipboard.text = 'shopping list';
  await tick(t, 30_000);
  assert.equal(clipboard.text, 'shopping list');
});

test('copying the same secret again restarts its time', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard();
  const copy = createSecretCopy({ clipboard, clearMs: () => 30_000 });
  await copy(FAKE);
  await tick(t, 20_000);
  await copy(FAKE);
  await tick(t, 10_000);
  assert.equal(clipboard.text, FAKE);
  await tick(t, 20_000);
  assert.equal(clipboard.text, '');
});

test('a multi-line snippet is cleared when the system returns Windows line endings', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard();
  await createSecretCopy({ clipboard, clearMs: () => 30_000 })(`KEY=${FAKE}\nMODE=auto`);
  clipboard.text = clipboard.text.replaceAll('\n', '\r\n');
  await tick(t, 30_000);
  assert.equal(clipboard.text, '');
});

test('a clear time of 0 keeps the secret on the clipboard', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard();
  await createSecretCopy({ clipboard, clearMs: () => 0 })(FAKE);
  await tick(t, 600_000);
  assert.equal(clipboard.text, FAKE);
});

test('a failed copy is reported, not shown as copied', async () => {
  const clipboard = asyncClipboard();
  clipboard.failWrite = true;
  await assert.rejects(async () => createSecretCopy({ clipboard, clearMs: () => 0 })(FAKE), /write failed/);
});

test('the watcher reports new text once, and not what was there at the start', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard('already here'), seen = [];
  const watcher = createClipboardWatcher({ clipboard, onText: text => seen.push(text) });
  watcher.start(); await settle();
  await tick(t, 1500);
  assert.deepEqual(seen, []);
  clipboard.text = FAKE;
  await tick(t, 1500); await tick(t, 1500);
  assert.deepEqual(seen, [FAKE]);
  watcher.stop();
});

test('a watcher stopped during a read reports nothing', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard(), seen = [];
  const watcher = createClipboardWatcher({ clipboard, onText: text => seen.push(text) });
  watcher.start(); await settle();
  clipboard.text = FAKE;
  t.mock.timers.tick(1500);
  watcher.stop();
  await settle();
  assert.deepEqual(seen, []);
});

test('the watcher survives a failed read', async t => {
  fakeTime(t);
  const clipboard = asyncClipboard(), seen = [];
  const watcher = createClipboardWatcher({ clipboard, onText: text => seen.push(text) });
  watcher.start(); await settle();
  clipboard.failRead = true; await tick(t, 1500);
  clipboard.failRead = false; clipboard.text = FAKE; await tick(t, 1500);
  assert.deepEqual(seen, [FAKE]);
  watcher.stop();
});

test('the main process waits for every clipboard read, write and secret copy', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const calls = main.split('\n').filter(line => /clipboard\.(readText|writeText)\(|(?<!function )\bcopyThenClear\(/.test(line));
  assert.ok(calls.length > 10);
  for (const line of calls) assert.match(line, /await (clipboard\.(readText|writeText)|copyThenClear)\(/, line.trim());
});

test('switching profiles stops the old clipboard watcher', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const body = main.match(/async function changeProfile\(id\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(body, /clipboardWatcher\.stop\(\);[\s\S]*initializeVault\(\)/);
  assert.doesNotMatch(main, /\bclip(WatchTimer|Last)\b/, 'names the old inline watcher used');
});
