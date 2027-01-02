// The app's own connection to the relay. The relay here is a stand-in that can also misbehave.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { vaultFile } = await import('../src/core/paths.js');
const { createRemoteTools } = await import('../src/core/remote-tools.js');
const { ERRORS, connectText, linkText, profileIdOf } = await import('../src/core/remote-protocol.js');
const { addConnection, findConnection, identity, markLinked, publicRemote, removeConnection, setRemote } = await import('../src/core/remote-connections.js');
const { relayConfig, relayOrigin } = await import('../src/main/relay-config.js');
const { createRelayConnector } = await import('../src/main/relay-connector.js');

const HOST = 'mcp.example.test', MIN = 60_000, START = Date.parse('2026-12-31T12:00:00Z');
const cid = (n) => `c_${String(n).padStart(22, 'A')}`;
const REQ = '0123456789', CODE = 'ABCD0123EFGH4567';
const verify = (publicKey, text, signature) => crypto.verify(null, Buffer.from(text), crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' }), Buffer.from(signature, 'base64url'));

let vault, clock, sockets, fetches, opened, audits, changes, locked, answers, dice, app, tools, started;

/** Time that moves only when a test says so. */
function fakeClock() {
  let now = START, n = 0; const waiting = new Map();
  return {
    now: () => now,
    timers: { setTimeout: (fn, ms) => { waiting.set(++n, { fn, at: now + ms }); return n; }, clearTimeout: id => waiting.delete(id) },
    async pass(ms) {
      await settle();
      const end = now + ms;
      for (;;) {
        const next = [...waiting].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        waiting.delete(next[0]); now = Math.max(now, next[1].at); next[1].fn(); await settle();
      }
      now = end; await settle();
    },
    waiting
  };
}
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(r => setImmediate(r)); };

class FakeSocket {
  constructor(url) { this.url = String(url); this.readyState = 0; this.sent = []; sockets.push(this); }
  send(text) { if (this.readyState !== 1) throw new Error('not open'); this.sent.push(text); }
  close(code) { this.closedWith = code; this.drop(code ?? 1005); }
  drop(code = 1006) { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => this.onclose?.({ code })); }
  // what the relay does
  get json() { return this.sent.filter(x => x !== 'ping').map(x => JSON.parse(x)); }
  of(t) { return this.json.filter(m => m.t === t); }
  async say(m) { this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) }); await settle(); }
  async open() { this.readyState = 1; this.onopen?.({}); await this.say({ t: 'challenge', challenge: 'Y2hhbGxlbmdl', v: 1 }); }
  async ready(ids = publicRemote(vault).connections.map(c => c.id)) { await this.open(); await this.say({ t: 'ready', linked: ids }); }
  async call(over = {}) { const id = crypto.randomUUID(); await this.say({ t: 'call', id, connectionId: cid(1), tool: 'list_keys', args: {}, ...over }); return this.of('result').find(m => m.id === id); }
}

const request = (over = {}) => ({ clientName: 'Composio', redirectHost: 'client.example.com', redirectIsLoopback: false, mayManage: true, expiresAt: clock.now() + 9 * MIN, ...over });
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const last = () => sockets.at(-1);
const link = (n = 1, over = {}) => { addConnection(vault, { id: cid(n), name: `App ${n}`, redirectHost: 'client.example.com', access: 'view', ...over }, { now: clock.now() }); markLinked(vault, cid(n)); setRemote(vault, { on: true }); };

function make(over = {}) {
  tools = createRemoteTools({ vault, approver: async () => ({ approved: true }) });
  app = createRelayConnector({ getVault: () => vault, isLocked: () => locked, tools, host: HOST, appVersion: '9.9.9',
    openExternal: async url => { opened.push(url); }, audit: e => audits.push(e), onChange: () => { changes++; }, WebSocketImpl: FakeSocket,
    fetchImpl: async (url, opts) => { fetches.push({ url: String(url), opts, body: opts?.body ? JSON.parse(opts.body) : null }); const a = answers.shift(); if (a instanceof Error) throw a; return typeof a === 'function' ? a(fetches.at(-1)) : a; },
    now: clock.now, random: () => dice, timers: clock.timers, ...over });
  started.push(app);
  return app;
}
beforeEach(() => {
  fs.rmSync(vaultFile(), { force: true }); vault = new Vault().init();
  clock = fakeClock(); sockets = []; fetches = []; opened = []; audits = []; changes = 0; locked = false; answers = []; dice = 1; started = [];
});
afterEach(() => started.forEach(a => a.stop('quit')));

// ---------------------------------------------------------------- where the relay is

test('the relay host and link type are fixed, and only a separate copy of the app may change them', () => {
  assert.deepEqual(relayConfig({}), { host: 'mcp.infinitykeys.app', scheme: 'infinitykeys' });
  const env = { INFINITYKEYS_RELAY_HOST: 'mcp-test.infinitykeys.app', INFINITYKEYS_LINK_SCHEME: 'infinitykeys-testing' };
  assert.deepEqual(relayConfig(env), { host: 'mcp.infinitykeys.app', scheme: 'infinitykeys' }, 'the installed app ignores them');
  const own = { INFINITYKEYS_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'ik-relay-')) };
  assert.deepEqual(relayConfig({ ...env, ...own }), { host: 'mcp-test.infinitykeys.app', scheme: 'infinitykeys-testing' });
  for (const bad of ['evil.example/x', 'user@evil.example', 'a b', 'https://evil.example', '']) assert.equal(relayConfig({ ...own, INFINITYKEYS_RELAY_HOST: bad }).host, 'mcp.infinitykeys.app', bad);
  for (const bad of ['https', 'javascript', 'infinitykeys-', 'INFINITYKEYS', 'file']) assert.equal(relayConfig({ ...own, INFINITYKEYS_LINK_SCHEME: bad }).scheme, 'infinitykeys', bad);
});
test('only a relay on this computer is reached without encryption', () => {
  assert.equal(relayOrigin('mcp.infinitykeys.app'), 'https://mcp.infinitykeys.app');
  assert.equal(relayOrigin('127.0.0.1:8787'), 'http://127.0.0.1:8787');
  assert.equal(relayOrigin('localhost:8787'), 'http://localhost:8787');
  assert.equal(relayOrigin('localhost.evil.example'), 'https://localhost.evil.example');
  assert.equal(relayOrigin('127.0.0.1.evil.example'), 'https://127.0.0.1.evil.example');
});

