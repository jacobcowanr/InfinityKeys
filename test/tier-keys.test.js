// Tier keys: a unique key locked to Free, Cheap or Paid. "auto" uses the tier's
// smart-routing alias and every candidate must carry a price label the tier allows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

let home, v, gw, base, upstream, seen = [];

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  upstream = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
    let model = null; try { model = JSON.parse(b).model; } catch {}
    seen.push({ path: q.url, model });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  }); });
  const port = await new Promise(r => upstream.listen(0, '127.0.0.1', () => r(upstream.address().port)));
  v = new Vault().init();
  const groq = v.addKey({ name: 'Groq fixture', provider: 'groq', secret: 'fixture-groq', baseUrl: `http://127.0.0.1:${port}/groq/v1` });
  const openai = v.addKey({ name: 'OpenAI fixture', provider: 'openai', secret: 'fixture-openai', baseUrl: `http://127.0.0.1:${port}/openai/v1` });
  const google = v.addKey({ name: 'Google fixture', provider: 'google', secret: 'fixture-google', baseUrl: `http://127.0.0.1:${port}/google/v1` });
  v.setChain([{ keyId: groq.id, model: 'llama-3.3-70b-versatile' }, { keyId: openai.id }, { keyId: google.id }]);
  gw = createGateway({ vault: v }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); upstream.close(); fs.rmSync(home, { recursive: true, force: true }); });

let n = 0;
const key = (o = {}) => v.createScopedKey({ label: `tier${++n}`, ...o }).key;
const chat = (k, model) => fetch(`${base}/v1/chat/completions`, {
  method: 'POST', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' },
  body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] })
});
const errorType = async r => (await r.json()).error?.type;

test('auto on a free key routes through ik:free', async () => {
  const k = key({ tier: 'free' });
  assert.equal(v.listScopedKeys().find(s => s.label === `tier${n}`).tier, 'free');
  seen = [];
  const r = await chat(k, 'auto');
  assert.equal(r.status, 200);
  assert.ok(seen.length >= 1 && seen.every(s => s.path.startsWith('/groq/')), JSON.stringify(seen));
});

test('auto on a paid key routes through ik:best', async () => {
  seen = [];
  const r = await chat(key({ tier: 'paid' }), 'auto');
  assert.equal(r.status, 200);
  assert.equal(seen.length, 1);
});

test('cheap key refuses a full-price model', async () => {
  seen = [];
  const r = await chat(key({ tier: 'cheap', providers: ['openai'] }), 'gpt-5');
  assert.equal(r.status, 403);
  assert.equal(await errorType(r), 'infinitykeys_tier');
  assert.equal(seen.length, 0);
});

test('cheap key refuses unpriced model', async () => {
  seen = [];
  const r = await chat(key({ tier: 'cheap', providers: ['openai'] }), 'brand-new-model-x');
  assert.equal(r.status, 403);
  assert.equal(await errorType(r), 'infinitykeys_tier');
  assert.equal(seen.length, 0);
});

test('zero override does not open a free key', async () => {
  v.updateSettings({ pricingOverrides: { 'gpt-5': { in: 0, out: 0 } } });
  try {
    seen = [];
    const r = await chat(key({ tier: 'free', providers: ['openai'] }), 'gpt-5');
    assert.equal(r.status, 403);
    assert.equal(await errorType(r), 'infinitykeys_tier');
    assert.equal(seen.length, 0);
  } finally { v.updateSettings({ pricingOverrides: {} }); }
});

test('paid key with budget still needs a price', async () => {
  const r = await chat(key({ tier: 'paid', providers: ['openai'], budgetUsd: 5 }), 'brand-new-model-x');
  assert.equal(r.status, 403);
  assert.equal(await errorType(r), 'infinitykeys_budget_unpriced');
});

test('untiered key unchanged', async () => {
  seen = [];
  const r = await chat(key({ providers: ['openai'] }), 'gpt-4.1-mini');
  assert.equal(r.status, 200);
  assert.equal(seen.length, 1);
});

test('bad tier rejected', () => {
  assert.throws(() => v.createScopedKey({ label: 'x', tier: 'gold' }), /tier must be free, cheap or paid/);
});

test('free key cannot reach a paid model on a free-tier provider', async () => {
  seen = [];
  const k = key({ tier: 'free', providers: ['google'] });
  const paid = await chat(k, 'gemini-2.5-pro');
  assert.equal(paid.status, 403);
  assert.equal(await errorType(paid), 'infinitykeys_tier');
  assert.equal(seen.length, 0);
  assert.equal((await chat(k, 'gemini-2.5-flash')).status, 200, "the provider's free default model is allowed");
});

