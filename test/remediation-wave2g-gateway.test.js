// Synthetic regression tests for Wave 2G confirmed gateway Mediums. No live traffic, real vault, or external data.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

const OWNER_SECRET = 'sk-proj-WAVE2G-OWNER-SECRET-000000000000';
const SECOND_SECRET = 'sk-proj-WAVE2G-SECOND-SECRET-000000000';
const HUGE_SECRET = 'fake-wave-huge-000000';
const ERROR_SECRET = 'fake-wave-error-000000';
const GOOD_SECRET = 'fake-wave-good-000000';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 1500) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await sleep(10);
  }
};

let home, Vault, createGateway, requestApproval, forgetUsage, cacheClear;
let vault, gw, base, port, upstream, seen = [], handler, uk;
let ownerOpenAi, ownerGroq, hugeKey, errorKey, goodKey;

const jsonReply = (res, status, obj, headers = {}) => {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(obj));
};
const okReply = model => ({ model, choices: [{ message: { role: 'assistant', content: `answer ${model}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } });

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway, requestApproval } = await import('../src/core/gateway.js'));
  ({ forgetUsage } = await import('../src/core/usage.js'));
  ({ cacheClear } = await import('../src/core/cache.js'));
  upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    res.on('error', () => {});
    seen.push({ url: req.url, headers: req.headers, body });
    await handler(req, res, body);
  });
  const upPort = await new Promise(r => upstream.listen(0, '127.0.0.1', () => r(upstream.address().port)));
  const upUrl = `http://127.0.0.1:${upPort}/v1`;
  vault = new Vault().init();
  ownerOpenAi = vault.addKey({ name: 'Wave OpenAI', provider: 'openai', secret: OWNER_SECRET, baseUrl: upUrl }).id;
  ownerGroq = vault.addKey({ name: 'Wave Groq', provider: 'groq', secret: SECOND_SECRET, baseUrl: upUrl }).id;
  hugeKey = vault.addKey({ name: 'Wave Huge', provider: 'openai', secret: HUGE_SECRET, baseUrl: 'https://wave-test.invalid/v1' }).id;
  errorKey = vault.addKey({ name: 'Wave Error', provider: 'openai', secret: ERROR_SECRET, baseUrl: 'https://wave-test.invalid/v1' }).id;
  goodKey = vault.addKey({ name: 'Wave Good', provider: 'openai', secret: GOOD_SECRET, baseUrl: 'https://wave-test.invalid/v1' }).id;
  uk = vault.getSettings().universalKey;
  handler = async (req, res, body) => {
    const q = JSON.parse(body || '{}');
    if (/\/responses/.test(req.url)) return jsonReply(res, 200, { id: 'resp_from_openai', object: 'response', output: [] });
    return jsonReply(res, 200, okReply(q.model || 'wave-model'));
  };
  gw = createGateway({ vault });
  port = await gw.start(0);
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await gw?.stop();
  upstream?.closeAllConnections?.();
  await new Promise(r => upstream?.close(r));
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  seen = []; forgetUsage();
  vault.setChain([{ keyId: ownerOpenAi, model: 'gpt-4o' }]);
  vault.updateSettings({
    cache: { enabled: false, ttlSeconds: 3600, maxMb: 50 },
    caps: { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: 'block', perKey: {} },
    pricingOverrides: {}
  });
  handler = async (req, res, body) => {
    const q = JSON.parse(body || '{}');
    if (/\/responses/.test(req.url)) return jsonReply(res, 200, { id: 'resp_from_openai', object: 'response', output: [] });
    return jsonReply(res, 200, okReply(q.model || 'wave-model'));
  };
});

const post = (path, key, body) => fetch(base + path, {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body)
});
const chat = (key = uk, body = { model: 'auto', messages: [{ role: 'user', content: 'hi' }] }) => post('/v1/chat/completions', key, body);

test('141a7f99af83: shared keys may not reference stored OpenAI responses via previous_response_id or conversation', async () => {
  const shared = vault.createScopedKey({ label: 'wave-store-ref', providers: ['openai'] }).key;
  for (const extra of [{ previous_response_id: 'resp_secret' }, { conversation: 'conv_secret' }]) {
    seen = [];
    const r = await post('/v1/responses', shared, { model: 'gpt-4o', input: 'hi', ...extra });
    assert.equal(r.status, 403, JSON.stringify(extra));
    assert.equal((await r.json()).error.type, 'infinitykeys_endpoint');
    assert.equal(seen.length, 0, 'shared key request never reached the provider');
  }
  const ok = await post('/v1/responses', shared, { model: 'gpt-4o', input: 'hi' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).id, 'resp_from_openai');
  const owner = await post('/v1/responses', uk, { model: 'gpt-4o', input: 'hi', previous_response_id: 'resp_owner' });
  assert.equal(owner.status, 200, 'the universal key can still continue stored responses');
});

test('44b6b4ad29d1: Gemini candidateCount is included in budget reservations', async () => {
  vault.setChain([{ keyId: ownerOpenAi, model: 'gemini-wave' }]);
  vault.updateSettings({ pricingOverrides: { 'gemini-wave': { in: 0, out: 400 } } });
  const { key } = vault.createScopedKey({ label: 'wave-gemini-budget', budgetUsd: 1, budgetPeriod: 'total' });
  seen = [];
  const body = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }], generationConfig: { maxOutputTokens: 1000, candidateCount: 4 } };
  const r = await post('/gemini/v1beta/models/gemini-wave:generateContent', key, body);
  assert.equal(r.status, 429, '4 candidates at $0.40 each exceed the $1 budget');
  assert.equal((await r.json()).error.type, 'infinitykeys_budget');
  assert.equal(seen.length, 0, 'reservation refuses before any provider request');
});

