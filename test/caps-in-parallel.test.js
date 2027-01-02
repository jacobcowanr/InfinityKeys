// The daily and monthly caps also hold when many requests run at once, without refusing work that fits.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome, mockServer } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway } = await import('../src/core/gateway.js');
const { spent, forgetUsage } = await import('../src/core/usage.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let out = 100_000, delay = 100, now = 0, most = 0, asked = 0;
const up = await mockServer(async (_q, b) => { asked++; most = Math.max(most, ++now); await sleep(delay); now--; return { body: { model: JSON.parse(b).model, choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 10, completion_tokens: out } } }; });
const vault = new Vault().init();
const add = name => vault.addKey({ name, provider: 'custom', secret: `fake-${name}-000000000000`, baseUrl: up.url }).id;
const A = add('A'), B = add('B');
const gw = createGateway({ vault, capWaitMs: 1500 }); const base = `http://127.0.0.1:${await gw.start(0)}`;
after(async () => { await gw.stop(); await up.close(); });
beforeEach(() => { forgetUsage(); out = 100_000; delay = 100; now = most = asked = 0; });
const set = (caps, chain = [{ keyId: A, model: 'my-model' }]) => { vault.setChain(chain); vault.updateSettings({ pricingOverrides: { 'my-model': { in: 10, out: 10 }, 'gift': { in: 0, out: 0 } }, caps: { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: 'block', perKey: {}, ...caps } }); };
const ask = (more = { max_tokens: 100_000 }, signal) => fetch(`${base}/v1/chat/completions`, { method: 'POST', signal, headers: { Authorization: `Bearer ${vault.getSettings().universalKey}` }, body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }], ...more }) }).then(async r => ({ status: r.status, wait: r.headers.get('retry-after'), text: await r.text() }));
const many = (n, more) => Promise.all(Array.from({ length: n }, () => ask(more)));
const count = (list, status) => list.filter(r => r.status === status).length;

for (const period of ['dailyUsd', 'monthlyUsd']) test(`${period}: 20 requests of $1 at once stop at a $3 cap`, async () => {
  set({ [period]: 3 });
  const r = await many(20);
  assert.ok(spent({}, 'today') <= 3.01, `$${spent({}, 'today')}`);
  assert.equal(count(r, 200), 3); assert.equal(count(r, 429), 17);
});

test('near the cap requests wait for each other instead of failing, as long as there is money left', async () => {
  set({ dailyUsd: 3 }); out = 10_000;                       // may cost $1, really costs $0.10
  const r = await many(10);
  assert.equal(count(r, 200), 10); assert.ok(most <= 3, `${most} at once`);
});

test('far from the cap nothing waits, with or without an output limit', async () => {
  set({ dailyUsd: 50 }); out = 10; await many(10); assert.equal(most, 10);
  most = 0; await many(10, {}); assert.equal(most, 10);
});

test('a request that waited too long is told when to come back', async () => {
  set({ dailyUsd: 1 }); delay = 2500; out = 10;
  const first = ask(); await sleep(50); const second = await ask();
  assert.equal(second.status, 429); assert.match(second.text, /infinitykeys_cap_busy/); assert.ok(Number(second.wait) > 0);
  assert.equal((await first).status, 200);
});

test('with the other setting, a free model takes over when the cap is used up', async () => {
  set({ dailyUsd: 1, action: 'fallback' }, [{ keyId: A, model: 'my-model' }, { keyId: B, model: 'gift' }]);
  const r = await many(6);
  assert.equal(count(r, 200), 6); assert.ok(spent({}, 'today') <= 1.01);
});

test('a cap on one key holds too; the next key takes the rest', async () => {
  set({ perKey: { [A]: { dailyUsd: 2, monthlyUsd: 0 } } }, [{ keyId: A, model: 'my-model' }, { keyId: B, model: 'my-model' }]);
  const r = await many(8);
  assert.equal(count(r, 200), 8); assert.ok(spent({ keyId: A }, 'today') <= 2.01, `$${spent({ keyId: A }, 'today')}`);
});

test('a client that leaves while it waits is not sent on', async () => {
  set({ dailyUsd: 1 }); delay = 400; out = 10;
  const first = ask(); await sleep(50);
  const stop = new AbortController(); const gone = ask(undefined, stop.signal).catch(() => 'left'); await sleep(50); stop.abort();
  assert.equal(await gone, 'left'); await first; await sleep(200);
  assert.equal(asked, 1);
});
