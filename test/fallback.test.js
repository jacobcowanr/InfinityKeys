// Universal-key fallback with a mocked fetch: every failure mode moves on to the next key,
// failed keys cool down, and they are retried once the cooldown ends. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let Vault, createGateway, parseResetMs, readRateLimit, sseStartsWithError;
let vault, gw, base, uk, clock = 1_000_000;
const behaviour = {};   // key secret -> () => Response | throw
const calls = [];

const jsonRes = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const sseRes = (chunks, { failFirst = false } = {}) => new Response(new ReadableStream({
  start(c) {
    if (failFirst) { c.error(new Error('socket hang up')); return; }
    for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
    c.close();
  }
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });

async function fakeFetch(url, init) {
  const secret = (init.headers.Authorization || '').replace('Bearer ', '') || init.headers['x-api-key'];
  calls.push(secret);
  const b = behaviour[secret];
  if (!b) return jsonRes(500, { error: 'no behaviour' });
  return b(url, init);
}

const ids = {};
function chainOf(...names) { vault.setChain(names.map(n => ({ keyId: ids[n], model: 'm' }))); }
const post = (body = { model: 'auto', messages: [{ role: 'user', content: 'hi' }] }, key = uk) => fetch(`${base}/v1/chat/completions`, {
  method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const reset = () => { calls.length = 0; for (const k of vault.read().keys) vault.setStatus(k.id, { state: 'unchecked' }); };

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway, parseResetMs, readRateLimit, sseStartsWithError } = await import('../src/core/gateway.js'));
  vault = new Vault().init();
  for (const n of ['k401', 'k402', 'k429', 'k500', 'knet', 'kgood', 'kgood2', 'kstream', 'kerrstream', 'kreq']) {
    ids[n] = vault.addKey({ name: n, provider: 'custom', secret: `fake-${n}-0000000000`, baseUrl: 'https://fake.example/v1' }).id;
  }
  behaviour['fake-k401-0000000000'] = () => jsonRes(401, { error: 'bad key' });
  behaviour['fake-k402-0000000000'] = () => jsonRes(402, { error: 'no credits' });
  behaviour['fake-k429-0000000000'] = () => jsonRes(429, { error: 'slow down' }, { 'retry-after': '20' });
  behaviour['fake-k500-0000000000'] = () => jsonRes(503, { error: 'down' });
  behaviour['fake-knet-0000000000'] = () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); };
  behaviour['fake-kgood-0000000000'] = () => jsonRes(200, { id: 'ok', usage: { prompt_tokens: 1, completion_tokens: 1 } });
  behaviour['fake-kgood2-0000000000'] = () => jsonRes(200, { id: 'ok2' });
  behaviour['fake-kstream-0000000000'] = () => sseRes([], { failFirst: true });
  behaviour['fake-kerrstream-0000000000'] = () => sseRes(['event: error\ndata: {"error":{"message":"overloaded"}}\n\n']);
  behaviour['fake-kreq-0000000000'] = () => jsonRes(400, { error: 'unknown model' });
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault, fetchImpl: fakeFetch, now: () => clock });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(() => gw.stop());

for (const [name, status] of [['k401', 401], ['k402', 402], ['k429', 429], ['k500', 503], ['knet', 'network error']]) {
  test(`falls back past a key that fails with ${status}`, async () => {
    reset(); clock += 3_600_000;
    chainOf(name, 'kgood');
    const r = await post();
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood');
    assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
    assert.deepEqual(calls, [`fake-${name}-0000000000`, 'fake-kgood-0000000000']);
    await r.text();
  });
}

test('401 marks the key invalid and 402 marks it out of credits', async () => {
  reset(); clock += 3_600_000; chainOf('k401', 'k402', 'kgood');
  const r = await post(); await r.text();
  const st = Object.fromEntries(vault.listKeys().map(k => [k.name, k.status.state]));
  assert.equal(st.k401, 'invalid'); assert.equal(st.k402, 'no_credits');
});

