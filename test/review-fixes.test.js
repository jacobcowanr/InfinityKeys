// Fixes from the 2026-11-18 pre-public reviews (Grok Build + Claude Code). Fake keys only; temp home; mocked fetch/spawn.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let home, Vault;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); new Vault().init(); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

// ---------------------------------------------------------------- lock and security-lowering policy
test('while locked only a few read-only IPC calls are allowed', async () => {
  const { LOCKED_ALLOWED } = await import('../src/main/policy.js');
  for (const ch of ['keys:add', 'keys:update', 'keys:remove', 'keys:reveal', 'keys:copy', 'settings:update', 'settings:upgrade', 'network:set', 'network:setPasscode',
    'clipboard:write', 'clipboard:scanPaste', 'universal:copy', 'export:keys', 'backup:create', 'cloud:add', 'chain:add', 'scoped:create', 'security:setAppPasscode'])
    assert.ok(!LOCKED_ALLOWED.has(ch), `${ch} must be refused while locked`);
  for (const ch of ['state:get', 'lock:unlock', 'auth:passcode', 'lock:state']) assert.ok(LOCKED_ALLOWED.has(ch), ch);
});

test('security-lowering changes are detected (and raising security is not)', async () => {
  const { securityLowering } = await import('../src/main/policy.js');
  const s = { secretAccess: 'ask', autoUpdate: false, security: { touchId: true, autoLockMin: 5, clipboardClearSec: 30, appPass: { hash: 'h' } }, network: { enabled: false, hosts: [], uiPass: { hash: 'x' } }, alerts: { webhookUrl: '' } };
  assert.ok(securityLowering('settings:update', [{ secretAccess: 'on' }], s));
  assert.equal(securityLowering('settings:update', [{ secretAccess: 'off' }], s), null);
  assert.ok(securityLowering('settings:update', [{ autoUpdate: true }], s));
  assert.ok(securityLowering('settings:upgrade', [{ touchId: false }], s));
  assert.ok(securityLowering('settings:upgrade', [{ autoLockMin: 0 }], s));
  assert.ok(securityLowering('settings:upgrade', [{ autoLockMin: 60 }], s));
  assert.equal(securityLowering('settings:upgrade', [{ autoLockMin: 2, touchId: true, clipboardClearSec: 10 }], s), null);
  assert.ok(securityLowering('settings:upgrade', [{ clipboardClearSec: 0 }], s));
  assert.ok(securityLowering('settings:upgrade', [{ clipboardWatch: true }], s));
  assert.ok(securityLowering('network:set', [{ enabled: true, hosts: ['100.64.0.2'] }], s));
  assert.ok(securityLowering('network:set', [{ enabled: false, remoteUi: true }], s));
  assert.ok(securityLowering('network:setPasscode', ['new-pass-123'], s));
  assert.ok(securityLowering('security:setAppPasscode', ['x'], s));
  assert.equal(securityLowering('security:setAppPasscode', ['x'], { security: {} }), null, 'setting the first passcode raises security');
});

