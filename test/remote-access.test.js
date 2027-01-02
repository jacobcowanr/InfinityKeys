// Remote connections for the profile that is open: which connector runs, which request is on screen, and who may say yes.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { vaultFile } = await import('../src/core/paths.js');
const { addConnection, markLinked, setRemote } = await import('../src/core/remote-connections.js');
const { createApprovalLimiter } = await import('../src/core/gateway.js');
const { createRemoteAccess } = await import('../src/main/remote-access.js');

const REQ = '0123456789', OTHER = 'ABCDEFGHJK', MIN = 60_000, OVER = /no longer works/;
let vault, locked, sealed, revision, time, made, changes, keyChanges, shownWindow, answer, asked, lookup, remote, limiter, audits;

/** Stands in for the connector, which has its own tests: it writes down what it was asked to do. */
function fakeConnector(opts) {
  const log = [], c = { opts, log };
  for (const k of ['start', 'stop', 'wake', 'lockChanged', 'sync', 'remove', 'removeAll', 'setOn', 'setViewWhileLocked', 'cancel']) c[k] = (...a) => { log.push([k, ...a]); };
  c.readRequest = async typed => { log.push(['readRequest', typed]); return lookup(typed); };
  c.approve = async (id, access) => { log.push(['approve', id, access]); if (!id) throw new Error('This connection request no longer works.'); return { finishCode: 'ABCD0123EFGH4567' }; };
  c.status = () => 'online'; c.lost = () => ['c_lost'];
  made.push(c); return c;
}
const did = (c, name) => c.log.filter(([k]) => k === name);
const details = { requestId: REQ, clientName: 'Composio', redirectHost: 'client.example.com', redirectIsLoopback: false, mayManage: true };

beforeEach(() => {
  fs.rmSync(vaultFile(), { force: true }); vault = new Vault().init();
  locked = sealed = false; revision = 1; time = 1_000_000; made = []; changes = keyChanges = 0; shownWindow = 0; asked = []; audits = [];
  answer = async () => ({ approved: true }); lookup = async () => ({ ...details }); limiter = createApprovalLimiter();
  remote = createRemoteAccess({ host: 'mcp.example.test', appVersion: '9.9.9', getVault: () => vault, isLocked: () => locked, isSealed: () => sealed, lockRevision: () => revision, profileName: () => 'Work',
    askPerson: info => { asked.push(info); return answer(info); }, limiter, audit: e => { audits.push(e); }, openExternal: async () => {}, changed: () => { changes++; }, keysChanged: () => { keyChanges++; }, showWindow: () => { shownWindow++; }, now: () => time, connector: fakeConnector });
});

test('one connector per profile, each tied to its own vault', () => {
  remote.start(); const first = vault;
  assert.equal(made.length, 1); assert.deepEqual(did(made[0], 'start').length, 1); assert.equal(made[0].opts.host, 'mcp.example.test');
  remote.stop('profile'); vault = new Vault().init(); remote.start();
  assert.deepEqual(did(made[0], 'stop'), [['stop', 'profile']]);
  assert.equal(made.length, 2); assert.equal(made[0].opts.getVault(), first); assert.equal(made[1].opts.getVault(), vault);
});
test('starting again replaces the old one instead of running two', () => {
  remote.start(); remote.start(); assert.equal(made.length, 2); assert.equal(did(made[0], 'stop').length, 1);
});
test('a sealed profile starts nothing', async () => {
  sealed = true; remote.start(); assert.equal(made.length, 0);
  remote.lockChanged(); remote.wake(); remote.sync(); remote.stop('quit');
  await assert.rejects(remote.lookup(REQ), /locked/);
});
test('waking, locking and Remove all data reach the connector; after a stop nothing does', () => {
  remote.start(); remote.wake(); remote.lockChanged(); remote.sync();
  for (const k of ['wake', 'lockChanged', 'sync']) assert.equal(did(made[0], k).length, 1, k);
  remote.stop('quit'); remote.wake(); remote.lockChanged();
  assert.equal(did(made[0], 'wake').length, 1); assert.equal(did(made[0], 'lockChanged').length, 1);
});
test('the screen gets no key material, and says which profile it is', () => {
  addConnection(vault, { id: 'c_' + 'A'.repeat(22), name: 'Composio', redirectHost: 'client.example.com', access: 'view' }); markLinked(vault, 'c_' + 'A'.repeat(22));
  remote.start(); const g = remote.get();
  assert.equal(g.profile, 'Work'); assert.equal(g.status, 'online'); assert.deepEqual(g.lost, ['c_lost']); assert.equal(g.pending, null); assert.equal(g.connections.length, 1);
  assert.doesNotMatch(JSON.stringify(g), /privateKey|publicKey|removals/);
});

