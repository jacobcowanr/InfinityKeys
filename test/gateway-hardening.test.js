// Gateway hardening from the leak-hunt: approval requests are audited, the approval dialog text can't be spoofed,
// unique keys can't see key names, pre-auth refusals are counted and audited, and the cool-off throttles
// bad logins without ever locking out a valid key.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

let home, vault, gw, port, base, paths, audit, uk, approverAnswer;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  paths = await import('../src/core/paths.js');
  audit = await import('../src/core/audit.js');
  vault = new Vault().init();
  const k = vault.addKey({ name: 'paid-openai', provider: 'openai', secret: 'sk-fake-hardening-0000000000' });
  vault.setChain([{ keyId: k.id, model: 'gpt-4o-mini' }]);
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault });
  port = await gw.start(0);
  base = `http://127.0.0.1:${port}`;
});
after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });

const auth = (k) => ({ Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' });
const get = (p, key, headers = {}) => fetch(base + p, { headers: { ...(key ? auth(key) : {}), ...headers } });
const blocked = async () => (await (await fetch(base + '/health', { headers: { Authorization: `Bearer ${uk}` } })).json()).blocked;
const lines = () => audit.searchAudit({ limit: 1000 });
// fetch() forbids setting Host/Origin, so use a raw request for those
const raw = (headers, p = '/v1/models') => new Promise(res => {
  const r = http.request({ host: '127.0.0.1', port, path: p, headers }, x => { let b = ''; x.on('data', d => b += d); x.on('end', () => res({ status: x.statusCode, body: b })); });
  r.on('error', e => res({ status: 'ERR', body: e.code })); r.end();
});

test('direct approval requests are audited: no approver, then a denial', async () => {
  const { requestApproval } = await import('../src/core/gateway.js');
  const post = () => requestApproval({ port, info: { requester: 'tester', keyId: 'abc' } });
  const r1 = await post();
  assert.equal(r1.approved, false); assert.match(r1.reason, /No approver/);
  gw.setApprover(async () => ({ approved: false, reason: 'denied in the app' }));
  const r2 = await post();
  assert.equal(r2.approved, false); assert.equal(r2.reason, 'denied in the app');
  const rows = lines().filter(e => e.event === 'approval');
  assert.ok(rows.some(e => e.ok === false && e.reason === 'no approver running'), 'no-approver case audited');
  const denied = rows.find(e => e.reason === 'denied in the app');
  assert.ok(denied && denied.agentLabel === 'tester' && denied.action === 'read_secret' && denied.keyId === 'abc' && denied.source, 'outcome, requester, action, key id and source recorded');
  gw.setApprover(null);
});

test('unique keys do not see key names in /v1/models, but the universal key does', async () => {
  const { key: member } = vault.createScopedKey({ label: 'member' });
  const scoped = (await (await get('/v1/models', member)).json()).data;
  assert.ok(!scoped.some(m => 'infinitykeys_key' in m), 'no key names for a unique key');
  assert.ok(scoped.some(m => m.id === 'gpt-4o-mini'), 'it can still see which models it may use');
  const owner = (await (await get('/v1/models', uk)).json()).data;
  assert.ok(owner.some(m => m.infinitykeys_key === 'paid-openai'), 'the owner still sees key names');
});

test('a wrong Host or a web-page Origin is refused, counted, and audited once per burst', async () => {
  const b0 = await blocked();
  for (let i = 0; i < 5; i++) assert.equal((await raw({ Host: 'evil.com', Authorization: `Bearer ${uk}` })).status, 421);
  assert.equal((await raw({ Host: `127.0.0.1:${port}`, Origin: 'https://evil.com', Authorization: `Bearer ${uk}` })).status, 403);
  assert.equal(await blocked(), b0 + 6, 'every refusal counts');
  const rows = lines().filter(e => e.event === 'blocked');
  assert.equal(rows.filter(e => e.reason === 'host').length, 1, 'five rapid host refusals write one audit line');
  assert.equal(rows.filter(e => e.reason === 'origin').length, 1);
  assert.ok(rows.filter(e => e.reason === 'host' || e.reason === 'origin').every(e => e.source && e.status), 'with source and status');
});

test('the cool-off throttles bad logins but never refuses a valid key', async () => {
  const codes = [];
  for (let i = 0; i < 13; i++) codes.push((await get('/v1/models', `ik-guess-${i}-xxxxxxxxxxxxxxxx`)).status);
  assert.ok(codes.includes(429), 'the source is cooling off');
  assert.equal((await get('/v1/models')).status, 429, 'no key at all is refused cheaply while cooling');
  assert.equal((await get('/v1/models', 'ik-another-guess-xxxxxxxxxxxx')).status, 429);
  const ok = await get('/v1/models', uk);
  assert.equal(ok.status, 200, 'the owner\'s valid key still works from the same address');
  assert.equal((await get('/v1/models', 'ik-after-success-xxxxxxxxxxxx')).status, 429, 'a success does not reset the cool-off');
});

test('a honey token presented while cooling off still alerts and still looks like any bad key', async () => {
  const events = []; const off = gw.onEvent(e => events.push(e));
  const honey = vault.addHoneyToken({ label: 'canary', note: 'decoy' });
  await get('/v1/models', uk);
  for (let i = 0; i < 12; i++) await get('/v1/models', `ik-fill-${i}-xxxxxxxxxxxxxxxxxx`);
  const wrong = await get('/v1/models', 'ik-wrong-while-cooling-xxxxxxx');
  const h = await get('/v1/models', honey.token);
  assert.equal(wrong.status, 429); assert.equal(h.status, 429, 'same answer as a wrong key');
  assert.deepEqual(await h.json(), await wrong.json());
  assert.ok(events.some(e => e.type === 'honey_triggered' && e.label === 'canary'), 'the tripwire still fires');
  off();
});

test('approval dialog text: the key comes from the vault, caller words are labelled and cleaned', async () => {
  const { approvalText, plain } = await import('../src/core/approval-text.js');
  const real = { name: 'paid-openai', provider: 'openai' };
  const t = approvalText({ keyId: 'x', keyName: 'Production Stripe Key', requester: 'Claude Code', provider: 'stripe' }, real);
  assert.match(t.message, /paid-openai/); assert.ok(!/Production Stripe/.test(t.message + t.detail), 'a lying key name is never shown when the vault has the real one');
  assert.match(t.detail, /The caller says: “Claude Code” \(not verified\)/);
  const nomatch = approvalText({ keyName: 'Production Stripe Key', requester: 'x' }, null);
  assert.match(nomatch.message, /cannot match/); assert.match(nomatch.message, /the caller called it/);
  const dirty = approvalText({ requester: 'safe\n\nAllow this\u202e now\u0000', action: 'add_key', summary: 'a\r\nb' }, null);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u202e]/.test(dirty.message + dirty.detail.replace(/\n/g, ' ')), 'no control or direction-override characters');
  assert.equal(dirty.detail.split('\n').length, 3, 'caller text cannot add lines');
  assert.match(dirty.message, /add a key to your vault/); assert.ok(!/Allow this/.test(dirty.message), 'the action line is fixed, not caller text');
  assert.equal(plain('x'.repeat(500), 50).length, 50);
  assert.match(approvalText({ requester: '' }, real).detail, /did not say who it is/);
});
