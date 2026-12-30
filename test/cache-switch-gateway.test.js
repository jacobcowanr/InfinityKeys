// Prompt cache accounting in the gateway: cached tokens at cache rates, and what changing provider cost. Fake keys only.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome, mockServer } from './helpers.js';

const PRICES = { 'openai gpt-a': { in: 2, out: 8, cacheRead: 0.2 }, 'deepseek ds-b': { in: 1, out: 4, cacheRead: 0.1 } };
let home, usage, audit, paths, vault, gw, base, uk, a, b, useCatalog;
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
  const { createGateway } = await import('../src/core/gateway.js');
  ({ useCatalog } = await import('../src/core/pricing.js'));
  usage = await import('../src/core/usage.js'); audit = await import('../src/core/audit.js'); paths = await import('../src/core/paths.js');
  useCatalog({ price: (p, m) => (PRICES[`${p} ${m}`] ? { ...PRICES[`${p} ${m}`], source: 'catalog list price' } : null) });
  a = await provider(() => answerA); b = await provider(() => answerB);
  vault = new Vault().init();
  ids.a = vault.addKey({ name: 'key-a', provider: 'openai', secret: 'sk-fake-aaaa-000000000000', baseUrl: a.url }).id;
  ids.b = vault.addKey({ name: 'key-b', provider: 'deepseek', secret: 'sk-fake-bbbb-000000000000', baseUrl: b.url }).id;
  vault.setChain([{ keyId: ids.a, model: 'gpt-a' }, { keyId: ids.b, model: 'ds-b' }]);
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { useCatalog(null); await gw.stop(); await a.close(); await b.close(); fs.rmSync(home, { recursive: true, force: true }); });
beforeEach(() => { for (const f of [paths.usageFile(), paths.auditFile()]) fs.rmSync(f, { force: true }); });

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