// ---------------------------------------------------------------- connecting

test('nothing linked: no contact with the relay', async () => {
  make().start(); await clock.pass(60 * MIN); app.wake(); app.lockChanged(); await settle();
  assert.equal(sockets.length + fetches.length, 0);
  assert.equal(app.status(), 'off');
  assert.equal(vault.read().remote.publicKey, '', 'and no key pair is made');
});
test('it signs the challenge for its own host only', async () => {
  link(); make().start(); await settle();
  const { publicKey, profileId } = identity(vault);
  assert.equal(last().url, `wss://${HOST}/app?profile=${profileId}`);
  assert.equal(app.status(), 'connecting');
  await last().open();
  const [hello] = last().json;
  assert.deepEqual({ ...hello, signature: '' }, { t: 'hello', v: 1, publicKey, signature: '', appVersion: '9.9.9', locked: false });
  assert.ok(verify(publicKey, connectText({ host: HOST, challenge: 'Y2hhbGxlbmdl' }), hello.signature));
  assert.ok(!JSON.stringify(last().sent).includes(identity(vault).privateKey));
  await last().say({ t: 'ready', linked: [cid(1)] });
  assert.equal(app.status(), 'online');
});
test('it proves itself once per connection, and only to a sound challenge', async () => {
  link(); make().start(); await settle(); await last().open();
  await last().say({ t: 'challenge', challenge: 'c2Vjb25k', v: 1 });
  assert.equal(last().of('hello').length, 1, 'a second challenge is ignored');
  last().drop(); await clock.pass(1000);
  last().readyState = 1; await last().say({ t: 'challenge', challenge: 'one\ntwo', v: 1 });
  assert.equal(last().of('hello').length, 0, 'a line break could pose as another field');
  for (const bad of [{ challenge: 'x'.repeat(300), v: 1 }, { challenge: 'YQ', v: 2 }, { challenge: 7, v: 1 }, { challenge: '', v: 1 }]) {
    app.wake(); await settle(); last().readyState = 1; await last().say({ t: 'challenge', ...bad });
    assert.equal(last().of('hello').length, 0, JSON.stringify(bad).slice(0, 40));
  }
});
test('nothing is answered before the relay says ready', async () => {
  link(); make().start(); await settle(); await last().open();
  assert.equal(await last().call(), undefined);
  assert.equal(audits.length, 0);
});
test('it reconnects 1 s, 2 s, 4 s … up to 5 minutes, each times 0.5 to 1 at random', async () => {
  link(); make().start(); await settle();
  for (const wait of [1, 2, 4, 8, 16, 32, 64, 128, 256, 300, 300]) {
    const n = sockets.length;
    last().drop(); await settle();
    assert.equal(app.status(), 'waiting');
    await clock.pass(wait * 1000 - 1); assert.equal(sockets.length, n, `not before ${wait} s`);
    await clock.pass(1); assert.equal(sockets.length, n + 1, `after ${wait} s`);
  }
  dice = 0; last().drop(); await settle(); const n = sockets.length;
  await clock.pass(149_999); assert.equal(sockets.length, n);
  await clock.pass(1); assert.equal(sockets.length, n + 1, 'half the wait at the lowest');
});
test('a connection that lasted starts the waits again from 1 s; one that dropped at once does not', async () => {
  link(); make().start(); await settle();
  last().drop(); await clock.pass(1000); last().drop(); await clock.pass(2000);
  await last().ready(); last().drop(); await settle(); let n = sockets.length;
  await clock.pass(3999); assert.equal(sockets.length, n, 'still counting up'); await clock.pass(1); assert.equal(sockets.length, n + 1);
  await last().ready(); await clock.pass(MIN); await last().say('pong'); last().drop(); await settle(); n = sockets.length;
  await clock.pass(1000); assert.equal(sockets.length, n + 1);
});
test('a relay that never finishes connecting is given up after 15 s', async () => {
  link(); make().start(); await settle(); const first = last();
  await clock.pass(14_999); assert.equal(first.readyState, 0);
  await clock.pass(1); assert.equal(first.readyState, 3); assert.equal(app.status(), 'waiting');
});
test('a socket that cannot be opened is tried again, not left waiting for a wake', async () => {
  let fail = true;
  class Sometimes extends FakeSocket { constructor(url) { if (fail) { fail = false; throw new Error('no network'); } super(url); } }
  link(); make({ WebSocketImpl: Sometimes }).start(); await settle();
  assert.equal(sockets.length, 0); assert.equal(app.status(), 'waiting');
  await clock.pass(999); assert.equal(sockets.length, 0);
  await clock.pass(1); assert.equal(sockets.length, 1); assert.equal(app.status(), 'connecting');
  await last().ready(); assert.equal(app.status(), 'online');
});
test('if saving the relay’s list fails while connecting, the app still gives up and retries after 15 s', async () => {
  link(); addConnection(vault, { id: cid(2), name: 'Half', redirectHost: 'x.example', access: 'view' }, { now: clock.now() });
  make().start(); await settle(); const first = last();
  await first.open();
  const real = vault.mutate.bind(vault);
  vault.mutate = (...args) => { vault.mutate = real; throw new Error('disk full'); };
  await first.say({ t: 'ready', linked: [cid(1), cid(2)] });
  assert.equal(app.status(), 'connecting'); assert.equal(findConnection(vault, cid(2)).linked, false);
  await clock.pass(14_999); assert.equal(first.readyState, 1);
  await clock.pass(1); assert.equal(first.readyState, 3); assert.equal(app.status(), 'waiting');
  await clock.pass(1000); assert.equal(sockets.length, 2);
  await last().ready([cid(1), cid(2)]);
  assert.equal(app.status(), 'online'); assert.equal(findConnection(vault, cid(2)).linked, true);
});
test('a connection that stays up for 10 s starts the waits again from 1 s, before the first pong too', async () => {
  link(); make().start(); await settle(); await last().ready();
  last().drop(); await settle(); await clock.pass(1000); await last().ready();
  last().drop(); await settle(); await clock.pass(2000); await last().ready();
  const third = last();
  await clock.pass(9_999); third.drop(); await settle(); const n = sockets.length;
  await clock.pass(3999); assert.equal(sockets.length, n, 'dropped before 10 s: still counting up');
  await clock.pass(1); assert.equal(sockets.length, n + 1);
  await last().ready(); const fourth = last();
  await clock.pass(10_000); fourth.drop(); await settle();
  await clock.pass(999); assert.equal(sockets.length, n + 1, 'dropped after 10 s: back to 1 s');
  await clock.pass(1); assert.equal(sockets.length, n + 2);
});
test('no pong in 15 s means reconnect', async () => {
  link(); make().start(); await settle(); await last().ready(); const first = last();
  await clock.pass(MIN); assert.equal(first.sent.at(-1), 'ping'); await first.say('pong');
  await clock.pass(MIN); assert.equal(first.sent.filter(x => x === 'ping').length, 2);
  await clock.pass(14_999); assert.equal(app.status(), 'online');
  await clock.pass(1); assert.equal(first.readyState, 3);
  await clock.pass(1000); assert.equal(sockets.length, 2);
});
test('waking reconnects at once, and the old socket no longer counts', async () => {
  link(); make().start(); await settle(); await last().ready(); const old = last();
  app.wake(); await settle();
  assert.equal(sockets.length, 2); assert.equal(old.readyState, 3);
  await last().ready(); assert.equal(app.status(), 'online');
  await clock.pass(5000); assert.equal(sockets.length, 2, 'the old one closing does not start another');
  last().drop(); await settle(); app.wake(); await settle(); assert.equal(sockets.length, 3, 'also while waiting to retry');
  await clock.pass(5000); assert.equal(sockets.length, 3);
  last().drop(); await clock.pass(1000); last().drop(); await clock.pass(2000); app.wake(); await settle(); last().drop(); const n = sockets.length;
  await clock.pass(1000); assert.equal(sockets.length, n + 1, 'and the waits start again from 1 s');
});
test('another copy of this profile took over: it steps back instead of fighting for the place', async () => {
  link(); make().start(); await settle(); await last().ready();
  last().drop(4409); await clock.pass(299_999); assert.equal(sockets.length, 1);
  await clock.pass(1); assert.equal(sockets.length, 2);
});
test('forgotten by the relay (close code 4404): say so and stop retrying', async () => {
  link(); addConnection(vault, { id: cid(2), name: 'Half', redirectHost: 'x.example', access: 'view' }, { now: clock.now() });
  addConnection(vault, { id: cid(3), name: 'Gone', redirectHost: 'x.example', access: 'view' }, { now: clock.now() }); removeConnection(vault, cid(3));
  make().start(); await settle(); await last().open(); last().drop(4404); await settle();
  assert.equal(app.status(), 'unlinked');
  assert.deepEqual(vault.read().remote.removals, [], 'nothing is left to remove there');
  assert.deepEqual(publicRemote(vault).connections.map(c => c.id), [cid(1)], 'a link that was never finished is dropped');
  assert.deepEqual(app.lost(), [cid(1)]);
  await clock.pass(60 * MIN); app.wake(); await settle(); assert.equal(sockets.length, 1);
  app.remove(cid(1)); await clock.pass(MIN); assert.equal(sockets.length, 1, 'there is nobody to tell');
  assert.equal(app.status(), 'off'); assert.deepEqual(vault.read().remote.removals, []);
  answers = [reply(200, request()), reply(200, request()), reply(200, { finishCode: CODE })];
  await app.readRequest(REQ); await app.approve(REQ, 'view');
  assert.equal(sockets.length, 2, 'the next link starts it again');
});
test('a connection the relay no longer has is reported, not hidden', async () => {
  link(1); link(2); make().start(); await settle(); await last().ready([cid(2)]);
  assert.deepEqual(app.lost(), [cid(1)]); assert.equal(publicRemote(vault).connections.length, 2);
  await last().say({ t: 'ready', linked: [] }); assert.deepEqual(app.lost(), [cid(1)], 'it says so once per connection');
  app.remove(cid(1)); assert.deepEqual(app.lost(), []);
});