test('main process routes every IPC call through the lock check and never hands the renderer the clipboard', () => {
  const main = read('src/main/main.js');
  assert.match(main, /try \{ await authorize\(channel, args\); return \{ ok: true/);
  assert.ok(!main.includes("handle('clipboard:readText'"), 'renderer has no raw clipboard read');
  assert.match(main, /handle\('clipboard:scanPaste'/);
  assert.match(main, /if \(sec\.appPass\?\.hash\) throw new Error\(PASSCODE_REQUIRED\)/, 'no Touch ID: the app passcode stands in');
  assert.match(main, /if \(how === 'passcode'\) \{ if \(Date\.now\(\) >= authOkUntil\) throw new Error\(PASSCODE_REQUIRED\)/, 'unlock needs the passcode when that is the method');
  assert.match(main, /if \(hasPass && \(!touch \|\| listProfiles\(\)\.profiles\.length > 1\)\) return 'passcode'/, 'no Touch ID, or several profiles: the passcode unlocks');
  assert.match(main, /if \(!isDeveloperIdSigned\(\)\)/, 'unsigned builds never auto-update');
  assert.ok(!read('src/renderer/app.js').includes("call('clipboard:readText')"));
});

test('auto-update is off by default; nested settings merge one level deep', async () => {
  const { mergeSettings } = await import('../src/core/vault.js');
  const v = new Vault();
  assert.equal(v.getSettings().autoUpdate, false);
  v.updateSettings({ network: { enabled: true, hosts: ['100.64.0.9'], accessKey: 'ik-fakeNet' } });
  v.updateSettings({ network: { magicDns: 'mac.tail0.ts.net' } });
  const n = v.getSettings().network;
  assert.equal(n.accessKey, 'ik-fakeNet', 'a partial patch keeps the other fields');
  assert.equal(n.magicDns, 'mac.tail0.ts.net');
  assert.deepEqual(mergeSettings({ routes: { a: 1, b: 2 } }, { routes: { a: 1 } }).routes, { a: 1 }, 'routes are replaced whole');
  v.updateSettings({ network: { enabled: false, hosts: [], accessKey: '' } });
});

test('a vault lock is only taken over when the process that holds it is gone', async () => {
  const { lockIsStale } = await import('../src/core/vault.js');
  const lf = path.join(home, 'test.lock');
  fs.writeFileSync(lf, String(process.pid));
  assert.equal(lockIsStale(lf), false, 'live pid keeps the lock, however old');
  fs.writeFileSync(lf, '999999');
  assert.equal(lockIsStale(lf, { isAlive: () => false }), true);
  assert.equal(lockIsStale(path.join(home, 'missing.lock')), false);
  assert.match(read('src/core/vault.js'), /fs\.fsyncSync\(fd\)/, 'temp file is fsynced before the rename');
});

// ---------------------------------------------------------------- secrets never in argv
test('the Keychain data key goes to `security` on stdin, never in argv', async () => {
  const { keychainAddCommand } = await import('../src/core/crypto.js');
  const fake = Buffer.alloc(32, 7).toString('base64');
  const c = keychainAddCommand(fake);
  assert.ok(!c.args.join(' ').includes(fake));
  assert.deepEqual(c.args, ['-i']);
  assert.ok(c.input.includes(`-w '${fake}'`) && c.input.endsWith('\n'), 'value is single-quoted on stdin, not in argv');
  assert.throws(() => keychainAddCommand('bad value; rm -rf'), /base64/);
});

test('Hermes never gets the key on its command line', async () => {
  const { hermesArgs, hermesEnv } = await import('../src/agent/monitor.js');
  const gw = { baseUrl: 'http://127.0.0.1:8790', key: 'ik-fakeUniversalForArgv0000' };
  assert.ok(!hermesArgs({ gateway: gw }).join(' ').includes(gw.key));
  assert.ok(!hermesArgs({ gateway: gw }).includes('--api-key'));
  assert.equal(hermesEnv({ gateway: gw }).CUSTOM_API_KEY, gw.key);
  assert.deepEqual(hermesEnv({}), {});
});

// ---------------------------------------------------------------- CLI env
test('infinitykeys env needs an explicit path and refuses git work trees', () => {
  const cli = path.join(root, 'src/cli/infinitykeys.js');
  const env = { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' };
  const none = spawnSync(process.execPath, [cli, 'env'], { encoding: 'utf8', env, cwd: home });
  assert.notEqual(none.status, 0);
  assert.ok(!fs.existsSync(path.join(home, '.env.infinitykeys')), 'nothing written to the current folder');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-repo-'));
  fs.mkdirSync(path.join(repo, '.git')); fs.mkdirSync(path.join(repo, 'sub'));
  const inRepo = spawnSync(process.execPath, [cli, 'env', path.join(repo, 'sub', '.env')], { encoding: 'utf8', env });
  assert.notEqual(inRepo.status, 0); assert.match(inRepo.stderr, /git work tree/);
  assert.ok(!fs.existsSync(path.join(repo, 'sub', '.env')));
  fs.rmSync(repo, { recursive: true, force: true });
});

// ---------------------------------------------------------------- leak scan defaults
test('leak scan defaults: ~/Projects plus your folders; iCloud only if present and opted in; no blanket dotfiles', async () => {
  const { defaultRoots, ICLOUD_OBSIDIAN } = await import('../src/core/leakscan.js');
  const h = '/Users/someone';
  const d = defaultRoots({}, { home: h, exists: () => true });
  assert.deepEqual(d, [{ path: path.join(h, 'Projects') }]);
  assert.ok(!JSON.stringify(d).includes('dotfilesOnly'));
  assert.ok(!JSON.stringify(defaultRoots({ includeICloud: true }, { home: h, exists: () => false })).includes('Mobile Documents'));
  assert.ok(defaultRoots({ includeICloud: true }, { home: h, exists: () => true }).some(r => r.path === ICLOUD_OBSIDIAN(h)));
  assert.ok(defaultRoots({ folders: [{ path: '/x' }] }, { home: h }).some(r => r.path === '/x'));
  assert.ok(!read('src/core/leakscan.js').includes('Active'), 'no personal iCloud path in the code');
});

// ---------------------------------------------------------------- remote dashboard
function fakeReq({ method = 'GET', url, ip, host = '127.0.0.1:8790', body, cookie }) {
  const req = new PassThrough();
  Object.assign(req, { method, url, socket: { remoteAddress: ip }, headers: { host, ...(body ? { 'content-type': 'application/json', 'x-ik-ui': '1' } : {}), ...(cookie ? { cookie } : {}) } });
  process.nextTick(() => req.end(body ? JSON.stringify(body) : undefined));
  return req;
}
function fakeRes() {
  let done; const p = new Promise(r => { done = r; });
  const res = { headersSent: false, writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true; }, end(b) { this.body = String(b ?? ''); done(this); } };
  return { res, p };
}
async function ui(remote, opts) {
  const { res, p } = fakeRes();
  await remote.handle(fakeReq(opts), res, opts.ctx || {});
  const r = await p;
  return { status: r.status, cookie: r.headers?.['Set-Cookie'], json: () => JSON.parse(r.body) };
}

test('remote dashboard: universal key refused remotely, sessions bound to IP, stronger passcode KDF with migration, locked = read-only', async () => {
  const remoteui = await import('../src/core/remoteui.js');
  const v = new Vault();
  const PASS = 'correct-horse-9';
  const legacy = remoteui.hashPasscode(PASS, { N: 2 ** 14 });
  delete legacy.N;   // a pre-0.2.1 hash had no N field
  assert.ok(remoteui.verifyPasscode(PASS, legacy) && remoteui.passcodeNeedsRehash(legacy));
  v.updateSettings({ network: { enabled: true, remoteUi: true, hosts: ['100.64.0.1'], accessKey: 'ik-FAKEnetworkKEYreview000000000000001', uiPass: legacy } });
  let locked = false;
  const r = remoteui.createRemoteUI({ vault: v, gatewayInfo: () => ({ port: 8790, hosts: ['127.0.0.1', '100.64.0.1'] }), isLocked: () => locked });
  const ctx = { remote: true, hosts: ['100.64.0.1'] };
  const host = '100.64.0.1:8790';
  const login = await ui(r, { method: 'POST', url: '/ui/api/login', ip: '100.64.0.7', host, body: { passcode: PASS }, ctx });
  assert.equal(login.status, 200);
  assert.equal(v.getSettings().network.uiPass.N, 2 ** 17, 'legacy hash re-hashed at N=2^17 on login');
  assert.ok(remoteui.verifyPasscode(PASS, v.getSettings().network.uiPass));
  const cookie = login.cookie.split(';')[0];
  const uni = await ui(r, { method: 'POST', url: '/ui/api/reveal-access-key', ip: '100.64.0.7', host, cookie, body: { passcode: PASS, which: 'universal' }, ctx });
  assert.equal(uni.status, 403, 'universal key never leaves the Mac');
  const net = await ui(r, { method: 'POST', url: '/ui/api/reveal-access-key', ip: '100.64.0.7', host, cookie, body: { passcode: PASS }, ctx });
  assert.equal(net.json().which, 'network');
  const stolen = await ui(r, { url: '/ui/api/state', ip: '100.64.0.99', host, cookie, ctx });
  assert.equal(stolen.status, 401, 'a session cookie only works from the address that logged in');
  locked = true;
  const lockedPost = await ui(r, { method: 'POST', url: '/ui/api/check', ip: '100.64.0.7', host, cookie, body: {}, ctx });
  assert.equal(lockedPost.status, 423);
  v.updateSettings({ network: { enabled: false, remoteUi: false, hosts: [], accessKey: '', uiPass: null } });
});

// ---------------------------------------------------------------- gateway
test('gateway: hung provider fails over after the short first-byte timeout; redirects are refused', async () => {
  const { createGateway } = await import('../src/core/gateway.js');
  const v = new Vault();
  const hang = v.addKey({ name: 'hang', provider: 'custom', secret: 'fake-hang-00000000000', baseUrl: 'https://hang.example/v1' });
  const good = v.addKey({ name: 'good', provider: 'custom', secret: 'fake-good-00000000000', baseUrl: 'https://good.example/v1' });
  v.setChain([{ keyId: hang.id, model: 'm' }, { keyId: good.id, model: 'm' }]);
  const inits = [];
  const fetchImpl = (url, init) => {
    inits.push(init);
    if (url.startsWith('https://hang.example')) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason || new DOMException('x', 'AbortError'))));
    return Promise.resolve(new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  const gw = createGateway({ vault: v, fetchImpl, firstByteMs: { stream: 50, plain: 50 } });
  const port = await gw.start(0);
  const t0 = Date.now();
  const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${v.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: '{"messages":[]}' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-key'), 'good');
  assert.ok(Date.now() - t0 < 5000, 'did not wait minutes on the hung provider');
  assert.ok(inits.every(i => i.redirect === 'error'), 'fetch never follows redirects');
  await gw.stop();
  v.removeKey(hang.id); v.removeKey(good.id);
});

test('gateway: first-byte timeout defaults longer for local models and honors settings/env/explicit overrides', async () => {
  const { createGateway, resolveFirstByteMs, FIRST_BYTE_MS, LOCAL_FIRST_BYTE_MS, TOTAL_MS } = await import('../src/core/gateway.js');
  assert.equal(resolveFirstByteMs({ url: 'https://api.groq.com/openai/v1/chat/completions', stream: true, env: {} }), FIRST_BYTE_MS.stream);
  assert.equal(resolveFirstByteMs({ url: 'https://api.groq.com/openai/v1/chat/completions', stream: false, env: {} }), FIRST_BYTE_MS.plain);
  for (const localUrl of [
    'http://127.0.0.1:11434/v1/chat/completions',
    'http://localhost:11434/v1/chat/completions',
    'http://10.0.2.2:11434/v1/chat/completions',
    'http://100.64.1.2:11434/v1/chat/completions'
  ]) {
    assert.equal(resolveFirstByteMs({ url: localUrl, stream: true, env: {} }), LOCAL_FIRST_BYTE_MS.stream);
    assert.equal(resolveFirstByteMs({ url: localUrl, stream: false, env: {} }), LOCAL_FIRST_BYTE_MS.plain);
  }
  assert.equal(resolveFirstByteMs({ url: 'https://api.groq.com/v1', stream: true, settings: { gateway: { firstByteTimeoutSec: 90 } }, env: {} }), 90_000);
  assert.equal(resolveFirstByteMs({ url: 'https://api.groq.com/v1', stream: true, settings: { gateway: { firstByteTimeoutSec: 9999 } }, env: {} }), TOTAL_MS);
  assert.equal(resolveFirstByteMs({ url: 'https://api.groq.com/v1', stream: true, env: { INFINITYKEYS_FIRST_BYTE_SEC: '45' } }), 45_000);
  assert.equal(resolveFirstByteMs({ url: 'https://api.groq.com/v1', stream: true, env: { INFINITYKEYS_FIRST_BYTE_MS: '33000' } }), 33_000);
  assert.equal(resolveFirstByteMs({ explicit: { stream: 50, plain: 80 }, url: 'http://10.0.2.2:11434/v1', stream: true, settings: { gateway: { firstByteTimeoutSec: 90 } } }), 50);

  const v = new Vault();
  v.updateSettings({ gateway: { firstByteTimeoutSec: 0.05 } });
  const hang = v.addKey({ name: 'hang-cfg', provider: 'custom', secret: 'fake-hangcfg-0000000000', baseUrl: 'https://hang.example/v1' });
  const good = v.addKey({ name: 'good-cfg', provider: 'custom', secret: 'fake-goodcfg-0000000000', baseUrl: 'https://good.example/v1' });
  v.setChain([{ keyId: hang.id, model: 'm' }, { keyId: good.id, model: 'm' }]);
  const fetchImpl = (url, init) => {
    if (url.startsWith('https://hang.example')) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason || new DOMException('x', 'AbortError'))));
    return Promise.resolve(new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  const gw = createGateway({ vault: v, fetchImpl });
  const port = await gw.start(0);
  const t0 = Date.now();
  const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${v.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: '{"stream":true,"messages":[]}' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-key'), 'good-cfg');
  assert.ok(Date.now() - t0 < 5000, 'honored settings.gateway.firstByteTimeoutSec without restart');
  await gw.stop();
  v.removeKey(hang.id); v.removeKey(good.id);
  v.updateSettings({ gateway: { firstByteTimeoutSec: 0 } });
});

test('gateway: all_failed relays timeout/useful error over earlier or stale 401, and ignores GET /v1/props probes', async () => {
  const { createGateway } = await import('../src/core/gateway.js');
  const v = new Vault();
  const dead = v.addKey({ name: 'groq-dead', provider: 'groq', secret: 'gsk_dead00000000000000000000', baseUrl: 'https://dead.example/v1' });
  const slow = v.addKey({ name: 'ollama-slow', provider: 'custom', secret: 'ollama-local-000000000000', baseUrl: 'https://slow.example/v1' });
  v.setChain([{ keyId: dead.id, model: 'm' }, { keyId: slow.id, model: 'm' }]);

  const upstreamHits = [];
  const fetchImpl = (url, init) => {
    upstreamHits.push(url);
    if (url.startsWith('https://dead.example')) {
      return Promise.resolve(new Response('{"error":{"message":"Invalid API key"}}', { status: 401, headers: { 'content-type': 'application/json' } }));
    }
    return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason || new DOMException('timeout', 'TimeoutError'))));
  };

  const events = [];
  const gw = createGateway({ vault: v, fetchImpl, firstByteMs: { stream: 30, plain: 30 } });
  gw.onEvent(e => events.push(e));
  const port = await gw.start(0);
  const uk = v.getSettings().universalKey;

  // 1. GET /v1/props and HEAD /v1/props probes return 404 directly without touching upstreams or emitting all_failed.
  const unauthProbe = await fetch(`http://127.0.0.1:${port}/v1/props`);
  assert.equal(unauthProbe.status, 401);
  const probe = await fetch(`http://127.0.0.1:${port}/v1/props`, { headers: { Authorization: `Bearer ${uk}` } });
  assert.equal(probe.status, 404);
  assert.equal((await probe.json()).error.type, 'infinitykeys_unsupported');
  const headProbe = await fetch(`http://127.0.0.1:${port}/v1/props`, { method: 'HEAD', headers: { Authorization: `Bearer ${uk}` } });
  assert.equal(headProbe.status, 404);
  assert.equal(upstreamHits.length, 0, '/v1/props never forwards to upstream keys');
  assert.equal(events.filter(e => e.type === 'all_failed').length, 0, '/v1/props never triggers all_failed');
  assert.equal(gw.stats.failed, 0);

  // 2. Groq 401 first -> Ollama timeout last -> relays 504 timeout (not Groq 401).
  const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' }, body: '{"messages":[]}'
  });
  assert.equal(r1.status, 504);
  assert.equal(r1.headers.get('x-infinitykeys-attempts'), '2');
  assert.equal((await r1.json()).error.type, 'infinitykeys_timeout');

  // 3. On the next request, groq-dead is marked invalid so ollama-slow runs first and groq-dead runs last:
  //    timeout still wins over the stale 401.
  const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' }, body: '{"messages":[]}'
  });
  assert.equal(r2.status, 504);
  const j2 = await r2.json();
  assert.equal(j2.error.type, 'infinitykeys_timeout');

  // 4. Scoped key still gets sanitized status 504 without leaking key names.
  const { key: sk } = v.createScopedKey({ label: 'hermes-test' });
  const r3 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${sk}`, 'Content-Type': 'application/json' }, body: '{"model":"auto","messages":[]}'
  });
  assert.equal(r3.status, 504);
  const j3 = await r3.json();
  assert.equal(j3.error.type, 'infinitykeys_upstream');
  assert.ok(!JSON.stringify(j3).includes('groq-dead'));

  await gw.stop();
  v.removeKey(dead.id); v.removeKey(slow.id);
});

test('approval dialogs are rate-limited: one at a time, a cap per window, cool-off after a denial', async () => {
  const { createApprovalLimiter } = await import('../src/core/gateway.js');
  let t = 0;
  const l = createApprovalLimiter({ now: () => t, max: 3, windowMs: 1000, deniedCooloffMs: 100 });
  const info = { action: 'add_key', requester: 'MCP agent', keyName: 'x' };
  assert.equal(l.check(info), null); l.start();
  assert.match(l.check(info), /already waiting/);
  l.finish(info, false);
  assert.match(l.check(info), /denied a moment ago/);
  t = 200; assert.equal(l.check(info), null);
  l.start(); l.finish(info, true); l.start(); l.finish(info, true);
  assert.match(l.check(info), /too many/);
  t = 2000; assert.equal(l.check(info), null);
});

test('/health from the network needs a key and reveals nothing but ok', async (t) => {
  const lan = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal);
  if (!lan) return t.skip('no non-loopback IPv4 address on this machine');
  const { createGateway } = await import('../src/core/gateway.js');
  const v = new Vault();
  v.updateSettings({ network: { enabled: true, hosts: [lan.address], accessKey: 'ik-FAKEhealthNetKey0000000000000000001' } });
  const gw = createGateway({ vault: v });
  const port = await gw.start(0, { extraHosts: [lan.address] });
  if (!gw.hosts.includes(lan.address)) { await gw.stop(); return t.skip('could not bind the LAN address'); }
  const local = await (await fetch(`http://127.0.0.1:${port}/health`, { headers: { Authorization: `Bearer ${v.getSettings().universalKey}` } })).json();
  assert.equal(typeof local.requests, 'number', 'loopback still gets counters');
  const anon = await fetch(`http://${lan.address}:${port}/health`);
  assert.equal(anon.status, 401);
  const keyed = await (await fetch(`http://${lan.address}:${port}/health`, { headers: { Authorization: 'Bearer ik-FAKEhealthNetKey0000000000000000001' } })).json();
  assert.deepEqual(keyed, { ok: true });
  await gw.stop();
  v.updateSettings({ network: { enabled: false, hosts: [], accessKey: '' } });
});