// ---------------------------------------------------------------- a link

test('a link is held, brings the window forward and is handed over once', async () => {
  remote.start(); remote.openLink(REQ);
  assert.equal(remote.get().pending, REQ); assert.equal(shownWindow, 1); assert.equal(changes, 1); assert.equal(did(made[0], 'readRequest').length, 0, 'the relay is not asked before the screen is');
  assert.deepEqual(await remote.lookup(REQ), details); assert.equal(remote.get().pending, null);
});
test('a link that is not ours does nothing', () => { remote.start(); remote.openLink(null); assert.deepEqual([changes, shownWindow, remote.get().pending], [0, 0, null]); });
test('a link held through start-up, a lock and a profile switch is dropped after 10 minutes', () => {
  remote.openLink(REQ); locked = true; remote.start(); remote.lockChanged(); remote.stop('profile'); remote.start(); locked = false;
  time += 10 * MIN - 1; assert.equal(remote.get().pending, REQ);
  time += 1; assert.equal(remote.get().pending, null);
});
test('a second link does not replace one nobody has seen yet', () => { remote.start(); remote.openLink(REQ); remote.openLink(OTHER); assert.equal(remote.get().pending, REQ); });
test('once the first link is over, a second one is taken', async () => {
  remote.start(); remote.openLink(REQ); remote.openLink(OTHER); await remote.lookup(REQ); remote.cancel();
  assert.equal(remote.get().pending, null, 'the dropped link is not brought back'); remote.openLink(OTHER); assert.equal(remote.get().pending, OTHER);
});
test('a link cannot change the request on screen, and is not queued behind it', async () => {
  remote.start(); await remote.lookup(REQ); remote.openLink(OTHER);
  assert.equal(remote.get().pending, null); assert.equal(shownWindow, 0);
  remote.cancel(); remote.openLink(OTHER); assert.equal(remote.get().pending, OTHER);
});
test('not even while the relay is still being asked about it', async () => {
  let done; lookup = () => new Promise(r => { done = () => r({ ...details }); });
  remote.start(); const asking = remote.lookup(REQ); remote.openLink(OTHER); done(); await asking;
  assert.equal(remote.get().pending, null);
});
test('a request that could not be read leaves room for the next', async () => {
  lookup = async () => { throw new Error('no'); }; remote.start(); remote.openLink(REQ);
  await assert.rejects(remote.lookup(REQ), /no/); assert.equal(remote.get().pending, null, 'and is not tried again and again');
  remote.openLink(OTHER); assert.equal(remote.get().pending, OTHER);
});
test('a screen that went away without a word does not block links for ever', async () => {
  remote.start(); await remote.lookup(REQ); time += 10 * MIN; remote.openLink(OTHER); assert.equal(remote.get().pending, OTHER);
});

// ---------------------------------------------------------------- approving

