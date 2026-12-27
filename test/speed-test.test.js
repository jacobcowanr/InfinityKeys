// The consented response speed test: nothing is sent before a yes, never twice, never to something else. Fake keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome, mockServer } from './helpers.js';
import { readSamples } from '../src/core/performance.js';
import { createSpeedTests, priceKind, SPEED_REQUESTS, SPEED_MAX_TOKENS } from '../src/core/speed-test.js';
import { Vault } from '../src/core/vault.js';
import { createGateway } from '../src/core/gateway.js';

const sse = (o) => `data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`;
const pieces = (n) => Array.from({ length: n }, () => sse({ choices: [{ delta: { content: 'word ' } }] }));
const stream = (parts) => ({ headers: { 'content-type': 'text/event-stream' }, stream: parts });
const good = () => stream([...pieces(40), sse({ choices: [], usage: { prompt_tokens: 9, completion_tokens: 80 } }), sse('[DONE]')]);

async function setup(handler) {
  tempHome();
  const upstream = await mockServer(handler); const vault = new Vault().init();
  const add = (name) => { const k = vault.addKey({ name, provider: 'custom', secret: `sk-fake-${name}-0000000`, baseUrl: `${upstream.url}/v1?token=QUERYSECRET` }); vault.setStatus(k.id, { state: 'valid' }); return k.id; };
  const id = add('one');
  vault.updateSettings({ pricingOverrides: { 'free-m': { in: 0, out: 0 }, 'paid-m': { in: 1, out: 10 } } });
  const gw = createGateway({ vault }); await gw.start(0);
  const box = { profile: 'default', told: 0 };
  const tests = createSpeedTests({ vault: () => vault, gateway: () => gw, profile: () => box.profile, changed: () => { box.told++; } });
  const go = async (model = 'free-m') => { tests.start(tests.review({ keyId: id, model }).consent); await tests.finished(id, model); return tests.status(id).find(x => x.model === model); };
  return { upstream, vault, gw, tests, id, box, go, samples: () => readSamples(vault.read().keys), close: async () => { await gw.stop(); await upstream.close(); } };
}