test('3421d6c63830: a scoped key revoked while its request body is still uploading is refused before dispatch', async () => {
  const { key, scoped } = vault.createScopedKey({ label: 'wave-stale-body', providers: ['openai'] });
  const payload = Buffer.from(JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'slow' }] }));
  const beforeReq = gw.stats.requests;
  let request;
  const pending = new Promise((resolve, reject) => {
    request = http.request({ host: '127.0.0.1', port, path: '/v1/chat/completions', method: 'POST', headers: {
      Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Content-Length': payload.length
    } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    request.flushHeaders();
  });
  await until(() => gw.stats.requests > beforeReq);
  vault.revokeScopedKey(scoped.id);
  seen = [];
  request.end(payload);
  const r = await pending;
  assert.equal(r.status, 401);
  assert.match(r.text, /revoked/i);
  assert.equal(seen.length, 0, 'the revoked key is not dispatched');
});

test('3421d6c63830: a scoped key revoked while waiting for a cap slot is refused before dispatch', async () => {
  vault.setChain([{ keyId: ownerOpenAi, model: 'wave-cap' }]);
  vault.updateSettings({
    pricingOverrides: { 'wave-cap': { in: 0, out: 100 } },
    caps: { dailyUsd: 1, monthlyUsd: 0, warnAtPct: 80, action: 'block', perKey: {} }
  });
  let started;
  const startedPromise = new Promise(r => { started = r; });
  handler = async (req, res, body) => {
    started();
    await sleep(250);
    return jsonReply(res, 200, { model: 'wave-cap', choices: [{ message: { role: 'assistant', content: 'first' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  };
  const { key, scoped } = vault.createScopedKey({ label: 'wave-stale-cap', providers: ['openai'] });
  const first = chat(uk, { model: 'auto', max_tokens: 10000, messages: [{ role: 'user', content: 'first' }] });
  await startedPromise;
  const seenBeforeSecond = seen.length;
  const second = chat(key, { model: 'auto', max_tokens: 10000, messages: [{ role: 'user', content: 'second' }] });
  await until(() => gw.stats.requests >= 2);
  await sleep(40);   // let the second request enter the cap wait
  vault.revokeScopedKey(scoped.id);
  const firstRes = await first; assert.equal(firstRes.status, 200);
  const secondRes = await second; const secondText = await secondRes.text();
  assert.equal(secondRes.status, 401, secondText);
  assert.match(secondText, /revoked/i);
  assert.equal(seen.length, seenBeforeSecond, 'only the first request reached the provider');
});

test('73673c53a239: cache hits require the cached provider, model and key to still be authorized', async () => {
  vault.setChain([{ keyId: ownerOpenAi, model: 'gpt-4o' }, { keyId: ownerGroq, model: 'llama-3.3-70b-versatile' }]);
  vault.updateSettings({ cache: { enabled: true, ttlSeconds: 600, maxMb: 10 } });
  const { key, scoped } = vault.createScopedKey({ label: 'wave-cache-auth', providers: ['openai'] });
  const body = { model: 'auto', messages: [{ role: 'user', content: 'cache authorization' }] };
  const a = await chat(key, body);
  assert.equal(a.status, 200);
  assert.equal(a.headers.get('x-infinitykeys-cache'), 'miss');
  assert.match((await a.json()).choices[0].message.content, /gpt-4o/);
  vault.updateScopedKey(scoped.id, { providers: ['groq'], models: [], budgetUsd: 0, budgetPeriod: 'monthly' });
  seen = [];
  const b = await chat(key, body);
  const bj = await b.json();
  assert.equal(b.status, 200);
  assert.equal(b.headers.get('x-infinitykeys-cache'), 'miss', 'old provider cache entry is not served');
  assert.match(bj.choices[0].message.content, /llama-3\.3-70b-versatile/);
  assert.equal(seen.length, 1);
  vault.updateSettings({ cache: { enabled: false, ttlSeconds: 3600, maxMb: 50 } });
  cacheClear();
});

test('9510797a8025: non-streaming provider responses have a byte limit and fall through as an error', async () => {
  vault.setChain([{ keyId: hugeKey, model: 'wave-huge' }]);
  const chunk = Buffer.alloc(1024 * 1024, 65);
  let pulls = 0;
  const fetchImpl = async () => new Response(new ReadableStream({
    pull(c) {
      if (pulls >= 33) { c.close(); return; }
      pulls++;
      c.enqueue(chunk);
    }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const limited = createGateway({ vault, fetchImpl });
  const lport = await limited.start(0);
  try {
    const r = await fetch(`http://127.0.0.1:${lport}/v1/chat/completions`, {
      method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'huge' }] })
    });
    const text = await r.text();
    assert.equal(r.status, 502, text);
    assert.match(text, /size limit/i);
    assert.ok(pulls <= 34, `stopped reading the oversized body (${pulls} chunks)`);
  } finally {
    await limited.stop();
    vault.setChain([{ keyId: ownerOpenAi, model: 'gpt-4o' }]);
  }
});

test('e2a7e02ea705: provider error bodies are read with a byte limit', async () => {
  vault.setChain([{ keyId: errorKey, model: 'wave-error' }]);
  const chunk = Buffer.alloc(64 * 1024, 65);
  let pulls = 0;
  const fetchImpl = async () => new Response(new ReadableStream({
    pull(c) {
      if (pulls >= 200) { c.close(); return; }
      pulls++;
      c.enqueue(chunk);
    }
  }), { status: 500, headers: { 'content-type': 'application/json' } });
  const limited = createGateway({ vault, fetchImpl });
  const lport = await limited.start(0);
  try {
    const r = await fetch(`http://127.0.0.1:${lport}/v1/chat/completions`, {
      method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'err' }] })
    });
    const text = await r.text();
    assert.equal(r.status, 500);
    assert.ok(pulls < 50, `stopped reading the oversized error body (${pulls} chunks)`);
    assert.ok(text.length <= 300 * 1024, `error response stays bounded (${text.length} bytes)`);
  } finally {
    await limited.stop();
    vault.setChain([{ keyId: ownerOpenAi, model: 'gpt-4o' }]);
  }
});

