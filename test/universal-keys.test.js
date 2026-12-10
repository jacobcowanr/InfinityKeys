// Three universal keys, each with its own fallback chain. Key 1 is the original key and chain.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let Vault, createGateway, universalSecrets, encryptBackup, restoreBackup, rendererSettings, checkClientConnection, vault, gw, base;
const id = {}; const calls = [];
let reply;
const ok = () => new Response(JSON.stringify({ id: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } });
const fail = () => new Response('{"error":"no credits"}', { status: 402, headers: { 'content-type': 'application/json' } });
const fakeFetch = async (url) => { calls.push(new URL(url).host); return reply(url); };
const ask = (key, path = '/v1/chat/completions', body = { model: 'auto', messages: [{ role: 'user', content: 'hi' }] }) => {
  calls.length = 0;
  return fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
};
let clock = 1_000_000;

before(async () => {
  tempHome();
  ({ Vault, universalSecrets } = await import('../src/core/vault.js'));
  ({ createGateway } = await import('../src/core/gateway.js'));
  ({ encryptBackup, restoreBackup } = await import('../src/core/backup.js'));
  ({ checkClientConnection } = await import('../src/core/connection-check.js'));
  vault = new Vault().init();
  for (const n of ['a', 'b', 'c', 'd']) id[n] = vault.addKey({ name: n, provider: 'custom', secret: `fixture-${n}-0000000`, baseUrl: `https://${n}.example/v1` }).id;
  vault.setChain([{ keyId: id.a }]);
  vault.setChain([{ keyId: id.b }, { keyId: id.c }], 2);
  vault.setChain([{ keyId: id.d }], 3);
  gw = createGateway({ vault, fetchImpl: fakeFetch, now: () => clock });
  base = `http://127.0.0.1:${await gw.start(0)}`;
  reply = ok;
});
after(() => gw.stop());
const key = (slot) => vault.universalSecret(slot);

test('three different keys exist, and key 1 is the original one', () => {
  assert.equal(key(1), vault.getSettings().universalKey);
  assert.equal(new Set([key(1), key(2), key(3)]).size, 3);
  for (const s of [1, 2, 3]) assert.match(key(s), /^ik-/);
});

test('a vault from before gets keys 2 and 3 without touching key 1 or its chain', () => {
  const was = key(1);
  vault.mutate(d => { delete d.universals; });
  vault.mutate(d => { delete d.universals; });
  vault.ensureUniversals();
  assert.equal(key(1), was);
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [id.a]);
  assert.deepEqual(vault.listUniversals().map(u => u.slot), [1, 2, 3]);
  const two = key(2); vault.ensureUniversals();
  assert.equal(key(2), two, 'made once');
  vault.setChain([{ keyId: id.b }, { keyId: id.c }], 2);
  vault.setChain([{ keyId: id.d }], 3);
});

test('each key uses only its own chain', async () => {
  for (const [slot, host] of [[1, 'a.example'], [2, 'b.example'], [3, 'd.example']]) {
    assert.equal((await ask(key(slot))).status, 200);
    assert.deepEqual(calls, [host]);
  }
});

test('key 2 falls back down its own chain', async () => {
  clock += 3_600_000;
  reply = (u) => (u.startsWith('https://b.') ? fail() : ok());
  assert.equal((await ask(key(2))).status, 200);
  assert.deepEqual(calls, ['b.example', 'c.example']);
  reply = ok; clock += 3_600_000;
});

test('key 2 does not borrow keys 1 and 3 when its own chain fails', async () => {
  reply = (u) => (/https:\/\/[bc]\./.test(u) ? fail() : ok());
  assert.ok((await ask(key(2))).status >= 400);
  assert.deepEqual(calls.filter(h => /^[ad]\./.test(h)), []);
  reply = ok; clock += 3_600_000;
});

test('an Anthropic request on key 2 stays in chain 2, on key 1 it may use any Anthropic key as before', async () => {
  const ant = vault.addKey({ name: 'ant', provider: 'anthropic', secret: 'fixture-ant-000000' }).id;
  const body = { model: 'claude-x', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] };
  await ask(key(2), '/anthropic/v1/messages', body);
  assert.equal(calls[0], 'b.example');
  await ask(key(1), '/anthropic/v1/messages', body);
  assert.equal(calls[0], 'api.anthropic.com');
  vault.removeKey(ant);
});

test('an empty chain 3 says which key is empty', async () => {
  vault.setChain([], 3);
  const r = await ask(key(3));
  assert.equal(r.status, 503);
  assert.match((await r.json()).error.message, /fallback chain of universal key 3 is empty/i);
  vault.setChain([{ keyId: id.d }], 3);
});

