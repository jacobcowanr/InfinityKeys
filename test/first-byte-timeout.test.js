// First-byte wait: a local model gets longer than a cloud key, and the waits come from settings. Fake keys; temp home; mocked fetch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, Vault, gwMod;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); new Vault().init(); gwMod = await import('../src/core/gateway.js'); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('firstByteWaitMs: defaults, settings override, local keys wait longer, limits', () => {
  const { firstByteWaitMs, FIRST_BYTE_MS, TOTAL_MS } = gwMod;
  assert.equal(firstByteWaitMs({ stream: true }), FIRST_BYTE_MS.stream);
  assert.equal(firstByteWaitMs({ stream: false }), FIRST_BYTE_MS.plain);
  assert.equal(firstByteWaitMs({ stream: true, local: true }), FIRST_BYTE_MS.local);
  assert.equal(firstByteWaitMs({ stream: true, gw: { firstByteStreamSec: 45 } }), 45_000);
  assert.equal(firstByteWaitMs({ stream: false, gw: { firstBytePlainSec: 90 } }), 90_000);
  assert.equal(firstByteWaitMs({ stream: true, local: true, gw: { localFirstByteSec: 300 } }), 300_000);
  // A local key never waits less than the cloud wait.
  assert.equal(firstByteWaitMs({ stream: false, local: true, gw: { firstBytePlainSec: 400, localFirstByteSec: 30 } }), 400_000);
  // Nonsense falls back to the default; a huge value stops at the total limit.
  for (const bad of [0, -5, 'abc', null]) assert.equal(firstByteWaitMs({ stream: true, gw: { firstByteStreamSec: bad } }), FIRST_BYTE_MS.stream);
  assert.equal(firstByteWaitMs({ stream: true, gw: { firstByteStreamSec: 99_999 } }), TOTAL_MS);
  // Injected defaults without a local value: local uses the longer of the two.
  assert.equal(firstByteWaitMs({ stream: true, local: true, defaults: { stream: 50, plain: 80 } }), 80);
});

test('isLocalUpstream: this machine only', () => {
  const { isLocalUpstream } = gwMod;
  for (const u of ['http://127.0.0.1:11434/v1/chat', 'http://localhost:1234/v1', 'http://[::1]:11434/v1'])
    assert.ok(isLocalUpstream(u), u);
  for (const u of ['https://api.groq.com/openai/v1', 'https://8.8.8.8/v1', 'http://10.0.2.2:11434/v1', 'http://192.168.1.20:8080/v1', 'http://box.local:11434/v1', 'not a url']) assert.ok(!isLocalUpstream(u), u);
});

// A provider that answers after `delay` ms.
const slow = (delay) => (url, init) => new Promise((resolve, reject) => {
  const t = setTimeout(() => resolve(new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })), delay);
  init.signal.addEventListener('abort', () => { clearTimeout(t); reject(init.signal.reason || new DOMException('x', 'AbortError')); });
});

async function ask(v, gw) {
  const port = await gw.start(0);
  const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST',
    headers: { Authorization: `Bearer ${v.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: '{"messages":[]}' });
  await r.text();
  await gw.stop();
  return r;
}

test('gateway: a slow local model is waited for; the same delay from a cloud key fails over', async () => {
  const v = new Vault();
  const local = v.addKey({ name: 'ollama', provider: 'custom', secret: 'fake-local-0000000000', baseUrl: 'http://127.0.0.1:11434/v1' });
  v.setChain([{ keyId: local.id, model: 'm' }]);
  const defaults = { stream: 60, plain: 60, local: 1500 };
  const r1 = await ask(v, gwMod.createGateway({ vault: v, fetchImpl: slow(300), firstByteMs: defaults }));
  assert.equal(r1.status, 200, 'local key answered after 300 ms, inside its longer wait');
  v.removeKey(local.id);

  const cloud = v.addKey({ name: 'cloud', provider: 'custom', secret: 'fake-cloud-0000000000', baseUrl: 'https://cloud.example/v1' });
  v.setChain([{ keyId: cloud.id, model: 'm' }]);
  const r2 = await ask(v, gwMod.createGateway({ vault: v, fetchImpl: slow(300), firstByteMs: defaults }));
  assert.equal(r2.status, 504, 'cloud key timed out after 60 ms');
  v.removeKey(cloud.id);
});

test('gateway: the first-byte wait setting applies without a restart', async () => {
  const v = new Vault();
  const cloud = v.addKey({ name: 'cloud', provider: 'custom', secret: 'fake-cloud-1111111111', baseUrl: 'https://cloud.example/v1' });
  v.setChain([{ keyId: cloud.id, model: 'm' }]);
  const gw = gwMod.createGateway({ vault: v, fetchImpl: slow(1200), firstByteMs: { stream: 60, plain: 60 } });
  assert.equal((await ask(v, gw)).status, 504, 'default wait is too short');
  v.updateSettings({ gateway: { firstBytePlainSec: 5 } });
  assert.equal((await ask(v, gw)).status, 200, 'raised in settings, the same gateway now waits');
  v.updateSettings({ gateway: { firstBytePlainSec: undefined } });
  v.removeKey(cloud.id);
});
