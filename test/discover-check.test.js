// Scanning for a key's health-check URL: only vetted hosts get the key, the right URL is found and saved, and it is not repeated every hour.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, Vault, checker, discover;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); checker = await import('../src/core/checker.js'); discover = await import('../src/core/discover.js'); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

const ok = (body = '{}') => new Response(body, { status: 200 });
function recorder(routes) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url: String(url), auth: init?.headers?.Authorization }); for (const [re, res] of routes) if (re.test(String(url))) return typeof res === 'function' ? res() : res; return new Response('nope', { status: 404 }); };
  fn.calls = calls; return fn;
}

test('a known service is found by its key name, the check is saved on the key and used from then on', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'VERCEL_AI_GATEWAY_API_KEY', provider: 'custom', secret: 'vck_fake0000000000000000' });
  const f = recorder([[/ai-gateway\.vercel\.sh\/v1\/models$/, () => ok()]]);
  const r = await checker.checkOne(v, k.id, { fetchImpl: f });
  assert.equal(r.state, 'valid'); assert.match(r.message, /health check found/);
  assert.deepEqual(f.calls.map(c => new URL(c.url).host), ['ai-gateway.vercel.sh', 'ai-gateway.vercel.sh'], 'one probe, one real check');
  const saved = v.read().keys[0];
  assert.equal(saved.check.url, 'https://ai-gateway.vercel.sh/v1/models'); assert.equal(saved.check.discovered, true);
  assert.ok(!('noCheck' in (saved.status || {})), 'no internal flag stored');
  const f2 = recorder([[/./, () => ok()]]);
  await checker.checkOne(v, k.id, { fetchImpl: f2 });
  assert.equal(f2.calls.length, 1, 'a key with a saved check is just checked');
});

test('a key with your base URL is scanned under that URL only, and the first path that answers wins', async () => {
  const v = new Vault();
  const k = v.addKey({ name: 'MY_GATEWAY_KEY', provider: 'custom', secret: 'fake-secret-gw-0000', baseUrl: 'https://llm.example.test/api' });
  const f = recorder([[/llm\.example\.test\/api\/v1\/models$/, () => ok()]]);
  const r = await checker.checkOne(v, k.id, { fetchImpl: f });
  assert.equal(r.state, 'valid');
  assert.ok(f.calls.every(c => new URL(c.url).host === 'llm.example.test'), 'only your host sees the key');
  assert.equal(v.read().keys.find(x => x.name === 'MY_GATEWAY_KEY').check.url, 'https://llm.example.test/api/v1/models');
});

test('a key that matches nothing known is NOT sent anywhere and the message says what to add', async () => {
  const v = new Vault();
  const k = v.addKey({ name: 'TREG_API_KEY', provider: 'custom', secret: 'fake-secret-treg-0000' });
  const f = recorder([[/./, () => ok()]]);
  const r = await checker.checkOne(v, k.id, { fetchImpl: f });
  assert.equal(f.calls.length, 0, 'no request at all');
  assert.equal(r.state, 'unchecked'); assert.match(r.message, /base URL/);
  assert.ok(!/https?:\/\//.test(r.message), 'the message has no URL (it would be stripped on the key row)');
  assert.ok(r.message.length < 180);
});

test('known service that rejects the key is still the right URL (saved), but a guessed path needs a 2xx', async () => {
  const v = new Vault();
  const k = v.addKey({ name: 'NOUS_API_KEY', provider: 'custom', secret: 'sk-nous-fake-0000000000' });
  const f = recorder([[/nousresearch\.com\/v1\/models$/, () => new Response('{}', { status: 401 })]]);
  const r = await checker.checkOne(v, k.id, { fetchImpl: f });
  assert.equal(r.state, 'invalid');
  assert.equal(v.read().keys.find(x => x.name === 'NOUS_API_KEY').check.url, 'https://inference-api.nousresearch.com/v1/models');
  const k2 = v.addKey({ name: 'MY_GUESS_KEY', provider: 'custom', secret: 'fake-secret-guess-0000', baseUrl: 'https://x.example.test' });
  const g = recorder([[/./, () => new Response('{}', { status: 401 })]]);
  await checker.checkOne(v, k2.id, { fetchImpl: g });
  assert.equal(v.read().keys.find(x => x.name === 'MY_GUESS_KEY').check || undefined, undefined, 'a 401 on a guessed path proves nothing');
});

test('a failed scan runs at most once a day on its own; pressing Check scans again; Check all does not repeat it', async () => {
  const v = new Vault();
  const k = v.addKey({ name: 'COMET_API_KEY', provider: 'custom', secret: 'sk-comet-fake-0000000000' });
  const down = recorder([[/./, () => new Response('x', { status: 500 })]]);
  await checker.checkOne(v, k.id, { fetchImpl: down });
  const n1 = down.calls.length; assert.ok(n1 > 0);
  const before = down.calls.filter(c => /cometapi/.test(c.url)).length;
  await checker.checkAllKeys(v, { fetchImpl: down });
  assert.equal(down.calls.filter(c => /cometapi/.test(c.url)).length, before, 'the automatic pass skips a recently scanned key');
  await checker.checkOne(v, k.id, { fetchImpl: down });
  assert.ok(down.calls.filter(c => /cometapi/.test(c.url)).length > before, 'pressing Check scans again');
});

test('the scan never plans a request to plain http on a public host', () => {
  const plan = discover.scanPlan({ name: 'X', provider: 'custom', baseUrl: 'http://example.com/v1' });
  assert.equal(plan.length, 0);
});
