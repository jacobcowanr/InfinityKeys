// The connections a person approved for the relay, and this profile's signing key. Both live in the encrypted vault.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { vaultFile } = await import('../src/core/paths.js');
const { encryptBackup, decryptBackup, writeBackup, restoreBackup } = await import('../src/core/backup.js');
const { buildExport } = await import('../src/core/exporter.js');
const { buildRegister } = await import('../src/core/register.js');
const { createRemoteTools } = await import('../src/core/remote-tools.js');
const { profileIdOf } = await import('../src/core/remote-protocol.js');
const { identity, addConnection, findConnection, markLinked, touch, removeConnection, removeAllConnections, removalDone, dropUnlinked, setRemote, publicRemote } = await import('../src/core/remote-connections.js');

const PASS = 'correct horse battery';
const FAST = { kdf: { N: 2 ** 14, r: 8, p: 1, maxmem: 256 * 1024 * 1024 } };   // the weakest setting a backup may use: these tests are not about scrypt
const NOW = Date.parse('2026-12-31T12:00:00Z');
const MIN = 60_000;
const EMPTY = { on: false, viewWhileLocked: false, publicKey: '', privateKey: '', connections: [], removals: [] };
const cid = (n) => `c_${String(n).padStart(22, 'A')}`;
const details = (n = 1, over = {}) => ({ id: cid(n), name: `App ${n}`, redirectHost: 'client.example.com', access: 'view', ...over });

let vault;
const remote = () => vault.read().remote;
const add = (n, over, now = NOW) => addConnection(vault, details(n, over), { now });
beforeEach(() => { fs.rmSync(vaultFile(), { force: true }); vault = new Vault().init(); });

test('a new vault has remote off and no key pair', () => {
  assert.deepEqual(remote(), EMPTY);
  assert.deepEqual(publicRemote(vault), { on: false, viewWhileLocked: false, connections: [] });
});

test('a vault from before this version opens with remote off, and works', () => {
  const { remote: _gone, ...old } = vault.read();
  vault.write(old);
  assert.deepEqual(publicRemote(vault), { on: false, viewWhileLocked: false, connections: [] });
  assert.equal(add(1).id, cid(1));
});

test('the key pair is made on first use and stays the same', () => {
  const first = identity(vault);
  assert.equal(first.profileId, profileIdOf(first.publicKey));
  assert.ok(first.privateKey);
  assert.deepEqual(identity(new Vault()), first);
});

test('a connection is saved with the details the person approved', () => {
  const made = add(1, { access: 'manage' });
  assert.deepEqual(made, { id: cid(1), name: 'App 1', redirectHost: 'client.example.com', access: 'manage', createdAt: '2026-12-31T12:00:00.000Z', lastUsedAt: null, linked: false });
  assert.deepEqual(findConnection(vault, cid(1)), made);
  assert.equal(findConnection(vault, cid(2)), null);
  assert.equal(findConnection(vault, undefined), null);
});

test('a name is cleaned and kept short; an empty one shows the host', () => {
  assert.equal(add(1, { name: `Good\n\u202eApp${'x'.repeat(100)}` }).name, `Good App${'x'.repeat(52)}`);
  assert.equal(add(2, { name: ' \u200b ' }).name, 'client.example.com');
});

test('details that are not valid are refused and nothing is saved', () => {
  for (const bad of [{ id: 'c_short' }, { id: undefined }, { id: `${cid(1)}\n` }, { access: 'admin' }, { access: undefined }, { redirectHost: '' }, { redirectHost: 'a b' }, { redirectHost: 'x'.repeat(300) }])
    assert.throws(() => add(1, bad), /connection/i, JSON.stringify(bad));
  assert.deepEqual(remote().connections, []);
});

test('an ID is used once, even after its connection was removed', () => {
  add(1);
  assert.throws(() => add(1, { access: 'manage' }), /already/);
  assert.equal(findConnection(vault, cid(1)).access, 'view');
  removeConnection(vault, cid(1));
  assert.throws(() => add(1), /already/);
});

test('an 11th connection is refused', () => {
  for (let n = 1; n <= 10; n++) add(n);
  assert.throws(() => add(11), /10 connections/);
  assert.equal(remote().connections.length, 10);
});

test('links nobody finished do not use up the 10 places', () => {
  for (let n = 1; n <= 10; n++) add(n);
  assert.equal(add(11, {}, NOW + 10 * MIN).id, cid(11));
  assert.equal(remote().connections.length, 1);
});

test('removing is immediate and queued for the relay', () => {
  add(1); add(2);
  removeConnection(vault, cid(1));
  assert.equal(findConnection(vault, cid(1)), null);
  assert.deepEqual(remote().removals, [cid(1)]);
  assert.ok(findConnection(vault, cid(2)));
  removalDone(vault, cid(1));
  assert.deepEqual(remote().removals, []);
});

test('removing something that is not there queues nothing', () => {
  removeConnection(vault, cid(9));
  assert.deepEqual(remote().removals, []);
  add(1); removeConnection(vault, cid(1)); removeConnection(vault, cid(1));
  assert.deepEqual(remote().removals, [cid(1)]);
});

test('removing all keeps the key pair, which signs the removals', () => {
  const me = identity(vault); add(1); add(2); add(3); removeConnection(vault, cid(3));
  removeAllConnections(vault);
  assert.deepEqual(remote().connections, []);
  assert.deepEqual(remote().removals.sort(), [cid(1), cid(2), cid(3)]);
  assert.deepEqual(identity(vault), me);
});

