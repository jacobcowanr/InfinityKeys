// Failed logins count as "blocked" in the gateway counters and are audited (reason + source, never the key).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, vault, gw, base, paths, audit, uk;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  paths = await import('../src/core/paths.js');
  audit = await import('../src/core/audit.js');
  vault = new Vault().init();
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });

const get = (p, key) => fetch(base + p, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
const blocked = async () => (await (await fetch(base + '/health', { headers: { Authorization: `Bearer ${uk}` } })).json()).blocked;
const auditAll = () => audit.searchAudit({ limit: 500 });

test('no key, wrong key, revoked and expired unique keys each add one to blocked and one audit line', async () => {
  const b0 = await blocked();
  assert.equal((await get('/v1/models')).status, 401);
  assert.equal((await get('/v1/models', 'ik-this-is-not-a-real-key-0000')).status, 401);
  const { key: gone } = vault.createScopedKey({ label: 'gone' }); vault.revokeScopedKey('gone');
  assert.equal((await get('/v1/models', gone)).status, 401);
  const { key: old } = vault.createScopedKey({ label: 'old', expiresAt: '2020-01-01' });
  assert.equal((await get('/v1/models', old)).status, 401);
  assert.equal(await blocked(), b0 + 4, 'every failed login is counted');

  const e = auditAll().filter(x => x.event === 'blocked' && x.status === 401);
  const reasons = e.map(x => x.reason);
  for (const r of ['no_key', 'bad_key', 'revoked', 'expired']) assert.ok(reasons.includes(r), `audited reason ${r}`);
  assert.ok(e.every(x => x.source), 'the source address is recorded');
  const raw = fs.readFileSync(paths.auditFile(), 'utf8');
  for (const s of ['ik-this-is-not-a-real-key-0000', gone, old, uk]) assert.ok(!raw.includes(s), 'the presented key is never written to the audit log');
});

test('a successful login is not counted as blocked', async () => {
  const b0 = await blocked();
  assert.equal((await get('/v1/models', uk)).status, 200);
  assert.equal(await blocked(), b0);
});

test('a planted honey token counts as a failed login and still looks like a wrong key', async () => {
  const b0 = await blocked();
  const r = vault.addHoneyToken({ label: 'canary', note: 'decoy' });
  const res = await get('/v1/models', r.token);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.message, 'Use your InfinityKeys universal key or a unique key.');
  assert.equal(await blocked(), b0 + 1);
});

test('repeated failures trip the cool-off: 429s are counted too and the cool-off start is audited once', async () => {
  const b0 = await blocked();
  const codes = [];
  for (let i = 0; i < 14; i++) codes.push((await get('/v1/models', `ik-guess-${i}-xxxxxxxxxxxxxxxx`)).status);
  assert.ok(codes.includes(429), 'the source is put in a short cool-off');
  assert.equal(await blocked(), b0 + 14, 'every refused attempt counts, including cooled-off ones');
  const cool = auditAll().filter(x => x.reason === 'auth_cooldown');
  assert.equal(cool.length, 1, 'the cool-off start is audited exactly once');
  assert.equal(cool[0].status, 429);
});
