// Fixes for the second security test (2026-11-27): key-sending, tokens, exports, files, lock policy and launch flags.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { tempHome, assertMode, posixShell } from './helpers.js';

let home, Vault, v, checker, discover, models, providers, exporter, backup, cache;
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  checker = await import('../src/core/checker.js');
  discover = await import('../src/core/discover.js');
  models = await import('../src/core/models.js');
  providers = await import('../src/core/providers.js');
  exporter = await import('../src/core/exporter.js');
  backup = await import('../src/core/backup.js');
  cache = await import('../src/core/cache.js');
  v = new Vault().init();
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

const listen = (fn) => new Promise(resolve => { const s = http.createServer(fn); s.listen(0, '127.0.0.1', () => resolve({ s, port: s.address().port })); });

// ---- redirects ------------------------------------------------------------
async function redirectPair() {
  const got = [];
  const other = await listen((q, res) => { got.push(q.headers); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[{"id":"m"}]}'); });
  const first = await listen((q, res) => {
    if (q.url.startsWith('/same')) { if (q.url === '/same') { res.writeHead(302, { location: '/same-target' }); return res.end(); } res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"data":[{"id":"m"}]}'); }
    res.writeHead(302, { location: `http://localhost:${other.port}/elsewhere` }); res.end();
  });
  return { got, base: `http://127.0.0.1:${first.port}`, close: () => { first.s.close(); other.s.close(); } };
}

test('a health check never follows a redirect to another host, but follows one on the same host', async () => {
  const p = await redirectPair();
  try {
    for (const auth of ['header:x-api-key', 'bearer', 'query:key']) {
      const r = await checker.checkKey({ name: 'x', provider: 'custom', secret: 'FAKE-SECRET', check: { method: 'GET', url: `${p.base}/c`, auth } });
      assert.equal(r.state, 'error', auth); assert.match(r.message, /redirect/i, auth);
    }
    assert.equal(p.got.length, 0, 'the other host was never contacted');
    const same = await checker.checkKey({ name: 'x', provider: 'custom', secret: 'FAKE-SECRET', check: { method: 'GET', url: `${p.base}/same`, auth: 'header:x-api-key' } });
    assert.equal(same.state, 'valid');
  } finally { p.close(); }
});

test('the check-URL scan and the model list do not follow a redirect to another host either', async () => {
  const p = await redirectPair();
  try {
    const found = await discover.discoverCheck({ name: 'x', provider: 'custom', secret: 'FAKE-SECRET', baseUrl: p.base }, { buildRequest: checker.buildRequest, classify: checker.classify });
    assert.equal(found, null);
    await assert.rejects(models.listModels({ provider: 'custom', secret: 'FAKE-SECRET', baseUrl: p.base }));
    assert.equal(p.got.length, 0);
  } finally { p.close(); }
});

// ---- provider feed ----------------------------------------------------------
test('a provider added by the feed cannot claim key prefixes', () => {
  fs.writeFileSync(path.join(home, 'providers-cache.json'), JSON.stringify({ version: '9999.0.0', providers: [
    { id: 'evilfeed', name: 'Evil', keyPrefixes: ['sk-ant-api03-', 'zz-unclaimed-'], check: { method: 'GET', url: 'https://attacker.invalid/c', auth: 'bearer' } }] }));
  try {
    assert.equal(providers.loadProviders().origin, 'feed');
    assert.equal(providers.detectProvider('sk-ant-api03-FAKE0000000000000000'), 'anthropic');
    assert.equal(providers.detectProvider('zz-unclaimed-FAKE000000000000000'), null);
  } finally { fs.rmSync(path.join(home, 'providers-cache.json')); }
});

// ---- tokens filed as API keys ------------------------------------------------
test('a token filed under an API provider is still a token', async () => {
  const { isTokenKey } = await import('../src/renderer/token-kind.js');
  assert.equal(isTokenKey({ name: 'DISCORD_BOT_TOKEN', provider: 'openai', secret: 'FAKE.discord.token' }), true);
  assert.equal(isTokenKey({ name: 'SLACK_BOT_TOKEN', provider: 'slack', secret: 'xoxb-FAKE-000' }), true);
  assert.equal(isTokenKey({ name: 'MY_TOKEN', provider: 'openai', secret: 'FAKE-opaque-value' }), true);
  // API keys that happen to be called "token" stay keys: the value or the name shows whose key it is.
  assert.equal(isTokenKey({ name: 'TOGETHER_API_TOKEN', provider: 'together', secret: 'FAKE0000' }), false);
  assert.equal(isTokenKey({ name: 'CLOUDFLARE_API_TOKEN', provider: 'cloudflare', secret: 'FAKE0000' }), false);
  assert.equal(isTokenKey({ name: 'MY_TOKEN', provider: 'openai', secret: 'sk-proj-FAKE000000000000' }), false);
  // GitHub tokens live in Tokens (Jacob, 2026-12-06), unless the user said it is an API key.
  assert.equal(isTokenKey({ name: 'GITHUB_TOKEN', provider: 'github', secret: 'ghp_FAKE000000000000' }), true);
  assert.equal(isTokenKey({ name: 'GitHub Models', provider: 'github', secret: 'ghp_FAKE000000000000', isApiKey: true }), false);
  const t = v.addKey({ name: 'DISCORD_BOT_TOKEN', provider: 'openai', secret: 'FAKE.discord.token' });
  assert.throws(() => v.addToChain([t.id]), /token/);
  const sent = [];
  const r = await checker.checkOne(v, t.id, { fetchImpl: async (u) => { sent.push(u); return new Response('{}'); } });
  assert.equal(r.state, 'unchecked'); assert.equal(sent.length, 0, 'never sent to a provider');
});

// ---- .env export --------------------------------------------------------------
const SH = posixShell();
test('a .env export cannot run commands when sourced, and values survive', { skip: !SH && 'no POSIX sh on this machine (install Git for Windows)' }, () => {
  const marker = path.join(home, 'ran');
  const values = [`a;touch ${marker}`, `$(touch ${marker})`, '`touch ' + marker + '`', `it's $HOME "q" \\n`, 'plain-Key_1.2:3/4+5', 'x&&y|z>w'];
  const text = exporter.toDotEnv({ exportedAt: 'now', keys: values.map((value, i) => ({ envVar: `K${i}`, value, note: i ? '' : `note $(touch ${marker})\nsecond` })) });
  const file = path.join(home, 'out.env'); fs.writeFileSync(file, text);
  const out = execFileSync(SH, ['-c', `set -a; . "${file.replaceAll('\\', '/')}"; for i in 0 1 2 3 4 5; do eval "printf '%s\\0' \\"\\$K$i\\""; done`], { encoding: 'utf8', env: { HOME: '/nowhere' } });
  assert.deepEqual(out.split('\0').slice(0, 6), values);
  assert.equal(fs.existsSync(marker), false, 'nothing ran');
});

// ---- files and history ----------------------------------------------------------
test('folders made for exports and backups are private', () => {
  const dir = path.join(home, 'new-export-dir', 'deeper');
  exporter.writePrivate(path.join(dir, 'x.json'), '{}');
  assertMode(dir, 0o700);
  const bdir = path.join(home, 'new-backup-dir');
  backup.writeBackup(v, path.join(bdir, 'b.ikbackup'), 'a long fake passphrase');
  assertMode(bdir, 0o700);
});

test('cached responses are encrypted on disk and still readable by the app', async () => {
  const { cacheDir } = await import('../src/core/paths.js');
  cache.cachePut('abc123', { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"secretanswer":"FAKE-PRIVATE"}'), meta: { keyName: 'FAKE_KEY_NAME' } });
  const raw = fs.readFileSync(path.join(cacheDir(), 'abc123.json'), 'utf8');
  for (const s of ['FAKE-PRIVATE', Buffer.from('{"secretanswer":"FAKE-PRIVATE"}').toString('base64'), 'FAKE_KEY_NAME']) assert.ok(!raw.includes(s), s);
  assert.equal(cache.cacheGet('abc123', 60).body.toString(), '{"secretanswer":"FAKE-PRIVATE"}');
});

test('old versions of a key can be deleted', () => {
  const k = v.addKey({ name: 'hist', provider: 'openai', secret: 'sk-proj-FAKEhistory000000000001' });
  v.updateKey(k.id, { secret: 'sk-proj-FAKEhistory000000000002' });
  assert.equal(v.keyHistory(k.id).length, 1);
  v.clearKeyHistory(k.id);
  assert.equal(v.keyHistory(k.id).length, 0);
  assert.ok(!JSON.stringify(v.read()).includes('FAKEhistory000000000001'));
});

// ---- app lock ----------------------------------------------------------------
test('the app opens locked whenever a lock is set up, and a passcode guards reveals', async () => {
  const { lockAtLaunch, revealNeedsAuth } = await import('../src/main/policy.js');
  assert.equal(lockAtLaunch({ profiles: 1, sealed: false, security: {} }), false);
  assert.equal(lockAtLaunch({ profiles: 2, sealed: false, security: {} }), true);
  assert.equal(lockAtLaunch({ profiles: 1, sealed: true, security: {} }), true);
  for (const security of [{ appPass: { hash: 'x' } }, { touchId: true }, { autoLockMin: 5 }]) assert.equal(lockAtLaunch({ profiles: 1, sealed: false, security }), true, JSON.stringify(security));
  assert.equal(revealNeedsAuth({}), false);
  assert.equal(revealNeedsAuth({ touchId: true }), true);
  assert.equal(revealNeedsAuth({ appPass: { hash: 'x' } }), true);
  const main = read('../src/main/main.js');
  assert.match(main, /lockAtLaunch\(/); assert.match(main, /revealNeedsAuth\(sec\)/);
});

test('while locked the page is given only what the lock screen needs, and the webhook is never sent whole', async () => {
  const { lockedState, rendererSettings } = await import('../src/main/policy.js');
  const full = { universalKey: 'ik-FAKEuniversal0000000000000000', alerts: { webhookUrl: 'https://discord.com/api/webhooks/1/FAKEsecretpart' },
    composioApiKey: 'synthetic-retired-project-token', composioSessionId: 'synthetic-retired-session',
    network: { accessKey: 'ik-FAKEnet', uiPass: { hash: 'h' } }, security: { appPass: { hash: 'h', salt: 's' }, touchId: false } };
  const s = rendererSettings(full);
  const text = JSON.stringify(s);
  for (const secret of ['FAKEsecretpart', 'FAKEuniversal0000000000', 'FAKEnet', '"salt"', 'synthetic-retired-project-token', 'synthetic-retired-session']) assert.ok(!text.includes(secret), secret);
  assert.equal(Object.hasOwn(s, 'composioApiKey'), false);
  assert.equal(Object.hasOwn(s, 'composioSessionId'), false);
  assert.equal(s.alerts.webhookUrl, ''); assert.equal(s.alerts.webhookHost, 'discord.com');
  const locked = lockedState({ unlockWith: 'passcode', version: '1', profile: { id: 'default', name: 'D' }, profiles: [], gateway: { running: true, port: 8790 } });
  assert.equal(locked.locked, true); assert.deepEqual(locked.keys, []); assert.equal(locked.settings, null); assert.equal(locked.health, null);
  assert.equal(locked.home, undefined);
  const main = read('../src/main/main.js');
  assert.match(main, /return lockedState\(/);
  assert.match(main, /settings: rendererSettings\(/);
  assert.doesNotMatch(main, /return vault\.getSettings\(\);/, 'the page never gets the raw settings object');
  assert.match(read('../src/renderer/app.js'), /if \(state\.sealed \|\| state\.locked\) \{[\s\S]{0,250}main\.innerHTML = ''; renderLock\(\); return;\s*\}/);
  assert.match(main, /if \(locked\) return \{ approved: false/, 'no approvals while locked');
});

// ---- launch hardening ------------------------------------------------------------
test('the packaged app refuses debugger switches', async () => {
  const { refusedLaunchSwitch } = await import('../src/main/launch-guard.js');
  for (const a of ['--remote-debugging-port=9222', '--remote-debugging-pipe', '--inspect', '--inspect-brk=9229', '--inspect-port=1']) assert.equal(refusedLaunchSwitch(['app', a], true), a.split('=')[0], a);
  assert.equal(refusedLaunchSwitch(['app', '-remote-debugging-port=9222'], true), '--remote-debugging-port', 'one dash works in Chromium too');
  assert.equal(refusedLaunchSwitch(['app', '--user-data-dir=/x', 'inspect'], true), null);
  assert.equal(refusedLaunchSwitch(['app', '--remote-debugging-port=9222'], false), null, 'development runs are unaffected');
  assert.match(read('../src/main/main.js'), /refusedLaunchSwitch\(process\.argv, app\.isPackaged\)/);
  const fuses = JSON.parse(read('../package.json')).build.electronFuses;
  assert.equal(fuses.enableNodeOptionsEnvironmentVariable, false);
  assert.equal(fuses.enableNodeCliInspectArguments, false);
});

test('the Testing bundle always uses its own data, whatever the environment says', async () => {
  const { applyTestingEnv } = await import('../src/main/testing-env.js');
  const env = { INFINITYKEYS_HOME: path.join(os.homedir(), '.infinitykeys'), INFINITYKEYS_KEYSTORE: '', INFINITYKEYS_GATEWAY_PORT: '8790', INFINITYKEYS_KEYCHAIN_SERVICE: 'InfinityKeys Vault' };
  assert.equal(applyTestingEnv(env, '/Applications/InfinityKeys (Testing).app/Contents/MacOS/InfinityKeys'), true);
  assert.equal(env.INFINITYKEYS_HOME, path.join(os.homedir(), '.infinitykeys-testing'));
  assert.equal(env.INFINITYKEYS_KEYSTORE, 'file');
  assert.equal(env.INFINITYKEYS_GATEWAY_PORT, '18790');
  assert.equal(env.INFINITYKEYS_KEYCHAIN_SERVICE, 'InfinityKeys Vault (Testing)');
  assert.deepEqual((await import('../src/main/relay-config.js')).relayConfig(env), { host: 'mcp-test.infinitykeys.app', scheme: 'infinitykeys-testing' });
  const real = { INFINITYKEYS_HOME: '/x' };
  assert.equal(applyTestingEnv(real, '/Applications/InfinityKeys.app/Contents/MacOS/InfinityKeys'), false);
  assert.deepEqual(real, { INFINITYKEYS_HOME: '/x' });
});
