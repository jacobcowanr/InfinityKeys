import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome, mockServer } from './helpers.js';

let Vault, createGateway, readGatewayLog, vault, gw, base, uk;
let dead, limited, good, anth;

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway, readGatewayLog } = await import('../src/core/gateway.js'));
  dead = await mockServer(() => ({ status: 401, body: { error: { message: 'bad key' } } }));
  limited = await mockServer(() => ({ status: 429, headers: { 'retry-after': '30' }, body: { error: 'slow down' } }));
  good = await mockServer((req, body) => {
    const parsed = body ? JSON.parse(body) : {};
    if (parsed.stream) return { headers: { 'Content-Type': 'text/event-stream' }, stream: ['data: {"a":1}\n\n', 'data: [DONE]\n\n'] };
    return { body: { id: 'ok', model: parsed.model, auth: req.headers.authorization } };
  });
  anth = await mockServer((req) => ({ body: { type: 'message', got: req.headers['x-api-key'], ver: req.headers['anthropic-version'] } }));

  vault = new Vault().init();
  const a = vault.addKey({ name: 'dead', provider: 'custom', secret: 'dead-secret-000000', baseUrl: dead.url });
  const b = vault.addKey({ name: 'limited', provider: 'custom', secret: 'limited-secret-0000', baseUrl: limited.url });
  const c = vault.addKey({ name: 'good', provider: 'custom', secret: 'good-secret-000000', baseUrl: good.url });
  vault.addKey({ name: 'claude', provider: 'anthropic', secret: 'sk-ant-test-0000000', baseUrl: anth.url });
  vault.setChain([{ keyId: a.id }, { keyId: b.id, model: 'm-b' }, { keyId: c.id, model: 'm-good' }]);
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});

after(async () => { await gw.stop(); for (const s of [dead, limited, good, anth]) await s.close(); });

const post = (path, body, key = uk, extra = {}) => fetch(base + path, {
  method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });

test('rejects requests without the universal key', async () => {
  const r = await post('/v1/chat/completions', { messages: [] }, 'wrong');
  assert.equal(r.status, 401);
  const h = await fetch(base + '/health');
  assert.equal(h.status, 200, 'health is public');
});

test('falls over dead -> rate-limited -> good and uses the chain model', async () => {
  const r = await post('/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.model, 'm-good');
  assert.equal(j.auth, 'Bearer good-secret-000000', 'real secret only goes upstream');
  assert.equal(r.headers.get('x-infinitykeys-key'), 'good');
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '3');
  const deadKey = vault.listKeys().find(k => k.name === 'dead');
  assert.equal(deadKey.status.state, 'invalid', '401 marks the key invalid');
});

test('skips invalid and cooled-down keys on the next request', async () => {
  const before = dead.seen.length;
  const r = await post('/v1/chat/completions', { messages: [] });
  assert.equal(r.status, 200);
  assert.equal(dead.seen.length, before, 'invalid key is not retried');
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '1', 'rate-limited key is in cooldown, good key tried first');
});

test('streams SSE responses through', async () => {
  const r = await post('/v1/chat/completions', { stream: true, messages: [] });
  assert.equal(r.headers.get('content-type'), 'text/event-stream');
  const text = await r.text();
  assert.match(text, /\[DONE\]/);
});

test('anthropic route uses anthropic keys with x-api-key', async () => {
  const r = await post('/anthropic/v1/messages', { model: 'claude-x', messages: [] }, uk, { 'anthropic-version': '2023-06-01' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.got, 'sk-ant-test-0000000');
  assert.equal(j.ver, '2023-06-01');
  // Claude Code style auth (x-api-key = universal key)
  const r2 = await fetch(base + '/anthropic/v1/messages', { method: 'POST', headers: { 'x-api-key': uk, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r2.status, 200);
});

test('keys marked invalid are still tried as a last resort and healed on success', async () => {
  const k = vault.listKeys().find(x => x.name === 'good');
  vault.setStatus(k.id, { state: 'invalid' });
  const r = await post('/v1/chat/completions', { messages: [] });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-key'), 'good');
  assert.equal(vault.listKeys().find(x => x.name === 'good').status.state, 'valid');
});

test('returns the last upstream error when every key fails, and logs it', async () => {
  const saved = vault.read().chain;
  vault.setChain(saved.filter(c => vault.getKey(c.keyId).name !== 'good'));
  const r = await post('/v1/chat/completions', { messages: [] });
  assert.equal(r.status, 401, 'dead key (last resort, tried last) returns its error');
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
  vault.setChain(saved);
  const log = readGatewayLog(20);
  assert.ok(log.some(e => e.type === 'failover_served'));
  assert.ok(log.some(e => e.type === 'all_failed'));
  assert.ok(!JSON.stringify(log).includes('secret-0000'), 'log never contains secrets');
});

test('lists models', async () => {
  const r = await fetch(base + '/v1/models', { headers: { Authorization: `Bearer ${uk}` } });
  const j = await r.json();
  assert.equal(j.data[0].id, 'auto');
  assert.ok(j.data.some(m => m.id === 'm-good'));
});