test('only the request on screen can be approved, once', async () => {
  remote.start(); await assert.rejects(remote.approve({ requestId: REQ, access: 'view' }), OVER);
  await remote.lookup(REQ); await assert.rejects(remote.approve({ requestId: OTHER, access: 'view' }), OVER);
  assert.deepEqual(await remote.approve({ requestId: REQ, access: 'view' }), { finishCode: 'ABCD0123EFGH4567' });
  assert.deepEqual(did(made[0], 'approve').at(-1), ['approve', REQ, 'view']);
  await assert.rejects(remote.approve({ requestId: REQ, access: 'view' }), OVER);
  await assert.rejects(remote.approve(), OVER);
});
test('after Cancel, a lock or a profile switch it can no longer be approved', async () => {
  for (const end of [() => remote.cancel(), () => { locked = true; remote.lockChanged(); locked = false; }, () => { remote.stop('profile'); remote.start(); }]) {
    remote.start(); await remote.lookup(REQ); end(); await assert.rejects(remote.approve({ requestId: REQ, access: 'view' }), OVER);
  }
});
test('Cancel reaches an approval that is already on its way', async () => {
  remote.cancel(); remote.start(); await remote.lookup(REQ); remote.cancel(); assert.equal(did(made[0], 'cancel').length, 1);
});
test('unlocking does not end the request on screen', async () => {
  remote.start(); await remote.lookup(REQ); remote.lockChanged(); await remote.approve({ requestId: REQ, access: 'view' });
});
test('a refused approval can be tried again', async () => {
  remote.start(); await remote.lookup(REQ); const real = made[0].approve;
  made[0].approve = async () => { throw new Error('offline'); }; await assert.rejects(remote.approve({ requestId: REQ, access: 'view' }), /offline/);
  made[0].approve = real; await remote.approve({ requestId: REQ, access: 'view' });
});

// ---------------------------------------------------------------- the switches

test('the switches and Remove reach the connector, with real booleans only', () => {
  remote.start(); remote.set({ on: false }); remote.set({ viewWhileLocked: true }); remote.set({ on: 'yes', viewWhileLocked: 1 }); remote.set(); remote.remove('c_x'); remote.removeAll();
  assert.deepEqual(did(made[0], 'setOn'), [['setOn', false]]); assert.deepEqual(did(made[0], 'setViewWhileLocked'), [['setViewWhileLocked', true]]);
  assert.deepEqual(did(made[0], 'remove'), [['remove', 'c_x']]); assert.equal(did(made[0], 'removeAll').length, 1);
});

// ---------------------------------------------------------------- the approval window

const ID = 'c_' + 'B'.repeat(22);
async function askForChange() {
  const k1 = vault.addKey({ name: 'Groq main', provider: 'groq', secret: 'gsk_FAKE1234567890abcdefghijklmnop' });
  addConnection(vault, { id: ID, name: 'Composio', redirectHost: 'client.example.com', access: 'manage' }); markLinked(vault, ID); setRemote(vault, { on: true });
  remote.start(); const { tools } = made[0].opts;
  const run = (tool, args) => tools.run({ connection: vault.read().remote.connections[0], tool, args, locked: false, viewWhileLocked: false });
  const r = await run('set_fallback_chain', { entries: [{ key: k1.id }] });
  return { r, result: async () => { for (let i = 0; i < 20; i++) await new Promise(x => setImmediate(x)); return run('get_change_result', { requestId: r.data?.requestId }); } };
}
test('what the person decided is in the audit trail, once', async () => {
  const { result } = await askForChange(); await result();
  assert.deepEqual(audits, [{ event: 'approval', agent: 'remote', agentLabel: 'Remote: Composio', action: 'set_chain', ok: true, reason: 'allowed' }]);
});
test('a yes in the approval window changes the chain', async () => {
  const { result } = await askForChange(); const out = await result();
  assert.match(JSON.stringify(out), /"allowed"/); assert.equal(asked.length, 1); assert.equal(vault.read().chain.length, 1);
});
test('a yes makes the rest of the window load again, not only the list of connections', async () => {
  const { result } = await askForChange(); await result(); assert.equal(keyChanges, 1);
});
test('the app passes that on to its window as a change to the keys', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.match(main, /keysChanged: \(\) => \{ updateTray\(\); send\('state:changed', \{ what: 'keys' \}\); \}/);
});
for (const [what, during] of [['the app locked', () => { locked = true; revision++; }], ['it locked and unlocked again, maybe into another profile', () => { revision += 2; }]])
  test(`a yes counts for nothing when ${what} while the window was open`, async () => {
    answer = async () => { during(); return { approved: true }; };
    const { result } = await askForChange(); locked = false; const out = await result();
    assert.match(JSON.stringify(out), /"refused"/); assert.equal(vault.read().chain.length, 0);
  });
test('one approval window at a time, shared with agents on this computer', async () => {
  limiter.start(); const { r } = await askForChange(); assert.match(JSON.stringify(r), /already waiting/); assert.equal(asked.length, 0);
});
