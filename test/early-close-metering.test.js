// Codex and Hermes close the connection the moment a streamed reply ends. That request still used the provider, so it
// must reach the ledger, the audit trail and the key's budget, exactly once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempHome } from './helpers.js';

let vault, gw, port, upstream, usageSummary, searchAudit, mode = 'open';
const chunk = (delta, extra = {}) => `data: ${JSON.stringify({ model: 'gpt-4o-mini', choices: [{ index: 0, delta, finish_reason: null }], ...extra })}\n\n`;

before(async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  ({ usageSummary } = await import('../src/core/usage.js')); ({ searchAudit } = await import('../src/core/audit.js'));
  // The stream stays open after the last event, so the client always leaves first.
  upstream = http.createServer((req, res) => { req.resume(); req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(chunk({ role: 'assistant', content: 'ready' }));
    if (mode === 'usage') res.write(chunk({}, { usage: { prompt_tokens: 1000, completion_tokens: 2000 } }));
    if (mode === 'dies') setTimeout(() => res.destroy(), 30);
    if (mode === 'ends') res.end('data: [DONE]\n\n');
  }); });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  vault = new Vault().init();
  const k = vault.addKey({ name: 'fake', provider: 'openai', secret: 'fixture-upstream-secret-000', baseUrl: `http://127.0.0.1:${upstream.address().port}/v1` });
  vault.setStatus(k.id, { state: 'valid' }); vault.setChain([{ keyId: k.id, model: 'gpt-4o-mini' }]);
  gw = createGateway({ vault }); port = await gw.start(0);
});
after(async () => { await gw.stop(); upstream.closeAllConnections(); upstream.close(); });

/** Ask for a stream, then leave as soon as `until` has arrived (or when it ends). */
const ask = (key, until) => new Promise((resolve, reject) => {
  setTimeout(() => { req.destroy(); resolve('still open'); }, 3000).unref();
  const req = http.request({ host: '127.0.0.1', port, path: '/v1/chat/completions', method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' } }, res => {
    let text = ''; res.on('data', b => { text += b; if (until && text.includes(until)) { req.destroy(); resolve(res.statusCode); } });
    res.on('end', () => resolve(res.statusCode)); res.on('error', () => resolve(res.statusCode));
  });
  req.on('error', e => (e.code === 'ECONNRESET' ? null : reject(e)));
  req.end(JSON.stringify({ model: 'auto', stream: true, messages: [{ role: 'user', content: 'hi' }] }));
});
const bucket = id => usageSummary('month').byAgent[id];
const settled = async id => { for (let i = 0; i < 60 && !bucket(id); i++) await new Promise(r => setTimeout(r, 25)); await new Promise(r => setTimeout(r, 60)); return bucket(id); };

test('leaving right after the last event still records the request, its usage and its time, once', async () => {
  mode = 'usage'; const { key, scoped } = vault.createScopedKey({ label: 'leaves early' });
  await ask(key, 'completion_tokens');
  const b = await settled(scoped.id);
  assert.equal(b?.requests, 1); assert.equal(b.tokensOut, 2000); assert.ok(b.cost > 0);
  assert.equal(usageSummary('month').speedByAgent[scoped.id].measured, 1);
  const rows = searchAudit({ agent: scoped.id }); assert.equal(rows.length, 1); assert.equal(rows[0].event, 'request');
  assert.ok(vault.listScopedKeys().find(s => s.id === scoped.id).lastUsedAt);
});

test('so a budget can’t be avoided by hanging up', async () => {
  mode = 'usage'; const { key, scoped } = vault.createScopedKey({ label: 'small budget', budgetUsd: 0.0012 });
  assert.equal(await ask(key, 'completion_tokens'), 200); await settled(scoped.id);
  assert.equal(await ask(key), 429);
});

test('leaving in the middle counts what arrived, but is not a response time', async () => {
  mode = 'open'; const { key, scoped } = vault.createScopedKey({ label: 'stops midway' });
  await ask(key, 'ready');
  const b = await settled(scoped.id);
  assert.equal(b?.requests, 1); assert.ok(b.tokensOut > 0); assert.equal(b.errors, 0);
  assert.equal(usageSummary('month').speedByAgent[scoped.id], undefined);
});

test('a provider that dies mid-stream is recorded as failed; a normal stream is recorded once', async () => {
  mode = 'dies'; const a = vault.createScopedKey({ label: 'provider dies' }); await ask(a.key);
  const died = await settled(a.scoped.id); assert.equal(died?.requests, 1); assert.equal(died.errors, 1);
  mode = 'ends'; const c = vault.createScopedKey({ label: 'normal' }); await ask(c.key);
  const ok = await settled(c.scoped.id); assert.equal(ok?.requests, 1); assert.equal(ok.errors, 0);
});