test('1fc11a616e24: the MCP approval client does not buffer an unlimited response', async () => {
  let chunks = 0;
  let timer;
  const fake = http.createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' });
    const chunk = Buffer.alloc(64 * 1024, 65);
    timer = setInterval(() => {
      if (res.destroyed) { clearInterval(timer); return; }
      res.write(chunk); chunks++;
      if (chunks > 1000) { clearInterval(timer); res.end(); }
    }, 2);
    res.on('close', () => clearInterval(timer));
  });
  const fakePort = await new Promise(r => fake.listen(0, '127.0.0.1', () => r(fake.address().port)));
  const startedAt = Date.now();
  try {
    const result = await requestApproval({ port: fakePort, info: { keyId: 'x', action: 'read_secret' }, timeoutMs: 2000 });
    assert.equal(result.approved, false);
    assert.ok(Date.now() - startedAt < 1000, 'approval client returned after the bounded read');
    assert.ok(chunks < 50, `stopped buffering the oversized approval answer (${chunks} chunks)`);
  } finally {
    clearInterval(timer);
    fake.closeAllConnections?.();
    await new Promise(r => fake.close(r));
  }
});

test('192b625f5591: HTTP-200 provider errors fail over and are sanitized for shared keys', async () => {
  vault.setChain([{ keyId: ownerOpenAi, model: 'gpt-4o' }]);
  handler = async (_req, res) => jsonReply(res, 200, { error: { code: 'wave_context_length', message: `owner key ${OWNER_SECRET} account secret leaked` }, choices: [] });
  const shared = vault.createScopedKey({ label: 'wave-http200-error' }).key;
  seen = [];
  const r = await chat(shared, { model: 'auto', messages: [{ role: 'user', content: 'err200' }] });
  const text = await r.text();
  assert.equal(r.status, 502, text);
  assert.ok(!text.includes(OWNER_SECRET) && !text.includes('account secret leaked'), 'shared key sees no provider words');
  const j = JSON.parse(text);
  assert.equal(j.error.type, 'infinitykeys_upstream');
  assert.ok(['wave_context_length', undefined].includes(j.error.code));
  assert.equal(seen.length, 1);

  // A later key can still answer after an HTTP-200 error body.
  vault.setChain([{ keyId: ownerOpenAi, model: 'gpt-4o' }, { keyId: ownerGroq, model: 'llama-3.3-70b-versatile' }]);
  handler = async (req, res, body) => {
    if (String(req.headers.authorization).includes(OWNER_SECRET)) return jsonReply(res, 200, { error: { message: 'boom' } });
    return jsonReply(res, 200, okReply(JSON.parse(body).model));
  };
  const failover = await chat(shared, { model: 'auto', messages: [{ role: 'user', content: 'err200 failover' }] });
  assert.equal(failover.status, 200);
  assert.match((await failover.json()).choices[0].message.content, /llama-3\.3-70b-versatile/);
});