test('cheap key cannot reach a model that only shares a cheap prefix', async () => {
  seen = [];
  const r = await chat(key({ tier: 'cheap', providers: ['openai'] }), 'gpt-4o-mini-search-preview');
  assert.equal(r.status, 403);
  assert.equal(await errorType(r), 'infinitykeys_tier');
  assert.equal(seen.length, 0);
});

// Strict Free: pinning a paid or unpriced model on a provider with a free tier does not make it free.
async function withChain(chain, run) {
  const before = v.read().chain.map(c => ({ keyId: c.keyId, model: c.model }));
  v.setChain(chain);
  try { await run(); } finally { v.setChain(before); }
}
const idOf = name => v.getKey(name).id;

for (const [what, model] of [['paid', 'gemini-2.5-pro'], ['unknown-price', 'brand-new-model-x']]) {
  test(`free key is refused a pinned ${what} model before anything is sent`, async () => {
    await withChain([{ keyId: idOf('Google fixture'), model }], async () => {
      seen = [];
      const k = key({ tier: 'free', providers: ['google'] });
      for (const asked of [model, 'auto']) {
        const r = await chat(k, asked);
        assert.equal(r.status, 403, asked);
        // "auto" finds nothing in ik:free for this key, so it is refused one step earlier.
        assert.equal(await errorType(r), asked === 'auto' ? 'infinitykeys_scope' : 'infinitykeys_tier', asked);
      }
      assert.equal(seen.length, 0, JSON.stringify(seen));
    });
  });
}

test('free key skips pinned paid models and keeps the order of the free ones', async () => {
  const google = idOf('Google fixture');
  await withChain([{ keyId: google, model: 'gemini-2.5-pro' }, { keyId: idOf('OpenAI fixture') }, { keyId: idOf('Groq fixture'), model: 'llama-3.3-70b-versatile' }], async () => {
    seen = [];
    const k = key({ tier: 'free', providers: ['google', 'openai', 'groq'] });
    assert.equal((await chat(k, 'some-request')).status, 200);
    assert.deepEqual(seen.map(s => s.model), ['llama-3.3-70b-versatile']);
    const listed = await (await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${k}` } })).json();
    assert.ok(listed.data.some(m => m.id === 'ik:free'));
  });
});

test('free key preview lists no pinned paid model', async () => {
  const { memberRoutes } = await import('../src/core/members.js');
  await withChain([{ keyId: idOf('Google fixture'), model: 'gemini-2.5-pro' }], async () => {
    const rows = memberRoutes(v.read(), { tier: 'free', providers: ['google'] });
    assert.ok(!rows.some(r => r.model === 'gemini-2.5-pro'), JSON.stringify(rows));
  });
});

// Strict Cheap: a pinned model is judged by its listed price; an unpriced one is denied.
for (const [what, model] of [['full-price', 'gemini-2.5-pro'], ['unpriced', 'brand-new-model-x']]) {
  test(`cheap key is refused a pinned ${what} model before anything is sent`, async () => {
    await withChain([{ keyId: idOf('Google fixture'), model }], async () => {
      seen = [];
      const k = key({ tier: 'cheap', providers: ['google'] });
      for (const asked of [model, 'auto']) {
        const r = await chat(k, asked);
        assert.equal(r.status, 403, asked);
        assert.match(await errorType(r), /^infinitykeys_(tier|scope)$/, asked);
      }
      assert.equal(seen.length, 0, JSON.stringify(seen));
    });
  });
}

test('cheap key still reaches a pinned model with a cheap listed price', async () => {
  await withChain([{ keyId: idOf('Google fixture'), model: 'gemini-2.5-flash-lite' }], async () => {
    seen = [];
    assert.equal((await chat(key({ tier: 'cheap', providers: ['google'] }), 'gemini-2.5-flash-lite')).status, 200);
    assert.deepEqual(seen.map(s => s.model), ['gemini-2.5-flash-lite']);
  });
});

test('cheap key skips a pinned full-price model and takes the next one it may use', async () => {
  await withChain([{ keyId: idOf('Google fixture'), model: 'gemini-2.5-pro' }, { keyId: idOf('Groq fixture'), model: 'llama-3.3-70b-versatile' }], async () => {
    seen = [];
    assert.equal((await chat(key({ tier: 'cheap', providers: ['google', 'groq'] }), 'some-request')).status, 200);
    assert.deepEqual(seen.map(s => s.model), ['llama-3.3-70b-versatile']);
  });
});

test('cheap key preview lists no pinned full-price or unpriced model', async () => {
  const { memberRoutes } = await import('../src/core/members.js');
  for (const model of ['gemini-2.5-pro', 'brand-new-model-x']) {
    await withChain([{ keyId: idOf('Google fixture'), model }], async () => {
      const rows = memberRoutes(v.read(), { tier: 'cheap', providers: ['google'] });
      assert.ok(!rows.some(r => r.model === model), JSON.stringify(rows));
    });
  }
});
