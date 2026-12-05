// When every key fails, the client hears about the final attempt, not a stale earlier error. Fake keys; temp home; mocked fetch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, Vault, createGateway;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); new Vault().init(); ({ createGateway } = await import('../src/core/gateway.js')); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

const hang = (init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason || new DOMException('x', 'AbortError'))));
const status = (code, body) => Promise.resolve(new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } }));

async function run(chain, fetchImpl, { shared = false } = {}) {
  const v = new Vault();
  const keys = chain.map(([name, baseUrl]) => v.addKey({ name, provider: 'custom', secret: `fake-${name}-0000000000`, baseUrl }));
  v.setChain(keys.map(k => ({ keyId: k.id, model: 'm' })));
  const gw = createGateway({ vault: v, fetchImpl, firstByteMs: { stream: 60, plain: 60, local: 60 } });
  const port = await gw.start(0);
  const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST',
    headers: { Authorization: `Bearer ${v.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: '{"messages":[]}' });
  const body = await r.json();
  await gw.stop();
  for (const k of keys) v.removeKey(k.id);
  return { r, body };
}

test('a dead key then a timed-out key: 504 naming both, not the dead key\'s stale 401', async () => {
  const { r, body } = await run([['groq', 'https://groq.example/v1'], ['ollama', 'http://127.0.0.1:11434/v1']],
    (url, init) => url.startsWith('https://groq') ? status(401, { error: { message: 'Invalid API Key' } }) : hang(init));
  assert.equal(r.status, 504);
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
  assert.equal(body.error.type, 'infinitykeys_all_failed');
  assert.match(body.error.message, /groq: HTTP 401/);
  assert.match(body.error.message, /ollama: no reply in time/);
  assert.ok(!JSON.stringify(body).includes('Invalid API Key'), 'the stale provider text is not relayed');
});

test('a dead key then a refused connection: 502 from the gateway', async () => {
  const { r, body } = await run([['groq', 'https://groq.example/v1'], ['local', 'http://127.0.0.1:9/v1']],
    (url) => url.startsWith('https://groq') ? status(401, { error: { message: 'Invalid API Key' } }) : Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })));
  assert.equal(r.status, 502);
  assert.match(body.error.message, /local: ECONNREFUSED/);
});

test('when the final attempt got an HTTP answer, that provider error is still relayed', async () => {
  const { r, body } = await run([['slow', 'https://slow.example/v1'], ['dead', 'https://dead.example/v1']],
    (url, init) => url.startsWith('https://slow') ? hang(init) : status(401, { error: { message: 'Invalid API Key' } }));
  assert.equal(r.status, 401);
  assert.equal(body.error.message, 'Invalid API Key');
});