// ---------------------------------------------------------------- calls

test('a call is answered from the vault, and the connection shows when it was last used', async () => {
  link(); vault.addKey({ name: 'Main', provider: 'groq', secret: 'gsk_abcdefghijklmnop' });
  make().start(); await settle(); await last().ready();
  const drawn = changes, r = await last().call();
  assert.equal(r.ok, true); assert.equal(r.data.keys[0].name, 'Main'); assert.equal(changes, drawn + 1, 'an open screen shows it');
  await last().call(); assert.equal(changes, drawn + 1, 'not again for every call');
  assert.ok(!JSON.stringify(last().sent).includes('gsk_abcdefghijklmnop'));
  assert.equal(findConnection(vault, cid(1)).lastUsedAt, new Date(clock.now()).toISOString());
});
test('a call for an unknown connection is refused and runs nothing', async () => {
  link(); let ran = 0; make({ tools: { run: async () => { ran++; return { ok: true, data: {} }; } } }).start(); await settle(); await last().ready();
  const r = await last().call({ connectionId: cid(9) });
  assert.deepEqual({ ...r, id: '' }, { t: 'result', id: '', ok: false, code: 'removed', message: ERRORS.removed }); assert.equal(ran, 0);
});
test('an approved connection whose browser never finished gets nothing', async () => {
  link(); addConnection(vault, { id: cid(2), name: 'Half', redirectHost: 'x.example', access: 'view' }, { now: clock.now() });
  make().start(); await settle(); await last().ready([cid(1)]);
  assert.equal((await last().call({ connectionId: cid(2) })).code, 'removed');
  await last().say({ t: 'linked', connectionId: cid(2) });
  assert.equal(findConnection(vault, cid(2)).linked, true);
  assert.equal((await last().call({ connectionId: cid(2) })).ok, true);
});
test('a link finished while the app was away counts on the next connection; one never finished is dropped after 10 minutes', async () => {
  link(); for (const n of [2, 3]) addConnection(vault, { id: cid(n), name: 'New', redirectHost: 'x.example', access: 'view' }, { now: clock.now() });
  make(); await clock.pass(11 * MIN); app.start(); await settle(); await last().ready([cid(1), cid(2)]);
  assert.deepEqual(publicRemote(vault).connections.map(c => c.id), [cid(1), cid(2)]);
  assert.deepEqual(last().of('remove'), [{ t: 'remove', connectionId: cid(3) }]);
});
test('an unfinished link is also dropped while the app stays connected', async () => {
  link(); addConnection(vault, { id: cid(2), name: 'New', redirectHost: 'x.example', access: 'view' }, { now: clock.now() });
  make().start(); await settle(); await last().ready([cid(1)]);
  for (let i = 0; i < 11; i++) { await clock.pass(MIN); await last().say('pong'); }
  assert.deepEqual(publicRemote(vault).connections.map(c => c.id), [cid(1)]);
  assert.equal(last().of('remove')[0].connectionId, cid(2));
});
test('the relay cannot raise access: the vault\'s level is used', async () => {
  link(); make().start(); await settle(); await last().ready();
  const args = { entries: [{ key: 'x' }] };
  assert.equal((await last().call({ tool: 'set_fallback_chain', args, access: 'manage', connection: { access: 'manage' } })).code, 'view_only');
});
test('while locked: refused, unless view-only answers are allowed', async () => {
  link(); locked = true; make().start(); await settle(); await last().ready();
  assert.equal(last().of('hello')[0].locked, true);
  assert.equal((await last().call()).code, 'locked');
  app.setViewWhileLocked(true); assert.equal((await last().call()).ok, true);
  app.setViewWhileLocked(false); assert.equal((await last().call()).code, 'locked');
});
test('lock and unlock are reported', async () => {
  link(); make().start(); await settle(); await last().ready();
  locked = true; app.lockChanged(); locked = false; app.lockChanged(); await settle();
  assert.deepEqual(last().of('state'), [{ t: 'state', locked: true }, { t: 'state', locked: false }]);
});
test('every call is audited with its connection name and no content', async () => {
  link(1, { name: 'Composio' }); vault.addKey({ name: 'Private name', provider: 'groq', secret: 'gsk_abcdefghijklmnop' });
  make().start(); await settle(); await last().ready();
  await last().call({ args: { provider: 'groq' } }); await last().call({ tool: 'check_all_keys' }); await last().call({ connectionId: cid(9) }); await last().call({ tool: 'gsk_nope'.repeat(50) });
  const who = { agent: 'remote', agentLabel: 'Remote: Composio' };
  assert.deepEqual(audits, [{ event: 'remote_call', ...who, tool: 'list_keys', ok: true, code: 'ok' }, { event: 'remote_call', ...who, tool: 'check_all_keys', ok: false, code: 'view_only' },
    { event: 'remote_call', agent: 'remote', agentLabel: 'Remote: unknown connection', tool: 'list_keys', ok: false, code: 'removed' }, { event: 'remote_call', ...who, tool: 'unknown', ok: false, code: 'unknown_tool' }]);
});
test('a relay that stops counting cannot flood the app', async () => {
  link(); let ran = 0; make({ tools: { run: async () => { ran++; return { ok: true, data: {} }; } } }).start(); await settle(); await last().ready();
  let r; for (let i = 0; i < 130; i++) r = await last().call();
  assert.equal(ran, 120); assert.equal(r.code, 'too_many'); assert.equal(audits.length, 120, 'and cannot flush the audit trail');
  await clock.pass(MIN); assert.equal((await last().call()).ok, true);
});
test('nor can it push older entries out of the audit trail by asking all day', async () => {
  link(); make({ tools: { run: async () => ({ ok: true, data: {} }) } }).start(); await settle(); await last().ready();
  let r; for (let i = 0; i < 2001; i++) { if (i && i % 120 === 0) { await clock.pass(MIN); await last().say('pong'); last().sent.length = 0; } r = await last().call(); }
  assert.equal(r.code, 'too_many'); assert.equal(audits.length, 2000, 'twice what the relay allows in a day');
  await clock.pass(24 * 60 * MIN); await last().ready(); assert.equal((await last().call()).ok, true, 'and a new day is a new day');
});
test('news about a link that is already known changes nothing on screen', async () => {
  link(); make().start(); await settle(); await last().ready(); const drawn = changes;
  for (let i = 0; i < 50; i++) await last().say({ t: 'linked', connectionId: cid(1) });
  assert.equal(changes, drawn); assert.deepEqual(last().of('remove'), []);
});
test('a relay that floods the app is dropped for at least a minute, whatever it sends', async () => {
  for (const m of [{ t: 'linked', connectionId: cid(1) }, 'pong', '{', { t: 'call', id: 'x', connectionId: cid(1), tool: 'list_keys', args: {} }]) {
    link(); make().start(); await settle(); await last().ready(); await clock.pass(MIN); const sock = last(), had = sockets.length;
    for (let i = 0; i < 1200; i++) sock.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
    await settle(); assert.equal(app.status(), 'online', 'a busy relay is fine');
    dice = 0; sock.onmessage({ data: '{}' }); await settle(); assert.equal(app.status(), 'waiting'); assert.equal(sock.closedWith, 1000);
    await clock.pass(59_000); assert.equal(sockets.length, had); await clock.pass(MIN); assert.equal(sockets.length, had + 1); dice = 1;
    app.stop('quit'); app.removeAll(); vault.mutate(d => { d.remote.removals = []; });
  }
});
test('a link the relay has and this computer does not is removed there', async () => {
  link(); make().start(); await settle(); await last().ready([cid(1), cid(7), 'c_bad', null]);
  assert.deepEqual(last().of('remove'), [{ t: 'remove', connectionId: cid(7) }]);
  await last().say({ t: 'linked', connectionId: cid(8) });
  assert.deepEqual(last().of('remove').at(-1), { t: 'remove', connectionId: cid(8) });
  assert.deepEqual(publicRemote(vault).connections.map(c => c.id), [cid(1)]);
});
test('a call still running when the app locks is not answered, unless locked answers are allowed', async () => {
  link(1, { access: 'manage' }); let finish; make({ tools: { run: () => new Promise(r => { finish = r; }) } }).start(); await settle(); await last().ready();
  const during = async (tool, viewWhileLocked) => {
    const id = crypto.randomUUID(); locked = false; app.setViewWhileLocked(viewWhileLocked);
    await last().say({ t: 'call', id, connectionId: cid(1), tool, args: {} }); locked = true; app.lockChanged(); finish({ ok: true, data: { name: 'Private' } }); await settle();
    return last().of('result').find(m => m.id === id);
  };
  for (const [tool, allow] of [['list_keys', false], ['check_all_keys', false], ['check_all_keys', true]]) { const r = await during(tool, allow); assert.equal(r.code, 'locked', tool); assert.ok(!JSON.stringify(r).includes('Private')); }
  assert.equal((await during('list_keys', true)).ok, true); assert.equal(audits.filter(a => a.code === 'locked').length, 3);
});
test('broken or oversized relay messages are ignored', async () => {
  link(); make().start(); await settle(); await last().ready(); const before = last().sent.length;
  for (const m of ['{', 'null', '[]', '7', '""', '{"t":"nope"}', '{"t":"call"}', '{"t":"call","id":5,"connectionId":{},"tool":[]}', '{"t":"linked"}', '{"t":"linked","connectionId":"__proto__"}', '{"t":"removed","connectionId":7}', '{"t":"ready","linked":"x"}',
    JSON.stringify({ t: 'call', id: crypto.randomUUID(), connectionId: cid(1), tool: 'list_keys', args: { q: 'x'.repeat(1024 * 1024) } })]) await last().say(m);
  last().onmessage({ data: new ArrayBuffer(8) }); await settle();
  assert.equal(last().sent.length, before); assert.equal(app.status(), 'online');
  assert.equal((await last().call({ args: null })).code, 'bad_args'); assert.equal((await last().call()).ok, true);
});
test('a tool that throws answers with the fixed sentence, and a broken audit or screen changes nothing', async () => {
  link(); make({ tools: { run: async () => { throw new Error('gsk_secret'); } }, audit: () => { throw new Error('disk full'); }, onChange: () => { throw new Error('no window'); } }).start(); await settle(); await last().ready();
  const r = await last().call(); assert.equal(r.code, 'failed'); assert.equal(r.message, ERRORS.failed);
});
test('an answer that comes after the connection dropped is not sent on the next one', async () => {
  link(); let finish; make({ tools: { run: () => new Promise(r => { finish = r; }) } }).start(); await settle(); await last().ready();
  await last().call(); const first = last(); first.drop(); await clock.pass(1000); await last().ready();
  finish({ ok: true, data: {} }); await settle(); assert.equal(last().of('result').length, 0);
});
test('a connection removed while its call runs gets no answer from it', async () => {
  link(); link(2); let finish; make({ tools: { run: () => new Promise(r => { finish = r; }) } }).start(); await settle(); await last().ready();
  const id = 'call-1'; await last().say({ t: 'call', id, connectionId: cid(1), tool: 'list_keys', args: {} });
  app.remove(cid(1)); finish({ ok: true, data: { secret: 1 } }); await settle();
  assert.deepEqual(last().of('result'), [{ t: 'result', id, ok: false, code: 'removed', message: ERRORS.removed }]);
});
test('a finished dialog answers after a reconnect', async () => {
  link(1, { access: 'manage' }); const k = vault.addKey({ name: 'Main', provider: 'groq', secret: 'gsk_abcdefghijklmnop' });
  make().start(); await settle(); await last().ready();
  const asked = await last().call({ tool: 'set_fallback_chain', args: { entries: [{ key: k.id }] } });
  assert.equal(asked.data.state, 'waiting_for_approval');
  last().drop(); await clock.pass(1000); await last().ready();
  assert.equal((await last().call({ tool: 'get_change_result', args: { requestId: asked.data.requestId } })).data.state, 'allowed');
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [k.id]);
});

