// A probe of an endpoint the providers don't serve (Hermes's GET /v1/props) must not raise the "every key failed" alert.
// Fake keys; temp home; mocked fetch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let home, Vault, gw;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); new Vault().init(); gw = await import('../src/core/gateway.js'); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('isModelRequest: POSTs to model endpoints only', () => {
  const { isModelRequest } = gw;
  assert.ok(isModelRequest('openai', 'POST', '/chat/completions'));
  assert.ok(isModelRequest('openai', 'POST', '/embeddings?x=1'));
  assert.ok(isModelRequest('anthropic', 'POST', '/v1/messages'));
  assert.ok(!isModelRequest('openai', 'GET', '/props'));
  assert.ok(!isModelRequest('openai', 'GET', '/chat/completions'));
  assert.ok(!isModelRequest('openai', 'POST', '/props'));
  assert.ok(!isModelRequest('openai', 'GET', '/models'));
});

// A dead cloud key (401 on everything) then a local server without /props (404): Hermes's start-up chain.
const fetchImpl = (url) => Promise.resolve(url.startsWith('https://groq')
  ? new Response('{"error":{"message":"Invalid API Key"}}', { status: 401, headers: { 'content-type': 'application/json' } })
  : new Response('{"error":"not found"}', { status: 404, headers: { 'content-type': 'application/json' } }));

async function request(method, p) {
  const v = new Vault();
  const a = v.addKey({ name: 'groq', provider: 'custom', secret: 'fake-groq-0000000000', baseUrl: 'https://groq.example/v1' });
  const b = v.addKey({ name: 'ollama', provider: 'custom', secret: 'fake-ollama-00000000', baseUrl: 'http://127.0.0.1:11434/v1' });
  v.setChain([{ keyId: a.id, model: 'm' }, { keyId: b.id, model: 'm' }]);
  const g = gw.createGateway({ vault: v, fetchImpl });
  const events = []; g.onEvent(e => events.push(e));
  const port = await g.start(0);
  const r = await fetch(`http://127.0.0.1:${port}/v1${p}`, { method, headers: { Authorization: `Bearer ${v.getSettings().universalKey}`, 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: '{"messages":[]}' } : {}) });
  await r.text(); await g.stop();
  v.removeKey(a.id); v.removeKey(b.id);
  return events.filter(e => e.type === 'all_failed');
}

test('GET /v1/props failing on every key is logged as a probe', async () => {
  const ev = await request('GET', '/props');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].probe, true);
});

test('a chat request failing on every key is a real failure (no probe flag)', async () => {
  const ev = await request('POST', '/chat/completions');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].probe, undefined);
});

test('the desktop alert, the health count and the activity log skip or label probes', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
  assert.match(main, /e\.type === 'all_failed' && !e\.probe\) \{ notify\('InfinityKeys: every key failed'/);
  const health = fs.readFileSync(path.join(root, 'src/core/health.js'), 'utf8');
  assert.match(health, /allFailed: recent\.filter\(e => e\.type === 'all_failed' && !e\.probe\)/);
  const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /e\.type === 'all_failed' && e\.probe \? `<span class="muted">\$\{esc\(tr\("not served"\)\)\}<\/span>/);
});