test('review shows where, what and how much, sends nothing, and never shows the key', async () => {
  const t = await setup(good);
  try {
    const r = t.tests.review({ keyId: t.id, model: 'paid-m' });
    assert.equal(r.destination, t.upstream.url); assert.equal(r.requests, SPEED_REQUESTS); assert.equal(r.maxTokens, SPEED_MAX_TOKENS); assert.equal(r.priceKind, 'paid'); assert.ok(r.maxUsd > 0);
    assert.doesNotMatch(JSON.stringify(r), /sk-|QUERYSECRET/);
    assert.equal(t.tests.review({ keyId: t.id, model: 'mystery' }).priceKind, 'unknown');
    await new Promise(x => setTimeout(x, 50)); assert.equal(t.upstream.seen.length, 0);
    assert.throws(() => t.tests.start('made-up'), /Review/); assert.equal(t.upstream.seen.length, 0);
    assert.throws(() => t.tests.review({ keyId: t.id, model: '' }), /model/);
  } finally { await t.close(); }
});
test('free-only takes a verified zero price and nothing else', async () => {
  const t = await setup(good);
  try {
    assert.equal(t.tests.review({ keyId: t.id, model: 'free-m', freeOnly: true }).priceKind, 'free');
    for (const model of ['paid-m', 'mystery']) assert.throws(() => t.tests.review({ keyId: t.id, model, freeOnly: true }), /zero price/);
    assert.equal(priceKind({ in: 0, out: 0, source: 'free tier' }), 'allowance');
    const { consent } = t.tests.review({ keyId: t.id, model: 'free-m', freeOnly: true });
    t.vault.updateSettings({ pricingOverrides: { 'free-m': { in: 1, out: 1 } } });
    assert.throws(() => t.tests.start(consent), /zero price/); assert.equal(t.upstream.seen.length, 0);
  } finally { await t.close(); }
});
test('a yes runs exactly the agreed requests, once, and keeps them apart from normal traffic', async () => {
  const t = await setup(good);
  try {
    const { consent } = t.tests.review({ keyId: t.id, model: 'free-m' });
    t.tests.start(consent);
    assert.throws(() => t.tests.start(consent), /Review/); assert.throws(() => t.tests.review({ keyId: t.id, model: 'free-m' }), /already/);
    await t.tests.finished(t.id, 'free-m');
    assert.deepEqual(t.tests.status(t.id), [{ model: 'free-m', state: 'completed', done: 3, total: 3, reason: '' }]);
    assert.equal(t.upstream.seen.length, SPEED_REQUESTS); assert.ok(t.box.told >= SPEED_REQUESTS);
    for (const r of t.upstream.seen) { const b = JSON.parse(r.body); assert.equal(b.model, 'free-m'); assert.equal(b.max_tokens, SPEED_MAX_TOKENS); assert.equal(b.stream, true); }
    assert.deepEqual(t.samples().map(s => [s.s, s.o]), Array(3).fill(['benchmark', 'success']));
  } finally { await t.close(); }
});
test('a rate limit or an error stops the test at once: no second try, no other key, no change to routing', async () => {
  let status = 429; const t = await setup(() => ({ status, body: { error: { message: 'sk-provider-words' } } }));
  try {
    t.vault.setChain([{ keyId: t.id, model: 'free-m' }]); const before = JSON.stringify(t.vault.read().chain);
    assert.equal((await t.go()).state, 'rate_limited'); assert.equal(t.upstream.seen.length, 1);
    status = 500; const r = await t.go(); assert.equal(r.state, 'failed'); assert.equal(t.upstream.seen.length, 2);
    assert.doesNotMatch(JSON.stringify([r, t.samples()]), /sk-|provider-words/);
    assert.equal(JSON.stringify(t.vault.read().chain), before); assert.equal(t.vault.getKey(t.id).status.state, 'valid');
  } finally { await t.close(); }
});
test('an answer without a stream or a token count is partly measured', async () => {
  let reply = () => ({ body: { choices: [{ message: { content: 'hi' } }] } }); const t = await setup((...a) => reply(...a));
  try {
    assert.equal((await t.go()).state, 'partial');
    reply = () => stream([...pieces(5), sse('[DONE]')]); assert.equal((await t.go()).state, 'partial');
  } finally { await t.close(); }
});
test('cancelling stops it; a key swapped, deleted or repriced halfway is not asked again', async () => {
  let hold = () => {}; const t = await setup(async () => { await hold(); return good(); });
  try {
    hold = () => new Promise(r => setTimeout(r, 150));
    t.tests.start(t.tests.review({ keyId: t.id, model: 'free-m' }).consent); await new Promise(r => setTimeout(r, 40));
    t.tests.cancel(t.id, 'free-m'); await t.tests.finished(t.id, 'free-m');
    assert.equal(t.tests.status(t.id)[0].state, 'cancelled'); assert.equal(t.upstream.seen.length, 1);
    assert.deepEqual(t.samples().map(s => s.o), ['cancelled']);
    hold = () => { t.vault.updateKey(t.id, { secret: 'sk-fake-replaced-000000' }); };
    const r = await t.go(); assert.equal(t.upstream.seen.length, 2); assert.equal(r.reason, 'changed');
    assert.deepEqual(t.samples(), [], 'the old secret\'s time is not credited to the new one');
  } finally { await t.close(); }
});
test('locking or switching profile forgets the test and throws away what was on its way', async () => {
  const t = await setup(async () => { await new Promise(r => setTimeout(r, 120)); return good(); });
  try {
    const kept = t.tests.review({ keyId: t.id, model: 'paid-m' }).consent;
    t.tests.start(t.tests.review({ keyId: t.id, model: 'free-m' }).consent); const end = t.tests.finished(t.id, 'free-m');
    await new Promise(r => setTimeout(r, 40)); t.tests.stopAll(); await end;
    assert.deepEqual(t.tests.status(t.id), []); assert.deepEqual(t.samples(), []); assert.equal(t.upstream.seen.length, 1);
    assert.throws(() => t.tests.start(kept), /Review/, 'an earlier yes does not survive the lock');
    t.box.profile = 'other'; assert.deepEqual(t.tests.status(t.id), []);
  } finally { await t.close(); }
});
test('an unchecked or stopped key and a stopped gateway are refused without a request', async () => {
  const t = await setup(good);
  try {
    t.vault.setStatus(t.id, { state: 'unchecked' }); assert.throws(() => t.tests.review({ keyId: t.id, model: 'free-m' }), /Check this key/);
    t.vault.setStatus(t.id, { state: 'valid' }); const { consent } = t.tests.review({ keyId: t.id, model: 'free-m' }); await t.gw.stop();
    t.tests.start(consent); await t.tests.finished(t.id, 'free-m'); assert.equal(t.tests.status(t.id)[0].state, 'unavailable'); assert.equal(t.upstream.seen.length, 0);
  } finally { await t.close(); }
});