// ---------------------------------------------------------------- removing and switching off

test('Remove works offline and is delivered on the next connection, then contact ends', async () => {
  link(); make().start(); await settle(); last().drop(); await settle();
  app.remove(cid(1));
  assert.deepEqual(publicRemote(vault).connections, []);
  await clock.pass(1000); await last().ready([cid(1)]);
  assert.deepEqual(last().of('remove'), [{ t: 'remove', connectionId: cid(1) }]);
  assert.equal((await last().call()).code, 'removed', 'a call in between is refused');
  await last().say({ t: 'removed', connectionId: cid(1) });
  assert.deepEqual(vault.read().remote.removals, []); assert.equal(last().readyState, 3); assert.equal(app.status(), 'off');
  const n = sockets.length; await clock.pass(60 * MIN); assert.equal(sockets.length, n);
});
test('Remove while online is sent at once, and asked again until the relay confirms', async () => {
  link(1); link(2); make().start(); await settle(); await last().ready(); app.remove(cid(1)); await settle();
  assert.equal(last().of('remove').length, 1);
  await clock.pass(MIN); assert.equal(last().of('remove').length, 2); await last().say('pong');
  await last().say({ t: 'removed', connectionId: cid(1) }); await clock.pass(MIN);
  assert.equal(last().of('remove').length, 2); assert.equal(app.status(), 'online');
});
test('Remove all ends every connection', async () => {
  link(1); link(2); make().start(); await settle(); await last().ready(); app.removeAll(); await settle();
  assert.deepEqual(last().of('remove').map(m => m.connectionId), [cid(1), cid(2)]);
});
test('switched off: calls stop, but a waiting removal is still delivered', async () => {
  link(1); link(2); make().start(); await settle(); await last().ready(); last().drop(); await settle();
  app.remove(cid(1)); app.setOn(false); await clock.pass(1000); await last().ready([cid(1), cid(2)]);
  assert.equal(last().of('remove')[0].connectionId, cid(1));
  assert.equal((await last().call({ connectionId: cid(2) })).code, 'off');
  await last().say({ t: 'removed', connectionId: cid(1) });
  assert.deepEqual(last().json.at(-1), { t: 'bye', reason: 'off' }); assert.equal(last().readyState, 3);
  await clock.pass(60 * MIN); assert.equal(sockets.length, 2); assert.equal(app.status(), 'off');
  app.setOn(true); await settle(); assert.equal(sockets.length, 3); assert.equal(app.status(), 'connecting');
});
test('switching off says goodbye and stays off after a restart', async () => {
  link(); make().start(); await settle(); await last().ready(); app.setOn(false); await settle();
  assert.deepEqual(last().json.at(-1), { t: 'bye', reason: 'off' }); assert.equal(app.status(), 'off');
  make().start(); await settle(); assert.equal(sockets.length, 1);
});
test('a removal is in the audit trail by name', async () => {
  link(1, { name: 'Composio' }); link(2); make(); app.remove(cid(9)); app.remove(cid(1)); app.removeAll();
  const who = { event: 'remote_removed', agent: 'app', agentLabel: 'InfinityKeys app', ok: true };
  assert.deepEqual(audits, [{ ...who, connection: 'Composio' }, { ...who, connection: 'all' }]);
});
test('data removed elsewhere in the app is passed on', async () => {
  link(); make().start(); await settle(); await last().ready();
  removeConnection(vault, cid(1)); app.sync(); await settle();
  assert.equal(last().of('remove').length, 1);
});
test('stopping says why, and nothing starts again', async () => {
  for (const reason of ['profile', 'quit']) {
    link(reason === 'quit' ? 2 : 1); make().start(); await settle(); await last().ready();
    app.stop(reason); await settle(); const n = sockets.length;
    assert.deepEqual(last().json.at(-1), { t: 'bye', reason });
    app.wake(); app.sync(); app.lockChanged(); await clock.pass(10 * MIN); assert.equal(sockets.length, n); assert.equal(app.status(), 'off');
  }
});
test('an answer still being made when the profile changes touches nothing', async () => {
  link(); let finish; make({ tools: { run: () => new Promise(r => { finish = r; }) } }).start(); await settle(); await last().ready();
  await last().call(); app.stop('profile'); finish({ ok: true, data: {} }); await settle();
  assert.equal(findConnection(vault, cid(1)).lastUsedAt, null); assert.equal(last().of('result').length, 0); assert.equal(audits.length, 0, 'the audit trail is the next profile\'s by now');
});
test('a vault that cannot be read stops nothing else', async () => {
  make({ getVault: () => { throw new Error('sealed'); } });
  app.start(); app.wake(); app.lockChanged(); app.sync(); app.stop('quit'); assert.equal(app.status(), 'off'); assert.equal(sockets.length, 0);
});

