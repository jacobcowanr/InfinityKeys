// Synthetic regression tests for Wave 2K confirmed gateway Mediums. No live traffic, real vault, or external data.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

const OWNER_SECRET = 'sk-proj-WAVE2K-OWNER-SECRET-000000000';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 2000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await sleep(10);
  }
};

let home, Vault, createGateway, createApprovalLimiter, forgetUsage, spent;
let vault, ownerId, uk, gw, port, base, upstream, handler, seen = [];

const jsonReply = (res, status, obj) => {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
};
const okReply = model => ({ model, choices: [{ message: { role: 'assistant', content: `answer ${model}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } });

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway, createApprovalLimiter } = await import('../src/core/gateway.js'));
  ({ forgetUsage } = await import('../src/core/usage.js'));
  ({ spent } = await import('../src/core/usage.js'));
  upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    res.on('error', () => {});
    seen.push({ url: req.url, headers: req.headers, body });
    await handler(req, res, body);
  });
  const upPort = await new Promise(r => upstream.listen(0, '127.0.0.1', () => r(upstream.address().port)));
  vault = new Vault().init();
  ownerId = vault.addKey({ name: 'Wave Owner', provider: 'openai', secret: OWNER_SECRET, baseUrl: `http://127.0.0.1:${upPort}/v1` }).id;
  uk = vault.getSettings().universalKey;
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
  vault.setChain([{ keyId: ownerId, model: 'wave-model' }]);
  vault.updateSettings({
    cache: { enabled: false, ttlSeconds: 3600, maxMb: 50 },
    caps: { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: 'block', perKey: {} },
    pricingOverrides: {}
  });
  handler = async (_req, res, body) => {
    const q = JSON.parse(body || '{}');
    return jsonReply(res, 200, okReply(q.model || 'wave-model'));
  };
});

const post = (path, key, body, extra = {}) => fetch(base + path, {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra },
  body: typeof body === 'string' ? body : JSON.stringify(body)
});

test('19e35f18053f: input-token reservations use a conservative byte upper bound', async () => {
  const body = JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'x'.repeat(300) }] });
  const bytes = Buffer.byteLength(body);
  vault.setChain([{ keyId: ownerId, model: 'wave-in' }]);
  vault.updateSettings({ pricingOverrides: { 'wave-in': { in: 3000, out: 0 } } });
  // Old bytes/3 estimate was ~$bytes/1000; the conservative bytes estimate is ~3*bytes/1000.
  const { key } = vault.createScopedKey({ label: 'wave-input-conservative', budgetUsd: (bytes * 2) / 1000 });
  const r = await post('/v1/chat/completions', key, body);
  const text = await r.text();
  assert.equal(r.status, 429, text);
  assert.equal(JSON.parse(text).error.type, 'infinitykeys_budget');
  assert.equal(seen.length, 0, 'the reservation refuses before dispatch');
});

test('0bd08a48d90a: a client disconnect charges the non-streaming budget reservation instead of releasing it free', async () => {
  vault.setChain([{ keyId: ownerId, model: 'wave-slow' }]);
  vault.updateSettings({ pricingOverrides: { 'wave-slow': { in: 0, out: 1000 } } });
  const { key, scoped } = vault.createScopedKey({ label: 'wave-disconnect-budget', budgetUsd: 1.5 });
  let hitResolve; const hit = new Promise(r => { hitResolve = r; });
  let releaseResolve; const gate = new Promise(r => { releaseResolve = r; });
  handler = async (_req, res) => {
    if (seen.length === 1) { hitResolve(); await gate; }
    return jsonReply(res, 200, okReply('wave-slow'));
  };
  const ac = new AbortController();
  const first = fetch(base + '/v1/chat/completions', {
    method: 'POST', signal: ac.signal,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'auto', max_tokens: 1000, messages: [{ role: 'user', content: 'first' }] })
  }).catch(e => e);
  try {
    await Promise.race([hit, sleep(1000).then(() => { throw new Error('provider was not reached'); })]);
    ac.abort();
    await first;
    await until(() => spent({ agent: scoped.id }, 'total') > 0.5);
    assert.ok(Math.abs(spent({ agent: scoped.id }, 'total') - 1) < 0.01, 'the worst-case $1 reservation was accounted');
    const second = await post('/v1/chat/completions', key, { model: 'auto', max_tokens: 1000, messages: [{ role: 'user', content: 'second' }] });
    const text = await second.text();
    assert.equal(second.status, 429, text);
    assert.equal(JSON.parse(text).error.type, 'infinitykeys_budget');
    assert.equal(seen.length, 1, 'the second request never reached the provider');
  } finally {
    releaseResolve();
    await sleep(20);
  }
});