test('cooled-down keys are skipped, then retried after the cooldown ends', async () => {
  reset(); clock += 3_600_000;   // clear earlier cooldowns
  chainOf('k429', 'kgood');
  let r = await post(); await r.text();
  assert.deepEqual(calls, ['fake-k429-0000000000', 'fake-kgood-0000000000']);
  calls.length = 0;
  r = await post(); await r.text();
  assert.deepEqual(calls, ['fake-kgood-0000000000'], 'rate-limited key waits out its 20 s retry-after');
  clock += 21_000;
  calls.length = 0;
  r = await post(); await r.text();
  assert.deepEqual(calls, ['fake-k429-0000000000', 'fake-kgood-0000000000'], 'retried once the cooldown is over');

  // 5xx / network errors cool down for 15 s
  reset(); clock += 3_600_000; chainOf('k500', 'knet', 'kgood');
  r = await post(); await r.text();
  calls.length = 0;
  r = await post(); await r.text();
  assert.deepEqual(calls, ['fake-kgood-0000000000']);
  clock += 16_000; calls.length = 0;
  r = await post(); await r.text();
  assert.deepEqual(calls, ['fake-k500-0000000000', 'fake-knet-0000000000', 'fake-kgood-0000000000']);
});

test('a cooled-down key is still used as a last resort', async () => {
  reset(); clock += 3_600_000; chainOf('k500', 'kgood');
  behaviour['fake-kgood-0000000000'] = () => jsonRes(503, { error: 'down too' });
  let r = await post(); await r.text();
  assert.equal(r.status, 503);
  behaviour['fake-kgood-0000000000'] = () => jsonRes(200, { id: 'ok' });
  calls.length = 0;
  r = await post(); await r.text();
  assert.equal(r.status, 200, 'both cooling: still tries them rather than failing');
});

test('streaming: a stream that dies before the first byte falls back', async () => {
  reset(); clock += 3_600_000; chainOf('kstream', 'kgood');
  behaviour['fake-kgood-0000000000'] = () => sseRes(['data: {"choices":[]}\n\n', 'data: [DONE]\n\n']);
  const r = await post({ model: 'auto', stream: true, messages: [] });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood');
  assert.match(await r.text(), /\[DONE\]/);
  behaviour['fake-kgood-0000000000'] = () => jsonRes(200, { id: 'ok' });
});

test('streaming: a 200 stream that opens with an error event falls back', async () => {
  reset(); clock += 3_600_000; chainOf('kerrstream', 'kgood2');
  behaviour['fake-kgood2-0000000000'] = () => sseRes(['data: {"ok":true}\n\n', 'data: [DONE]\n\n']);
  const r = await post({ model: 'auto', stream: true, messages: [] });
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood2');
  assert.match(await r.text(), /"ok":true/);
  behaviour['fake-kgood2-0000000000'] = () => jsonRes(200, { id: 'ok2' });
});

test('a 400 the key can\'t take tries the next key without cooling the first', async () => {
  reset(); clock += 3_600_000; chainOf('kreq', 'kgood');
  behaviour['fake-kreq-0000000000'] = () => jsonRes(400, { error: 'messages: at least one message is required' });
  let r = await post(); await r.text();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood');
  calls.length = 0;
  r = await post(); await r.text();
  assert.equal(calls[0], 'fake-kreq-0000000000', 'no cooldown for a request error');
  behaviour['fake-kreq-0000000000'] = () => jsonRes(400, { error: 'unknown model' });
});

test('a 400 about the model locks out only that key + model; the key stays healthy', async () => {
  reset(); clock += 3_600_000; chainOf('kreq', 'kgood');
  let r = await post(); await r.text();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood');
  calls.length = 0;
  r = await post(); await r.text();
  assert.equal(calls[0], 'fake-kgood-0000000000', 'kreq + this model now goes last');
  assert.notEqual(vault.read().keys.find(k => k.name === 'kreq').status?.state, 'invalid');
});

test('every key failing returns the last provider error with the attempt count', async () => {
  reset(); clock += 3_600_000; chainOf('k401', 'k500');
  const r = await post();
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
});