// ---------------------------------------------------------------- webhook
test('alert webhook: https only, no secrets, short timeout, Discord/Telegram/generic bodies', async () => {
  const { validWebhookUrl, sendAlert, webhookBody, resetAlertLimits } = await import('../src/core/alerts.js');
  assert.throws(() => validWebhookUrl('http://example.com/hook'), /https/);
  assert.throws(() => validWebhookUrl('https://user:pw@example.com/hook'), /password/);
  assert.throws(() => validWebhookUrl('https://127.0.0.1/hook'), /public/);
  assert.equal(validWebhookUrl(''), '');
  assert.ok(webhookBody('https://discord.com/api/webhooks/1/x', { event: 'e', title: 'T' }).content.includes('T'));
  assert.ok(webhookBody('https://api.telegram.org/botX/sendMessage?chat_id=1', { event: 'e', title: 'T' }).text);
  resetAlertLimits();
  const seen = [];
  const r = await sendAlert('https://hooks.example.com/ik', { event: 'keys_broke', title: 'groq stopped working', message: 'groq (groq): invalid' },
    { fetchImpl: async (url, init) => { seen.push({ url, init }); return new Response(null, { status: 204 }); } });
  assert.equal(r.sent, true);
  assert.equal(seen[0].init.redirect, 'error');
  assert.ok(seen[0].init.signal, 'has a timeout');
  const body = JSON.parse(seen[0].init.body);
  assert.equal(body.event, 'keys_broke');
  assert.ok(!seen[0].init.body.includes('gsk_'), 'no key material');
  const again = await sendAlert('https://hooks.example.com/ik', { event: 'keys_broke', title: 'x' }, { fetchImpl: async () => new Response('') });
  assert.equal(again.reason, 'rate limited');
  const bad = await sendAlert('https://hooks.example.com/ik', { event: 'other', title: 'x' }, { fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(bad.sent, false);
});

// ---------------------------------------------------------------- housekeeping
test('public-repo housekeeping: LICENSE, CHANGELOG, no personal strings, public dist output', () => {
  // Whoever runs the tests: their own account name and home path must not appear in shipped files.
  // (Built at run time so this public file does not itself name anyone.)
  const localIdentity = [os.userInfo().username, os.homedir()].filter(s => s && s.length > 4 && !/^(runner|root|ubuntu|node)/.test(s));
  assert.match(read('LICENSE'), /MIT License/);
  assert.match(read('LICENSE'), /Copyright \(c\) 2026 Jacob Cowan/);
  for (const f of ['package.json', 'README.md', 'SECURITY.md', 'CONTRIBUTING.md', '.github/ISSUE_TEMPLATE/config.yml']) {
    // The author's credit (name and GitHub handle) is deliberate; anything else personal is not.
    const s = read(f).replaceAll('Jacob Cowan', '').replaceAll('jacobcowanr', '');
    for (const bad of ['com.valhalla', 'monitor.png', ...localIdentity]) assert.ok(!s.includes(bad), `${f} contains a personal or stale string`);
  }
  assert.ok(fs.existsSync(path.join(root, 'CHANGELOG.md')));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.build.directories.output, 'dist');
  assert.match(pkg.scripts['dist:local'], /Backups\/dist/);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(path.join(root, 'src')).filter(f => /\.(js|cjs|html|css)$/.test(f))) {
    const s = fs.readFileSync(f, 'utf8');
    // "Omarchy" used to be listed here as a stale personal reference; it is now a supported desktop (src/core/omarchy.js).
    for (const bad of ['Grok upgrade', 'com~apple~CloudDocs/Active', ...localIdentity]) assert.ok(!s.includes(bad), `${path.relative(root, f)} contains a personal or stale string`);
  }
  const readme = read('README.md');
  assert.ok(!readme.includes('~/Projects/InfinityKeys'), 'README uses no stale project path');
  assert.ok(!/Grok Bot, after taking over/.test(readme), 'no agent diary in the README');
  assert.match(read('SECURITY.md'), /not bound to the InfinityKeys app/i);
  assert.ok(fs.existsSync(path.join(root, '.github/workflows/test.yml')));
});

