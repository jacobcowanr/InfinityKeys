// Analytics: response-time percentiles per provider and money saved by the cache and free tiers. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

let home, usage, listPriceCost;
before(async () => {
  home = tempHome();
  usage = await import('../src/core/usage.js');
  ({ listPriceCost } = await import('../src/core/pricing.js'));
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('percentiles come from a histogram, interpolated inside the bucket', () => {
  const { percentile, LATENCY_BOUNDS } = usage;
  const h = new Array(LATENCY_BOUNDS.length + 1).fill(0);
  assert.equal(percentile(h, 0.95), null, 'empty');
  h[LATENCY_BOUNDS.indexOf(500)] = 90;   // 90 answers in 300-500 ms
  h[LATENCY_BOUNDS.indexOf(3000)] = 10;  // 10 answers in 2-3 s
  assert.ok(percentile(h, 0.5) > 300 && percentile(h, 0.5) <= 500);
  assert.ok(percentile(h, 0.95) > 2000 && percentile(h, 0.95) <= 3000, 'the slow tail decides p95');
  h.fill(0); h[LATENCY_BOUNDS.length] = 1;
  assert.equal(percentile(h, 0.95), LATENCY_BOUNDS.at(-1), 'slower than the last bound: reported as at least that');
});

test('the ledger keeps per-provider times across days; failures and cache hits are not timed', () => {
  const { recordUsage, usageSummary } = usage;
  const at = (d) => `2026-11-${d}T12:00:00`;
  for (let i = 0; i < 18; i++) recordUsage({ at: at(10), provider: 'groq', model: 'llama-3.3-70b', ok: true, tokensIn: 10, tokensOut: 5, cost: 0, firstByteMs: 150, totalMs: 400 });
  for (let i = 0; i < 2; i++) recordUsage({ at: at(11), provider: 'groq', model: 'llama-3.3-70b', ok: true, cost: 0, firstByteMs: 2500, totalMs: 9000 });
  recordUsage({ at: at(11), provider: 'openai', model: 'gpt-4o', ok: true, cost: 0.01, firstByteMs: 700, totalMs: 1200 });
  recordUsage({ at: at(11), provider: 'openai', model: 'gpt-4o', ok: false, firstByteMs: 5, totalMs: 5 });
  recordUsage({ at: at(11), provider: 'openai', model: 'gpt-4o', ok: true, cached: true, cost: 0, savedCache: 0.01, firstByteMs: 1, totalMs: 1 });
  recordUsage({ at: at(11), provider: 'groq', model: 'llama-3.3-70b', ok: true, cost: 0, savedFree: 0.002 });
  const m = usageSummary('2026-11');
  assert.deepEqual(m.speed.map(r => [r.provider, r.measured]), [['groq', 20], ['openai', 1]], 'busiest first; failed and cached not timed');
  const g = m.speed[0];
  assert.ok(g.firstByteMs.p50 > 100 && g.firstByteMs.p50 <= 200);
  assert.ok(g.firstByteMs.p95 > 2000 && g.firstByteMs.p95 <= 3000, 'the 10% slow answers decide p95');
  assert.ok(g.totalMs.p95 > 400);
  assert.deepEqual(m.saved, { cache: 0.01, freeTier: 0.002, total: 0.012 });
  assert.equal(usageSummary('2026-11-10').speed[0].measured, 18, 'one day');
  assert.deepEqual(usageSummary('2026-10').speed, []);
});

test('a ledger written before analytics still summarizes', () => {
  const { usageSummary } = usage;
  const old = { days: { '2026-01-02': { total: { requests: 2, tokensIn: 1, tokensOut: 1, cost: 0.5, unpriced: 0, cached: 0, errors: 0 }, byKey: {}, byProvider: {}, byModel: {}, byAgent: {} } }, totals: { byAgent: {} } };
  const s = usageSummary('all', { ledger: old });
  assert.equal(s.total.cost, 0.5); assert.deepEqual(s.saved, { cache: 0, freeTier: 0, total: 0 }); assert.deepEqual(s.speed, []);
});

test('free-tier savings use the same model\'s list price, and claim nothing when there is none', () => {
  assert.equal(listPriceCost({ model: 'llama-3.3-70b-versatile', tokensIn: 1e6, tokensOut: 0 }) > 0, true);
  assert.equal(listPriceCost({ model: 'meta-llama/llama-3.3-70b-instruct:free', tokensIn: 1e6 }), listPriceCost({ model: 'llama-3.3-70b', tokensIn: 1e6 }));
  assert.equal(listPriceCost({ model: 'some-free-only-model', tokensIn: 1e6 }), null);
  assert.equal(listPriceCost({ model: 'openrouter/free', tokensIn: 1e6 }), null);
  assert.equal(listPriceCost({ model: '', tokensIn: 1e6 }), null);
});

// ---- Through the gateway ----

test('gateway: timed answers, free-tier savings and cache savings land in the usage summary', async () => {
  const { Vault } = await import('../src/core/vault.js');
  const { usageSummary } = usage;
  const mock = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
    const body = JSON.parse(b || '{}');
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: body.model, choices: [{ message: { role: 'assistant', content: 'ok' } }], usage: { prompt_tokens: 1000, completion_tokens: 1000 } }));
    }, 30);
  }); });
  const port = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  const v = new Vault().init();
  const free = v.addKey({ name: 'free', provider: 'groq', secret: 'test-fake-analytics-groq-000000000', baseUrl: `http://127.0.0.1:${port}/v1` });
  const paid = v.addKey({ name: 'paid', provider: 'openai', secret: 'test-fake-analytics-oai-0000000000', baseUrl: `http://127.0.0.1:${port}/v1` });
  v.updateSettings({ cache: { enabled: true, ttlSeconds: 3600, maxMb: 5 } });
  const { createGateway } = await import('../src/core/gateway.js');
  const gw = createGateway({ vault: v });
  const base = `http://127.0.0.1:${await gw.start(0)}`;
  const chat = async (keyId, model) => {
    v.setChain([{ keyId, model }]);
    const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${v.getSettings().universalKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: `hi ${model}` }] }) });
    await r.text(); return r;
  };
  try {
    const before = usageSummary('today');
    await chat(free.id, 'llama-3.3-70b-versatile');
    assert.equal((await chat(paid.id, 'gpt-4o')).headers.get('x-infinitykeys-cache'), 'miss');
    assert.equal((await chat(paid.id, 'gpt-4o')).headers.get('x-infinitykeys-cache'), 'hit');
    const now = usageSummary('today');
    const groq = now.speed.find(r => r.provider === 'groq');
    assert.ok(groq && groq.firstByteMs.p50 >= 30, 'the provider took ~30 ms before answering');
    assert.ok(groq.totalMs.p50 >= groq.firstByteMs.p50 - 1);
    const gpt = 1000 * 2.5 / 1e6 + 1000 * 10 / 1e6;   // gpt-4o list price, per data/pricing.json
    assert.ok(Math.abs(now.saved.cache - before.saved.cache - gpt) < 0.005, 'the cache hit saved what gpt-4o would have cost');
    assert.ok(now.saved.freeTier - before.saved.freeTier > 0, 'the free Groq answer saved the Llama list price');
    assert.equal(now.speed.find(r => r.provider === 'openai').measured - (before.speed.find(r => r.provider === 'openai')?.measured || 0), 1, 'the cache hit is not timed');
  } finally { await gw.stop(); mock.closeAllConnections(); mock.close(); }
});