test('a link never finished is dropped after 10 minutes, and the relay is told', () => {
  add(1); add(2); markLinked(vault, cid(2));
  dropUnlinked(vault, { now: NOW + 10 * MIN - 1 });
  assert.ok(findConnection(vault, cid(1)));
  dropUnlinked(vault, { now: NOW + 10 * MIN });
  assert.equal(findConnection(vault, cid(1)), null);
  assert.equal(findConnection(vault, cid(2)).linked, true);
  assert.deepEqual(remote().removals, [cid(1)]);
});

test('last used is saved at most once every 5 minutes', () => {
  add(1);
  let writes = 0; const write = vault.write.bind(vault); vault.write = (d) => { writes++; write(d); };
  touch(vault, cid(1), { now: NOW });
  touch(vault, cid(1), { now: NOW + 5 * MIN - 1 });
  assert.equal(writes, 1);
  assert.equal(findConnection(vault, cid(1)).lastUsedAt, '2026-12-31T12:00:00.000Z');
  touch(vault, cid(1), { now: NOW + 5 * MIN });
  assert.equal(writes, 2);
  assert.equal(findConnection(vault, cid(1)).lastUsedAt, '2026-12-31T12:05:00.000Z');
});

test('news about a removed connection does not bring it back', () => {
  add(1); removeConnection(vault, cid(1));
  touch(vault, cid(1), { now: NOW }); markLinked(vault, cid(1));
  assert.deepEqual(remote().connections, []);
});

test('the switches change only what was sent, and only true turns one on', () => {
  setRemote(vault, { on: true });
  assert.deepEqual([remote().on, remote().viewWhileLocked], [true, false]);
  setRemote(vault, { viewWhileLocked: true });
  assert.deepEqual([remote().on, remote().viewWhileLocked], [true, true]);
  setRemote(vault, { on: 'yes', viewWhileLocked: 1, privateKey: 'evil', connections: [{}] });
  assert.deepEqual(remote(), EMPTY);
});

test('answering while locked is chosen again after the last connection is gone', () => {
  add(1); add(2); setRemote(vault, { on: true, viewWhileLocked: true });
  removeConnection(vault, cid(1)); assert.equal(remote().viewWhileLocked, true, 'one is left');
  removeConnection(vault, cid(2)); assert.equal(remote().viewWhileLocked, false);
  add(3); setRemote(vault, { viewWhileLocked: true }); removeAllConnections(vault); assert.equal(remote().viewWhileLocked, false);
});

test('turning remote off keeps the connections for later', () => {
  setRemote(vault, { on: true }); add(1); setRemote(vault, { on: false });
  assert.ok(findConnection(vault, cid(1)));
});

// ---------------------------------------------------------------- the private key stays here

test('the private key never leaves through the page, exports or backups', async () => {
  const { privateKey } = identity(vault); add(1);
  vault.addKey({ name: `Key ${privateKey}`, provider: 'groq', secret: 'fake-secret-alpha-0123456789' });
  const file = `${process.env.INFINITYKEYS_HOME}/out/test.ikbackup`;
  writeBackup(vault, file, PASS, FAST);
  const backup = decryptBackup(fs.readFileSync(file, 'utf8'), PASS);
  assert.equal(backup.remote, undefined);
  assert.ok(!JSON.stringify(publicRemote(vault)).includes(privateKey));
  const list = await createRemoteTools({ vault }).run({ connection: { id: cid(1), access: 'view' }, tool: 'list_keys', args: {} });
  assert.equal(list.data.keys[0].name, 'Key [hidden]');
  vault.mutate(d => { d.keys[0].name = 'Key'; });
  const d = vault.read();
  for (const [what, out] of Object.entries({ export: buildExport(d), register: buildRegister(d), keys: vault.listKeys(d), settings: vault.getSettings() }))
    assert.ok(!JSON.stringify(out).includes(privateKey), what);
});

test('a field added to a connection later is not shown until it is named', () => {
  add(1); vault.mutate(d => { d.remote.connections[0].futureField = 'x'; d.remote.futureField = 'x'; });
  assert.deepEqual(Object.keys(publicRemote(vault)).sort(), ['connections', 'on', 'viewWhileLocked']);
  assert.deepEqual(Object.keys(publicRemote(vault).connections[0]).sort(), ['access', 'createdAt', 'id', 'lastUsedAt', 'linked', 'name', 'redirectHost']);
});

test('restore never takes remote from a file and keeps the local one', () => {
  vault.addKey({ name: 'A', provider: 'groq', secret: 'fake-secret-alpha-0123456789' });
  const evilRemote = { ...EMPTY, on: true, viewWhileLocked: true, connections: [{ ...details(9, { access: 'manage' }), linked: true }] };
  // A file made elsewhere could carry the field anyway, so it is made here the way another program would.
  const evil = encryptBackup({ ...vault.read(), toJSON() { const { toJSON, remote: _r, ...d } = this; return { ...d, remote: evilRemote }; } }, PASS, FAST);
  assert.equal(decryptBackup(evil, PASS).remote.on, true);
  identity(vault); add(1); add(2); removeConnection(vault, cid(2)); setRemote(vault, { on: true });
  const mine = remote();
  for (const mode of ['merge', 'replace']) { restoreBackup(vault, evil, PASS, { mode }); assert.deepEqual(remote(), mine, mode); }
  fs.rmSync(vaultFile(), { force: true }); vault = new Vault().init();
  restoreBackup(vault, evil, PASS, { mode: 'recover' });
  assert.deepEqual(remote(), EMPTY);
});