test('free providers from the community list are marked unverified; Agent Monitor states what it sends', () => {
  const app = read('src/renderer/app.js');
  assert.match(app, /p\.source === 'freellmapi'/);
  assert.match(app, /unverified third party/);
  assert.match(app, /never contains a secret/);
});

test('the Team view wires members through the unique-key engine', () => {
  const app = read('src/renderer/app.js');
  const main = read('src/main/main.js');
  const html = read('src/renderer/index.html');
  assert.match(html, /data-view="team"/, 'Team is in the side navigation');
  assert.match(app, /team\(\) \{/, 'the team view exists');
  assert.match(app, /call\('team:list'\)/, 'member list loads from team:list');
  assert.match(app, /\{ kind: 'member', label/, 'creating a member creates a kind-member unique key');
  assert.match(app, /case 'revokeMember':/, 'members revoke through the same engine');
  assert.match(app, /if \(view === 'team'\) loadTeam\(\);/, 'the team view loads on entry');
  assert.match(main, /vault\.listScopedKeys\(\)\.filter\(x => x\.kind === 'member'\)/, 'team:list filters to member keys');
  assert.match(app, /'team', 'Team Members'/, 'Team Members is in the command palette');
});

test('the sidebar settings gear is custom 3D artwork, not a font glyph', () => {
  const html = read('src/renderer/index.html');
  const css = read('src/renderer/styles.css');
  assert.match(html, /src="assets\/settings-gear\.png"/, 'the gear artwork ships as an asset');
  assert.ok(fs.existsSync(path.join(root, 'src/renderer/assets/settings-gear.png')), 'the gear asset file exists');
  assert.ok(!html.includes('⚙'), 'no text-glyph gear remains');
  assert.match(css, /\.gear-ic \{[^}]*width: 24px/, 'the gear is sized for the profile bar row');
  assert.match(css, /\[data-theme="pro-terminal"\] \.gear-ic \{ filter: grayscale/, 'Pro Terminal desaturates it');
});

test('honey tokens are wired in the app: Leak Scan panel, gated IPC, owner alert', () => {
  const app = read('src/renderer/app.js');
  const main = read('src/main/main.js');
  assert.match(app, /<h2>Honey tokens<\/h2>/, 'the Leak Scan tab manages honey tokens');
  assert.match(app, /call\('honey:add'/);
  assert.match(app, /call\('honey:remove'/);
  assert.match(app, /honeyMinted = \{ label: r\.honey\.label, token: r\.token \}/, 'the token is shown once');
  assert.match(main, /handle\('honey:list', \(\) => vault\.listHoneyTokens\(\)\)/);
  assert.match(main, /type === 'honey_triggered'/, 'the gateway event becomes an owner notification');
  assert.match(main, /notify\('InfinityKeys: honey token used!'/);
  assert.match(main, /event: 'honey_token_triggered'/, 'every hit lands in the audit trail');
});

test('the (Testing) bundle self-configures: env defaults applied before anything reads them', () => {  const main = read('src/main/main.js');
  const server = read('src/mcp/server.js');
  const envMod = read('src/main/testing-env.js');
  // testing-env.js must run before anything in the module graph reads the env (paths.js reads per call).
  assert.match(main, /^import '\.\/testing-env\.js';/m, 'main.js imports testing-env.js first');
  assert.ok(main.indexOf("import './testing-env.js'") < main.indexOf("from '../core/vault.js'"), 'testing-env runs before the vault module loads');
  assert.match(server, /^import '\.\.\/main\/testing-env\.js';/m, 'the MCP server applies testing env first too');
  assert.match(envMod, /InfinityKeys \(Testing\)/, 'the (Testing) bundle is detected by its path');
  assert.match(envMod, /env\.INFINITYKEYS_KEYSTORE = 'file'/, 'the testing build never touches the real Keychain');
  assert.match(envMod, /\.infinitykeys-testing/, 'the testing build uses its own data home');
  assert.ok(!/['"]\.infinitykeys['"]/.test(envMod), 'the real home is never defaulted into');
});

test('key version history is wired: masked history from the vault, restore action in the edit dialog', () => {
  const app = read('src/renderer/app.js');
  const main = read('src/main/main.js');
  assert.match(app, /<summary>History \(\$\{key\.history\.length\}\)<\/summary>/, 'the edit dialog has a History section');
  assert.match(app, /data-act="verRestore" data-id="\$\{esc\(key\.id\)\}" data-at="\$\{esc\(h\.at\)\}"/, 'each version row offers Restore');
  assert.match(app, /case 'verRestore':/, 'the restore action is handled');
  assert.match(app, /call\('keys:restore', id, b\.dataset\.at\)/);
  assert.match(main, /handle\('keys:history', id => vault\.keyHistory\(id\)\)/, 'masked history over IPC');
  assert.match(main, /requireUnlock\(`restore an earlier version of \$\{k\.name\}`\)/, 'restore is passcode/Touch ID gated like reveal');
});

test('the sign-in ball is replaced by the InfinityKeys logo mark (theme-following inline SVG)', () => {
  const app = read('src/renderer/app.js');
  const html = read('src/renderer/index.html');
  const css = read('src/renderer/styles.css');
  // No leftover orb anywhere in the renderer.
  for (const [name, s] of [['app.js', app], ['index.html', html], ['styles.css', css]]) {
    assert.ok(!s.includes('drop-orb'), `${name} still references .drop-orb`);
  }
  // Lock screens (both sealed and locked), the Import drop zone and the drag veil render the mark.
  assert.equal((app.match(/ikMark\('ik-mark/g) || []).length, 3, 'app.js renders the mark on both lock variants and the drop zone');
  assert.match(app, /const ikMark = \(cls\) => `<svg viewBox="70 40 260 160"/, 'the mark reuses the sidebar logo geometry');
  assert.match(app, /stroke="url\(#ikg\)"/, 'the mark strokes use the shared theme-following gradient');
  assert.match(html, /class="ik-mark ik-mark-lg"/, 'the drag veil renders the mark');
  assert.match(css, /\.ik-mark \{[^}]*drop-shadow/, 'the mark keeps a restrained theme-accent glow');
  assert.match(css, /html\[data-effects="off"\] \.ik-mark \{ filter: none; \}/, 'effects-off strips the glow');
});