// ---------------------------------------------------------------- linking

test('a request is read from our host only, and cleaned before it is shown', async () => {
  make(); answers = [reply(200, request({ clientName: 'Com\u202eposio\nHost: ok', extra: 'x' }))];
  assert.deepEqual(await app.readRequest('01234-56789'), { requestId: REQ, clientName: 'Com posio Host: ok', redirectHost: 'client.example.com', redirectIsLoopback: false, mayManage: true });
  const [f] = fetches; assert.equal(f.url, `https://${HOST}/connect/request/${REQ}`); assert.equal(f.opts.redirect, 'error'); assert.ok(f.opts.signal instanceof AbortSignal);
  assert.equal(vault.read().remote.publicKey, '', 'looking makes no key pair'); assert.equal(sockets.length, 0);
});
test('whether the address is this computer is decided here, not by the relay', async () => {
  make();
  answers = [reply(200, request({ redirectHost: 'evil.example', redirectIsLoopback: true }))];
  assert.equal((await app.readRequest(REQ)).redirectIsLoopback, false, 'the relay says local, the address is not');
  answers = [reply(200, request({ redirectHost: '127.0.0.1:5000', redirectIsLoopback: false })), reply(200, request({ redirectHost: '127.0.0.1:5000', redirectIsLoopback: false })), reply(200, { finishCode: CODE })];
  assert.equal((await app.readRequest(REQ)).redirectIsLoopback, true, 'the relay says remote, the address is local');
  await app.approve(REQ, 'view');
  assert.ok(opened.at(-1).startsWith(`https://${HOST}/connect/finish?request=${REQ}#`));
});
test('a code that cannot be right is never sent', async () => {
  make(); for (const bad of ['', 'abc', '../../app', '0123456789A', null, {}, 'UUUUUUUUUU']) await assert.rejects(app.readRequest(bad), /code/i);
  assert.equal(fetches.length, 0);
});
test('plain words for each way reading a request can fail', async () => {
  make();
  for (const [a, re] of [[reply(410, { error: 'over' }), /no longer works/], [reply(429, { error: 'too_many' }), /Wait a minute/], [new Error('ENOTFOUND mcp'), /Check your internet/], [new Response('<html>', { status: 200 }), /Check your internet/],
    [reply(200, request({ redirectHost: 'a b' })), /Check your internet/], [reply(200, request({ clientName: 7 })), /Check your internet/], [reply(200, request({ expiresAt: 'soon' })), /Check your internet/], [reply(500, { error: 'constructor' }), /Check your internet/],
    [new Response(JSON.stringify(request({ clientName: 'x'.repeat(200_000) }))), /Check your internet/]]) { answers = [a]; await assert.rejects(app.readRequest(REQ), re); }
});
test('approve saves the connection, signs, and opens the finish page on our host', async () => {
  make(); answers = [reply(200, request()), reply(200, request()), reply(200, { finishCode: CODE })];
  await app.readRequest(REQ); const r = await app.approve(REQ, 'manage');
  assert.deepEqual(r, { finishCode: CODE });
  const [c] = publicRemote(vault).connections;
  assert.deepEqual({ ...c, id: '', createdAt: '' }, { id: '', name: 'Composio', redirectHost: 'client.example.com', access: 'manage', createdAt: '', lastUsedAt: null, linked: false });
  assert.match(c.id, /^c_[A-Za-z0-9_-]{22}$/); assert.equal(publicRemote(vault).on, true);
  const sent = fetches[2]; assert.equal(sent.url, `https://${HOST}/connect/approve`); assert.equal(sent.opts.method, 'POST'); assert.equal(sent.opts.redirect, 'error');
  const { publicKey, profileId } = identity(vault), { signature, ...rest } = sent.body;
  assert.deepEqual(rest, { requestId: REQ, publicKey, connectionId: c.id, access: 'manage', redirectHost: 'client.example.com', expiresAt: START + 9 * MIN });
  assert.ok(verify(publicKey, linkText({ host: HOST, requestId: REQ, redirectHost: 'client.example.com', access: 'manage', connectionId: c.id, expiresAt: START + 9 * MIN }), signature));
  assert.deepEqual(opened, [`https://${HOST}/connect/finish?request=${REQ}#${CODE}`]);
  assert.equal(profileId, profileIdOf(publicKey)); assert.equal(last().url, `wss://${HOST}/app?profile=${profileId}`);
  assert.deepEqual(audits, [{ event: 'remote_approved', agent: 'app', agentLabel: 'InfinityKeys app', ok: true, connection: 'Composio', host: 'client.example.com', access: 'manage' }]);
});
test('details changed between showing and approving are refused', async () => {
  for (const change of [{ redirectHost: 'evil.example' }, { redirectHost: '127.0.0.1:5000' }, { clientName: 'Other' }, { mayManage: false }, { expiresAt: START + 8 * MIN }]) {
    make(); fetches = []; answers = [reply(200, request()), reply(200, request(change))];
    await app.readRequest(REQ); await assert.rejects(app.approve(REQ, 'view'), /changed/);
    assert.equal(fetches.length, 2, 'no signature sent'); assert.deepEqual(publicRemote(vault).connections, []);
  }
});
test('only the request on screen can be approved, once, with an allowed access level', async () => {
  make(); await assert.rejects(app.approve(REQ, 'view'), /no longer works/);
  answers = [reply(200, request({ mayManage: false }))]; await app.readRequest(REQ);
  await assert.rejects(app.approve(REQ, 'manage'), /View only/); await assert.rejects(app.approve(REQ, 'admin'), /./); await assert.rejects(app.approve('9876543210', 'view'), /no longer works/);
  assert.equal(fetches.length, 1);
  answers = [reply(200, request({ mayManage: false })), reply(200, { finishCode: CODE })]; const first = app.approve(REQ, 'view'); await assert.rejects(app.approve(REQ, 'view'), /no longer works/); await first;
  await assert.rejects(app.approve(REQ, 'view'), /no longer works/); assert.equal(publicRemote(vault).connections.length, 1);
});
test('a failed approve leaves no connection behind', async () => {
  for (const [a, re, told] of [[reply(409, { error: 'full' }), /10 connections/, false], [reply(429, { error: 'crowded' }), /Try again tomorrow/, false], [reply(410, { error: 'over' }), /no longer works/, false], [reply(403, { error: 'refused' }), /changed/, false], [reply(429, { error: 'too_many' }), /Wait a minute/, false],
    [new Error('timeout'), /Check your internet/, true], [reply(200, { finishCode: 'short' }), /Check your internet/, true], [reply(500, { error: 'failed' }), /Check your internet/, true]]) {
    make(); answers = [reply(200, request()), reply(200, request()), a];
    await app.readRequest(REQ); await assert.rejects(app.approve(REQ, 'view'), re);
    const r = vault.read().remote; assert.deepEqual(r.connections, []); assert.equal(r.on, false); assert.deepEqual(opened, []);
    assert.equal(r.removals.length, told ? 1 : 0, 'the relay is told only if it may hold its half'); assert.equal(sockets.length, told ? 1 : 0); sockets = [];
    vault.mutate(d => { d.remote.removals = []; }); app.stop('quit');
  }
});
test('after a failure that can pass, the same request can be approved again', async () => {
  make(); answers = [reply(200, request()), reply(200, request()), reply(409, { error: 'full' }), reply(200, request()), reply(200, { finishCode: CODE })];
  await app.readRequest(REQ); await assert.rejects(app.approve(REQ, 'view')); assert.deepEqual(await app.approve(REQ, 'view'), { finishCode: CODE });
});
test('an eleventh connection is refused before anything is sent', async () => {
  for (let n = 1; n <= 10; n++) link(n);
  make(); answers = [reply(200, request()), reply(200, request())]; await app.readRequest(REQ); await assert.rejects(app.approve(REQ, 'view'), /10 connections/); assert.equal(fetches.length, 2);
});
test('locking while a request is being approved stops it before anything is signed', async () => {
  make(); answers = [reply(200, request()), () => { locked = true; return reply(200, request()); }];
  await app.readRequest(REQ); await assert.rejects(app.approve(REQ, 'view'), /locked/); assert.equal(fetches.length, 2); assert.deepEqual(publicRemote(vault).connections, []);
});
test('Cancel, Remove or a lock while the approval is on its way ends the link, here and at the relay', async () => {
  const unlockAgain = () => { locked = true; app.lockChanged(); locked = false; app.lockChanged(); };
  for (const [end, re] of [[() => app.cancel(), /no longer works/], [() => app.remove(publicRemote(vault).connections[0].id), /no longer works/], [() => app.removeAll(), /no longer works/], [() => { locked = true; app.lockChanged(); }, /locked/], [unlockAgain, /no longer works/]]) {
    make(); sockets = []; opened = []; audits = []; answers = [reply(200, request()), reply(200, request()), () => { end(); return reply(200, { finishCode: CODE }); }];
    await app.readRequest(REQ); await assert.rejects(app.approve(REQ, 'manage'), re); locked = false;
    const r = vault.read().remote; assert.deepEqual([r.connections, r.on, opened, r.removals.length], [[], false, [], 1], String(end));
    assert.ok(!audits.some(a => a.event === 'remote_approved'));
    await settle(); await last().ready([r.removals[0]]); assert.deepEqual(last().of('remove').at(-1), { t: 'remove', connectionId: r.removals[0] });
    vault.mutate(d => { d.remote.removals = []; }); app.stop('quit');
  }
});
test('Cancel before anything was signed sends nothing', async () => {
  make(); answers = [reply(200, request()), () => { app.cancel(); return reply(200, request()); }];
  await app.readRequest(REQ); await assert.rejects(app.approve(REQ, 'view'), /no longer works/); assert.equal(fetches.length, 2); assert.deepEqual(vault.read().remote.removals, []);
  await assert.rejects(app.approve(REQ, 'view'), /no longer works/, 'nor can it be approved later');
});
test('Cancel after the link was made leaves it alone', async () => {
  make(); answers = [reply(200, request()), reply(200, request()), reply(200, { finishCode: CODE })];
  await app.readRequest(REQ); await app.approve(REQ, 'view'); app.cancel(); assert.equal(publicRemote(vault).connections.length, 1);
});
test('stopping forgets the request on screen, and an approval still on its way is not saved', async () => {
  make(); answers = [reply(200, request())]; await app.readRequest(REQ); app.stop('profile'); await assert.rejects(app.approve(REQ, 'view'), /no longer works/);
  make(); answers = [reply(200, request()), () => { app.stop('profile'); return reply(200, request()); }]; await app.readRequest(REQ);
  await assert.rejects(app.approve(REQ, 'view')); assert.deepEqual(publicRemote(vault).connections, []); assert.equal(vault.read().remote.publicKey, '');
});
test('linking again after the relay forgot this computer reconnects, with the dead ones still listed', async () => {
  link(); make().start(); await settle(); await last().open(); last().drop(4404); await settle(); assert.equal(app.status(), 'unlinked');
  answers = [reply(200, request()), reply(200, request()), reply(200, { finishCode: CODE })]; await app.readRequest(REQ); await app.approve(REQ, 'view');
  assert.equal(sockets.length, 2); await last().ready([]); assert.equal(app.status(), 'online'); assert.deepEqual(app.lost(), [cid(1)]);
});
test('the profile changing while the relay answers opens nothing and tells nobody; the unfinished link ends by itself', async () => {
  for (const a of [reply(200, { finishCode: CODE }), reply(409, { error: 'full' })]) {
    fs.rmSync(vaultFile(), { force: true }); vault = new Vault().init();
    make(); answers = [reply(200, request()), reply(200, request()), () => { app.stop('profile'); return a; }]; await app.readRequest(REQ);
    await assert.rejects(app.approve(REQ, 'view')); const r = vault.read().remote;
    assert.deepEqual([opened, audits, r.on, r.removals, r.connections.map(c => c.linked), sockets.length], [[], [], false, [], [false], 0]);
  }
  make(); answers = [() => { app.stop('profile'); return reply(200, request()); }]; await assert.rejects(app.readRequest(REQ), /no longer works/);
});
test('a browser that will not open still gives the code to type', async () => {
  make({ openExternal: async () => { throw new Error('no browser'); } }); answers = [reply(200, request()), reply(200, request()), reply(200, { finishCode: CODE })];
  await app.readRequest(REQ); assert.deepEqual(await app.approve(REQ, 'view'), { finishCode: CODE });
});