test('keys 2 and 3 work only on this computer and can read gateway stats, like key 1', async () => {
  for (const s of [1, 2, 3]) assert.equal((await fetch(`${base}/infinitykeys/stats`, { headers: { Authorization: `Bearer ${key(s)}` } })).status, 200);
});

test('rotating one key leaves the other two', async () => {
  const [one, two, three] = [1, 2, 3].map(key);
  vault.rotateUniversalKey(2);
  assert.notEqual(key(2), two); assert.equal(key(1), one); assert.equal(key(3), three);
  assert.equal((await ask(two)).status, 401);
  assert.equal((await ask(key(2))).status, 200);
});

test('chain edits apply to the chosen key only', () => {
  vault.addToChain([id.a], '', 3); vault.moveInChain(id.a, 0, 3); vault.setChainModel(id.a, 'm3', 3);
  assert.deepEqual(vault.getChain(undefined, 3).map(c => [c.name, c.model]), [['a', 'm3'], ['d', '']]);
  assert.deepEqual(vault.getChain(undefined, 1).map(c => [c.name, c.model]), [['a', '']]);
  assert.equal(vault.chainOptions(3).flatMap(g => g.keys).find(k => k.id === id.d).chainPosition, 2);
  vault.removeFromChain(id.a, 3);
  assert.deepEqual(vault.getChain(undefined, 3).map(c => c.name), ['d']);
  for (const bad of [0, 4, 'x', 1.5]) assert.throws(() => vault.setChain([], bad), /universal key/i);
});

test('names can be changed, and go back to the default when blank', () => {
  vault.renameUniversal(2, '  Coding\n');
  assert.equal(vault.listUniversals()[1].name, 'Coding');
  vault.renameUniversal(2, '');
  assert.equal(vault.listUniversals()[1].name, 'Universal key 2');
});

test('a deleted or retired key leaves all three chains', () => {
  const x = vault.addKey({ name: 'x', provider: 'custom', secret: 'fixture-x-0000000', baseUrl: 'https://x.example/v1' }).id;
  for (const s of [1, 2, 3]) vault.addToChain([x], '', s);
  vault.updateKey(x, { lifecycle: 'revoked' });
  for (const s of [1, 2, 3]) assert.ok(!vault.getChain(undefined, s).some(c => c.keyId === x));
  vault.updateKey(x, { lifecycle: 'active' });
  for (const s of [1, 2, 3]) vault.addToChain([x], '', s);
  vault.removeKey(x);
  assert.ok(!JSON.stringify([vault.read().chain, vault.read().universals]).includes(x));
});

test('no listing shows a secret, and guardrails know all three', () => {
  const shown = JSON.stringify(vault.listUniversals());
  for (const s of [1, 2, 3]) assert.ok(!shown.includes(key(s)));
  assert.deepEqual(universalSecrets(vault.read()), [1, 2, 3].map(key));
});

test('a guardrail blocks any of the three keys from leaving', async () => {
  vault.updateSettings({ guardrails: { secrets: 'block' } });
  for (const s of [1, 2, 3]) {
    const r = await ask(key(1), '/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: `here: ${key(s)}` }] });
    assert.ok(r.status >= 400 && r.status < 500, `key ${s}: ${r.status}`); assert.deepEqual(calls, []);
  }
  vault.updateSettings({ guardrails: { secrets: 'log' } });
});

test('the connection test checks the chosen key', async () => {
  const seen = [];
  const fetchImpl = async (_u, init) => { seen.push(init.headers.Authorization); return new Response(JSON.stringify({ data: [{ id: 'auto' }] })); };
  await checkClientConnection({ gateway: { running: true, port: 1 }, data: vault.read(), slot: 3, fetchImpl });
  assert.deepEqual(seen, [`Bearer ${key(3)}`]);
});

test('a backup restored on a new device keeps the three chains but not the keys', () => {
  const blob = encryptBackup(vault.read(), 'a long passphrase here');
  const old = [2, 3].map(key); const want = [1, 2, 3].map(s => vault.getChain(undefined, s).map(c => c.name));
  const home = process.env.INFINITYKEYS_HOME;
  tempHome();
  const fresh = new Vault().init();
  restoreBackup(fresh, blob, 'a long passphrase here', { mode: 'recover' });
  assert.deepEqual([1, 2, 3].map(s => fresh.getChain(undefined, s).map(c => c.name)), want);
  assert.ok(!old.includes(fresh.universalSecret(2)));
  fs.rmSync(process.env.INFINITYKEYS_HOME, { recursive: true, force: true });
  process.env.INFINITYKEYS_HOME = home;
});