test('/v1/responses goes to a chat key as Chat Completions; its own error is relayed; stored responses fail clearly', async () => {
  reset(); clock += 3_600_000; chainOf('kgood');
  let url = '';
  behaviour['fake-kgood-0000000000'] = (u) => { url = u; return jsonRes(404, { error: { message: 'model m not found' } }); };
  const send = (body) => fetch(`${base}/v1/responses`, { method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'content-type': 'application/json' }, body });
  let r = await send('{"model":"auto","input":"hi"}');
  assert.match(url, /\/chat\/completions$/, 'translated, not forwarded to /responses');
  assert.equal(r.status, 404);
  assert.match((await r.json()).error.message, /model m not found/, "the provider's own error, not a stale hint");
  reset(); clock += 3_600_000;
  r = await send('{"model":"auto","input":"hi","previous_response_id":"resp_1"}');
  assert.equal(r.status, 502);
  assert.match((await r.json()).error.message, /previous_response_id/);
  assert.equal(calls.length, 0, 'nothing sent to a key that cannot answer it');
  behaviour['fake-kgood-0000000000'] = () => jsonRes(200, { id: 'ok' });
});

test('load spreading: rate-limit headers steer requests to keys with room', async () => {
  reset(); clock += 3_600_000; chainOf('kgood', 'kgood2');
  behaviour['fake-kgood-0000000000'] = () => jsonRes(200, { id: 'ok' }, { 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-limit-requests': '30', 'x-ratelimit-reset-requests': '30s' });
  let r = await post(); await r.text();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood', 'served, but now known to be out of requests');
  calls.length = 0;
  r = await post(); await r.text();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood2', 'skips the exhausted key before it returns 429');
  clock += 31_000; calls.length = 0;
  behaviour['fake-kgood-0000000000'] = () => jsonRes(200, { id: 'ok' }, { 'x-ratelimit-remaining-requests': '2', 'x-ratelimit-limit-requests': '100' });
  behaviour['fake-kgood2-0000000000'] = () => jsonRes(200, { id: 'ok2' }, { 'x-ratelimit-remaining-requests': '90', 'x-ratelimit-limit-requests': '100' });
  r = await post(); await r.text();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood', 'back after the reset');
  r = await post(); await r.text();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood2', 'a key under 5% left drops behind one with room');
  vault.updateSettings({ gateway: { spreadLoad: true } });
  behaviour['fake-kgood-0000000000'] = () => jsonRes(200, { id: 'ok' }, { 'x-ratelimit-remaining-requests': '40', 'x-ratelimit-limit-requests': '100' });
  r = await post(); await r.text();   // kgood2 has 90% left, kgood 2% → kgood2
  assert.equal(r.headers.get('x-infinitykeys-key'), 'kgood2');
  vault.updateSettings({ gateway: { spreadLoad: false } });
});

test('rate-limit header parsing', () => {
  assert.equal(parseResetMs('6m0s', 0), 360_000);
  assert.equal(parseResetMs('1.5s', 0), 1500);
  assert.equal(parseResetMs('250ms', 0), 250);
  assert.equal(parseResetMs('30', 0), 30_000);
  assert.equal(parseResetMs(new Date(10_000).toISOString(), 0), 10_000);
  const h = new Headers({ 'anthropic-ratelimit-requests-remaining': '5', 'anthropic-ratelimit-requests-limit': '50' });
  assert.deepEqual({ ...readRateLimit(h, 0), seenAt: 0 }, { remaining: 5, limit: 50, resetAt: null, seenAt: 0 });
  assert.equal(readRateLimit(new Headers(), 0), null);
  assert.ok(sseStartsWithError('event: error\ndata: {}'));
  assert.ok(sseStartsWithError('data: {"error":{"message":"x"}}'));
  assert.ok(!sseStartsWithError('data: {"choices":[]}'));
  assert.ok(!sseStartsWithError('event: message_start\ndata: {"type":"message_start"}'));
});