test('today\'s totals stay numbers when an older version wrote the first half of the day', async () => {
  const { recordUsage, usageSummary, localDay } = usage; const { usageFile } = await import('../src/core/paths.js');
  const old = { requests: 2, tokensIn: 10, tokensOut: 1, cost: 0.5, unpriced: 0, cached: 0, errors: 0 };
  fs.writeFileSync(usageFile(), JSON.stringify({ days: { [localDay()]: { total: { ...old }, byKey: { k: { ...old } }, byProvider: { openai: { ...old } }, byModel: {}, byAgent: { master: { ...old } } } }, totals: { byAgent: { master: { ...old } } } }));
  const switched = { keyId: 'k', provider: 'openai', model: 'm', ok: true, tokensIn: 100, tokensOut: 1, cost: 0.1, promptCacheRead: 20 };
  recordUsage({ ...switched, switched: 'failover', rebuiltTokens: 60, rebuildCost: 0.01 });
  const after = recordUsage({ ...switched, switched: 'route', rebuiltTokens: 60, rebuildCost: null });   // tokens known, price not
  const s = usageSummary('today');
  for (const b of [s.total, s.byKey.k, s.byProvider.openai, s.byAgent.master, after.totals.byAgent.master]) for (const [k, v] of Object.entries(b)) assert.ok(Number.isFinite(v), `${k} is ${v}`);
  assert.deepEqual(s.switches, { count: 2, tokens: 120, cost: 0.01, unknown: 1 }); assert.equal(s.total.promptCacheRead, 40);
  assert.deepEqual(usageSummary('2020-01-01').switches, { count: 0, tokens: 0, cost: 0, unknown: 0 });
});
