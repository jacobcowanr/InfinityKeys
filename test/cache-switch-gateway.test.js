// Prompt cache accounting in the gateway: cached tokens at cache rates, and what changing provider cost. Fake keys only.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome, mockServer } from './helpers.js';

const PRICES = { 'openai gpt-a': { in: 2, out: 8, cacheRead: 0.2 }, 'deepseek ds-b': { in: 1, out: 4, cacheRead: 0.1 } };
let home, usage, audit, paths, vault, gw, base, uk, a, b, useCatalog, createGateway;
let skew = 0;           // moves the gateway's clock past the rest a failed key gets
let answerA, answerB;   // usage each provider reports next, or an error status
const ids = {};

const provider = pick => mockServer((req, body) => {
  const q = JSON.parse(body || '{}'), u = pick();
  if (typeof u === 'number') return { status: u, body: { error: { message: 'down' } } };
  if (!q.stream) return { body: { id: 'x', model: q.model, choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: u } };
  return { headers: { 'Content-Type': 'text/event-stream' }, stream: [
    `data: ${JSON.stringify({ model: q.model, choices: [{ delta: { content: 'ok' } }] })}\n\n`, `data: ${JSON.stringify({ choices: [], usage: u })}\n\n`, 'data: [DONE]\n\n'] };
});

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  ({ createGateway } = await import('../src/core/gateway.js'));
  ({ useCatalog } = await import('../src/core/pricing.js'));
  usage = await import('../src/core/usage.js'); audit = await import('../src/core/audit.js'); paths = await import('../src/core/paths.js');
  useCatalog({ price: (p, m) => (PRICES[`${p} ${m}`] ? { ...PRICES[`${p} ${m}`], source: 'catalog list price' } : null) });
  a = await provider(() => answerA); b = await provider(() => answerB);
  vault = new Vault().init();
  ids.a = vault.addKey({ name: 'key-a', provider: 'openai', secret: 'sk-fake-aaaa-000000000000', baseUrl: a.url }).id;
  ids.b = vault.addKey({ name: 'key-b', provider: 'deepseek', secret: 'sk-fake-bbbb-000000000000', baseUrl: b.url }).id;
  vault.setChain([{ keyId: ids.a, model: 'gpt-a' }, { keyId: ids.b, model: 'ds-b' }]);
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault, now: () => Date.now() + skew });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { useCatalog(null); await gw.stop(); await a.close(); await b.close(); fs.rmSync(home, { recursive: true, force: true }); });
beforeEach(() => { skew += 3_600_000; for (const f of [paths.usageFile(), paths.auditFile()]) fs.rmSync(f, { force: true }); });

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${x} is not ${y}`);
const tokens = (prompt, cached) => ({ prompt_tokens: prompt, completion_tokens: 0, ...(cached == null ? {} : { prompt_tokens_details: { cached_tokens: cached } }) });
let chat = 0;
/** One chat: ask(n) sends the conversation as it stands after n messages. */
function conversation({ stream = false, headers = {}, opening = `chat ${++chat}` } = {}) {
  return async (n, extra = {}) => {
    const messages = Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: i ? `message ${i}` : opening }));
    const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ model: 'auto', messages, stream, ...extra }) });
    assert.equal(r.status, 200); await r.text();
    return audit.searchAudit({ event: 'request', limit: 1 })[0];
  };
}

test('cached prompt tokens are billed at the cache rate', async () => {
  answerA = tokens(100_000, 90_000);
  const e = await conversation()(1);
  near(e.cost, (10_000 * 2 + 90_000 * 0.2) / 1e6);
  near(usage.usageSummary('today').byKey[ids.a].cost, 0.038);
});

for (const stream of [false, true]) test(`a failover logs what it cost to read the prompt again (${stream ? 'stream' : 'JSON'})`, async () => {
  const say = conversation({ stream, opening: `OPENING-PROMPT-MARKER ${stream}`, headers: { 'x-session-affinity': 'SESSION-ID-MARKER' } });
  answerA = tokens(82_000, 80_000); const first = await say(1);
  assert.equal(first.promptCacheRead, 80_000); assert.equal('switched' in first, false); assert.match(first.run, /^[0-9a-f]{16}$/);
  answerA = 500; answerB = tokens(85_000, 0);
  const e = await say(3);
  assert.equal(e.provider, 'deepseek'); assert.equal(e.run, first.run); assert.equal(e.switched, 'failover');
  assert.deepEqual(e.switchFrom, { provider: 'openai', key: 'key-a', model: 'gpt-a' });
  assert.equal(e.rebuiltTokens, 80_000); near(e.rebuildCost, 80_000 * (1 - 0.1) / 1e6); assert.equal(e.promptCacheRead, 0);
  const s = usage.usageSummary('today');
  assert.deepEqual([s.switches.count, s.switches.tokens, s.switches.unknown], [1, 80_000, 0]); near(s.switches.cost, 0.072);
  assert.equal(s.byKey[ids.b].switches, 1, 'counted for the key that answered'); assert.equal(s.byKey[ids.a].switches, 0);
  assert.equal(s.total.promptCacheRead, 80_000);
  for (const f of [paths.auditFile(), paths.usageFile(), paths.gatewayLogFile()]) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /OPENING-PROMPT-MARKER|SESSION-ID-MARKER/);
});

test('a switch whose cost cannot be known is counted as unknown, never as $0', async () => {
  const say = conversation({ headers: { 'x-session-affinity': 'other' } });
  vault.setChain([{ keyId: ids.b, model: 'ds-b' }]); answerB = tokens(82_000, 80_000); await say(1);
  vault.setChain([{ keyId: ids.b, model: 'ds-other' }]); answerB = tokens(85_000, null);
  const e = await say(3); vault.setChain([{ keyId: ids.a, model: 'gpt-a' }, { keyId: ids.b, model: 'ds-b' }]);
  assert.equal(e.switched, 'route'); assert.equal(e.rebuiltTokens, null); assert.equal(e.rebuildCost, null);
  assert.deepEqual(usage.usageSummary('today').switches, { count: 1, tokens: 0, cost: 0, unknown: 1 });
});

test('when the tracker fails, a request is still answered once and paid for', async () => {
  // A key with a budget only uses models with a known price.
  vault.updateSettings({ pricingOverrides: { 'openai/gpt-a': { in: 2, out: 8 }, 'deepseek/ds-b': { in: 1, out: 4 } } });
  const { key, scoped } = vault.createScopedKey({ label: 'odd', budgetUsd: 5, budgetPeriod: 'daily' });
  let asked = 0;
  const broken = createGateway({ vault, now: () => Date.now() + skew, switchTracker: { observe() { asked++; throw new RangeError('Maximum call stack size exceeded'); } } });
  const url = `http://127.0.0.1:${await broken.start(0)}/v1/chat/completions`;
  try {
    answerA = answerB = tokens(1000, 0);
    for (const stream of [false, true]) {
      const before = a.seen.length + b.seen.length;
      const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', stream, messages: [{ role: 'user', content: 'hi' }] }) });
      const said = await r.text(); assert.equal(r.status, 200, said);
      assert.equal(a.seen.length + b.seen.length - before, 1, 'one provider call');
    }
  } finally { await broken.stop(); vault.updateSettings({ pricingOverrides: {} }); }
  assert.equal(asked, 2, 'the tracker was asked both times');
  const mine = usage.usageSummary('today').byAgent[scoped.id];
  assert.equal(mine.requests, 2); near(mine.cost, 2 * 1000 * 2 / 1e6);
});

test('a hit in InfinityKeys\' own cache is not counted as a provider cache read', async () => {
  vault.updateSettings({ cache: { ...vault.getSettings().cache, enabled: true } });
  answerA = tokens(100_000, 90_000); const say = conversation(); await say(1); const e = await say(1);
  vault.updateSettings({ cache: { ...vault.getSettings().cache, enabled: false } });
  assert.equal(e.cached, true); assert.equal('promptCacheRead' in e, false);
  assert.equal(usage.usageSummary('today').total.promptCacheRead, 90_000);
});