test('21e97beb38d4: SSE prelude buffering is bounded and does not hold unbounded comments before streaming', async () => {
  let wroteResolve; const wrote = new Promise(r => { wroteResolve = r; });
  let releaseResolve; const gate = new Promise(r => { releaseResolve = r; });
  const comments = Buffer.from((': ' + 'x'.repeat(1000) + '\n').repeat(300));
  handler = async (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(comments);
    wroteResolve();
    await gate;
    if (!res.destroyed) {
      res.write(`data: ${JSON.stringify({ model: 'wave-sse', choices: [{ delta: { content: 'after prelude' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    }
  };
  const responsePromise = post('/v1/chat/completions', uk, { model: 'auto', stream: true, messages: [] });
  try {
    await wrote;
    const res = await Promise.race([responsePromise, sleep(1500).then(() => 'timeout')]);
    assert.notEqual(res, 'timeout', 'response headers arrive once the prelude cap is reached, while the provider is still open');
    releaseResolve();
    const text = await res.text();
    assert.match(text, /"content":"after prelude"/);
    assert.match(text, /\[DONE\]/);
  } finally {
    releaseResolve();
    await responsePromise.catch(() => {});
  }
});

test('08374707a5f1: late SSE error events are sanitized for shared clients, raw and translated', async () => {
  const shared = vault.createScopedKey({ label: 'wave-late-sse', providers: ['openai'] }).key;
  handler = async (_req, res) => {
    const normal = `data: ${JSON.stringify({ model: 'gpt-4o', choices: [{ delta: { content: 'hello' } }] })}\n\n`;
    const error = `data: ${JSON.stringify({ error: { message: `owner leak ${OWNER_SECRET}` } })}\n\n`;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(normal);
    await sleep(5);
    res.write(error.slice(0, 12));
    await sleep(5);
    res.end(error.slice(12));
  };
  for (const [path, body] of [
    ['/v1/chat/completions', { model: 'auto', stream: true, messages: [] }],
    ['/anthropic/v1/messages', { model: 'auto', stream: true, max_tokens: 20, messages: [{ role: 'user', content: 'hi' }] }]
  ]) {
    const r = await post(path, shared, body);
    const text = await r.text();
    assert.equal(r.status, 200, `${path}: ${text.slice(0, 200)}`);
    assert.match(text, /hello/, path);
    assert.ok(!text.includes(OWNER_SECRET) && !text.includes('owner leak'), `${path}: provider error text leaked`);
    assert.match(text, /The provider could not complete the stream/, path);
  }
});

test('d5beb81f87b6: remote approval requests do not consume the local approval quota', () => {
  let t = 0;
  const limiter = createApprovalLimiter({ now: () => t, max: 4, windowMs: 1000, deniedCooloffMs: 100 });
  const remote = { action: 'set_chain', requester: 'Remote App', keyName: '' };
  const local = { action: 'read_secret', requester: 'an MCP agent', keyName: 'A' };
  for (let i = 0; i < 2; i++) {
    assert.equal(limiter.check(remote, { remote: true }), null);
    const slot = limiter.start({ remote: true });
    limiter.finish(remote, true, slot);
  }
  assert.match(limiter.check(remote, { remote: true }) ?? '', /too many/);
  for (let i = 0; i < 4; i++) {
    assert.equal(limiter.check(local), null, `local approval ${i + 1} still has its own quota`);
    const slot = limiter.start();
    limiter.finish(local, true, slot);
  }
  assert.match(limiter.check(local) ?? '', /too many/);
  t = 1500;
  assert.equal(limiter.check(remote, { remote: true }), null);
  assert.equal(limiter.check(local), null);
});
