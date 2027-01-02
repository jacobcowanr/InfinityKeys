// Profiles: migration from a single-vault install, isolation between profiles, switching, locking,
// and profile-aware CLI / MCP / gateway. Fake keys only, temp home, file keystore.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tempHome, mockServer, assertMode } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let home, Vault, P, paths, cryptoMod, upstream;

before(async () => {
  home = tempHome();
  delete process.env.INFINITYKEYS_PROFILE;
  ({ Vault } = await import('../src/core/vault.js'));
  P = await import('../src/core/profiles.js');
  paths = await import('../src/core/paths.js');
  cryptoMod = await import('../src/core/crypto.js');
  upstream = await mockServer((req) => ({ body: { id: 'ok', auth: req.headers.authorization } }));
});
after(async () => { await upstream.close(); });

/** Pin to a profile the way the app does when it switches. */
function use(id) { P.switchProfile(id); cryptoMod.resetKeyCache(); return new Vault().init(); }

test('migration: an existing single-vault install becomes "Default" with nothing moved or rewritten', () => {
  // A pre-profiles install: vault.enc + master.key (file keystore) straight in the data root.
  const legacy = new Vault().init();
  legacy.addKey({ name: 'legacy-one', provider: 'openai', secret: 'sk-fake-legacy-000000000001' });
  legacy.addKey({ name: 'legacy-two', provider: 'groq', secret: 'gsk_fake_legacy_00000000002' });
  const vf = path.join(home, 'vault.enc'); const kf = path.join(home, 'master.key');
  const before = { vault: sha(vf), key: sha(kf), ino: fs.statSync(vf).ino, files: fs.readdirSync(home).sort() };

  // Reading the index never writes it.
  assert.deepEqual(P.readIndex().profiles.map(p => p.id), ['default']);
  assert.equal(fs.existsSync(path.join(home, 'profiles.json')), false);

  const idx = P.ensureIndex();
  assert.equal(idx.active, 'default');
  assert.deepEqual(idx.profiles, [{ id: 'default', name: 'Default', createdAt: null, legacy: true }]);
  assert.equal(sha(vf), before.vault, 'vault.enc byte-identical');
  assert.equal(sha(kf), before.key, 'data key untouched');
  assert.equal(fs.statSync(vf).ino, before.ino, 'same file, not moved');
  assert.deepEqual(fs.readdirSync(home).sort(), [...before.files, 'profiles.json'].sort(), 'only profiles.json was added');
  assertMode(path.join(home, 'profiles.json'), 0o600);
  const raw = fs.readFileSync(path.join(home, 'profiles.json'), 'utf8');
  assert.ok(!/sk-fake|gsk_fake|ik-/.test(raw), 'index holds no secrets');

  // Default still reads the same keys from the same place, and the Keychain account is unchanged.
  assert.equal(paths.profileId(), 'default');
  assert.equal(paths.home(), home);
  assert.deepEqual(new Vault().listKeys().map(k => k.name).sort(), ['legacy-one', 'legacy-two']);
  assert.equal(cryptoMod.keychainAccount('default'), 'infinitykeys-data-key');

  // Idempotent: a second launch doesn't rewrite the index.
  const m = fs.statSync(path.join(home, 'profiles.json')).mtimeMs;
  P.ensureIndex();
  assert.equal(fs.statSync(path.join(home, 'profiles.json')).mtimeMs, m);
});

test('each profile gets its own Keychain account; the stdin command only accepts safe account names', () => {
  assert.equal(cryptoMod.keychainAccount('alice-1a2b3c'), 'infinitykeys-data-key.alice-1a2b3c');
  const c = cryptoMod.keychainAddCommand('QUJD', 'infinitykeys-data-key.alice-1a2b3c');
  assert.deepEqual(c.args, ['-i']);
  assert.match(c.input, /-a infinitykeys-data-key\.alice-1a2b3c -w 'QUJD' -j "InfinityKeys vault data key \(profile alice-1a2b3c\)"/);
  assert.throws(() => cryptoMod.keychainAddCommand('QUJD', 'infinitykeys-data-key.x; rm -rf ~'), /Bad Keychain account/);
  assert.throws(() => cryptoMod.keychainAccount('../evil'), /Invalid profile id/);
});

test('create / rename / delete validate input and never escape the data folder', () => {
  assert.throws(() => P.createProfile(''), /1–40 characters/);
  assert.throws(() => P.createProfile('x'.repeat(41)), /1–40 characters/);
  assert.throws(() => P.createProfile('default'), /already exists/);   // case-insensitive vs "Default"
  const evil = P.createProfile('../../etc/passwd');
  assert.match(evil.id, paths.PROFILE_ID_RE);
  assert.ok(paths.profileDir(evil.id).startsWith(path.join(home, 'profiles') + path.sep));
  assertMode(paths.profileDir(evil.id), 0o700);
  const r = P.renameProfile(evil.id, 'Temp');
  assert.equal(r.name, 'Temp');
  assert.throws(() => P.renameProfile(evil.id, 'DEFAULT'), /already exists/);
  assert.throws(() => P.deleteProfile('default'), /can't be deleted/);
  assert.throws(() => P.deleteProfile(evil.id, { active: evil.id }), /Switch to another profile/);
  const d = P.deleteProfile(evil.id, { active: 'default' });
  assert.ok(fs.existsSync(d.movedTo) && d.movedTo.startsWith(path.join(home, 'deleted-profiles')), 'moved aside, recoverable');
  assert.equal(fs.existsSync(paths.profileDir(evil.id)), false);
  assert.equal(P.getProfile(evil.id), null);
  assert.throws(() => paths.profileDir('../x'), /Invalid profile id/);
});

let alice, bob, keys = {};
test('isolation: a profile never sees, decrypts or spends another profile\'s keys', async () => {
  alice = P.createProfile('Alice'); bob = P.createProfile('Bob');
  const va = use(alice.id);
  assert.equal(paths.home(), paths.profileDir(alice.id));
  va.addKey({ name: 'alice-key', provider: 'custom', secret: 'alice-fake-secret-000000', baseUrl: upstream.url });
  va.setChain([{ keyId: va.getKey('alice-key').id }]);
  va.updateSettings({ appearance: { theme: 'light' } });
  keys.alice = va.getSettings().universalKey;
  const dkA = cryptoMod.getDataKey({ allowCreate: false });

  const vb = use(bob.id);
  assert.deepEqual(vb.listKeys(), [], 'a new profile starts empty');
  vb.addKey({ name: 'bob-key', provider: 'custom', secret: 'bob-fake-secret-0000000', baseUrl: upstream.url });
  keys.bob = vb.getSettings().universalKey;
  const dkB = cryptoMod.getDataKey({ allowCreate: false });
  assert.notEqual(dkA.toString('hex'), dkB.toString('hex'), 'separate data keys (no cache reuse across profiles)');
  assert.notEqual(keys.alice, keys.bob, 'separate universal keys');
  assert.equal(vb.getKey('alice-key'), null);
  assert.notEqual(vb.getSettings().appearance?.theme, 'light', 'separate settings / theme');

  // Bob's data key can't open Alice's vault file.
  const { decrypt } = cryptoMod;
  assert.throws(() => decrypt(fs.readFileSync(path.join(paths.profileDir(alice.id), 'vault.enc'), 'utf8'), dkB));

  // Separate audit logs and gateway logs live in each profile's folder.
  const { appendAudit } = await import('../src/core/audit.js');
  appendAudit({ event: 'test_event', agent: 'test', ok: true });
  assert.ok(fs.existsSync(path.join(paths.profileDir(bob.id), 'audit.jsonl')), 'audit log in Bob\'s folder');
  assert.ok(!fs.existsSync(path.join(paths.profileDir(alice.id), 'audit.jsonl')), 'not in Alice\'s');
  const dv = use('default');
  assert.deepEqual(dv.listKeys().map(k => k.name).sort(), ['legacy-one', 'legacy-two'], 'Default unchanged');
  keys.default = dv.getSettings().universalKey;

  // Gateway: serving Alice, only Alice's universal key works; Bob's and Default's are refused.
  const { createGateway } = await import('../src/core/gateway.js');
  const va2 = use(alice.id);
  const gw = createGateway({ vault: va2 });
  const base = `http://127.0.0.1:${await gw.start(0)}`;
  try {
    const post = (k) => fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'x', messages: [] }) });
    assert.equal((await post(keys.bob)).status, 401);
    assert.equal((await post(keys.default)).status, 401);
    const ok = await post(keys.alice);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).auth, 'Bearer alice-fake-secret-000000', 'spent Alice\'s key');
    const h = await (await fetch(`${base}/health`, { headers: { Authorization: `Bearer ${keys.alice}` } })).json();
    assert.equal(h.profile, alice.id);
  } finally { await gw.stop(); }
  use('default');
});

test('switching records the active profile; a missing or bad profile is an error, never created', () => {
  P.switchProfile(bob.id);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'profiles.json'), 'utf8')).active, bob.id);
  assert.throws(() => P.switchProfile('nobody-000000'), /not found/);
  paths.setActiveProfile(null);
  process.env.INFINITYKEYS_PROFILE = 'ghost-123456';
  assert.throws(() => paths.home(), /no InfinityKeys profile "ghost-123456"/);
  assert.equal(fs.existsSync(paths.profileDir('ghost-123456')), false);
  process.env.INFINITYKEYS_PROFILE = '../../tmp';
  assert.throws(() => paths.profileId(), /Invalid INFINITYKEYS_PROFILE/);
  delete process.env.INFINITYKEYS_PROFILE;
  assert.equal(paths.profileId(), bob.id, 'falls back to the index');
  use('default');
});

test('--profile and INFINITYKEYS_PROFILE: by id or name; unknown names fail; the flag is stripped', () => {
  assert.equal(P.resolveProfileArg(['node', 'x', '--profile', 'alice'], {}), alice.id);
  assert.equal(P.resolveProfileArg(['node', 'x', `--profile=${bob.id}`], {}), bob.id);
  assert.equal(P.resolveProfileArg(['node', 'x'], { INFINITYKEYS_PROFILE: 'Bob' }), bob.id);
  assert.throws(() => P.resolveProfileArg(['node', 'x', '--profile', 'mallory'], {}), /no InfinityKeys profile "mallory"/);
  assert.deepEqual(P.stripProfileArg(['node', 'x', 'list', '--profile', 'Alice', '--git']), ['node', 'x', 'list', '--git']);
  assert.deepEqual(P.stripProfileArg(['node', 'x', '--profile=Bob', 'list']), ['node', 'x', 'list']);
  use('default');
});

test('a damaged profiles.json is set aside and rebuilt from the profile folders', () => {
  const f = path.join(home, 'profiles.json');
  const good = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, '{not json');
  const idx = P.readIndex();
  assert.deepEqual(idx.profiles.map(p => p.id).sort(), ['default', alice.id, bob.id].sort());
  assert.ok(fs.readdirSync(home).some(n => n.startsWith('profiles.json.corrupt-')));
  fs.writeFileSync(f, good);
});

test('CLI: --profile picks the vault; unknown profiles exit 1; `profiles` lists names only', () => {
  const env = { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' }; delete env.INFINITYKEYS_PROFILE;
  const cli = path.join(ROOT, 'src/cli/infinitykeys.js');
  const a = execFileSync(process.execPath, [cli, '--profile', 'Alice', 'list'], { env, encoding: 'utf8' });
  assert.match(a, /alice-key/); assert.ok(!/bob-key|legacy-one/.test(a));
  assert.ok(!a.includes('alice-fake-secret-000000'), 'masked');
  const b = execFileSync(process.execPath, [cli, 'list'], { env: { ...env, INFINITYKEYS_PROFILE: bob.id }, encoding: 'utf8' });
  assert.match(b, /bob-key/); assert.ok(!/alice-key/.test(b));
  const bad = spawnSync(process.execPath, [cli, '--profile', 'mallory', 'list'], { env, encoding: 'utf8' });
  assert.equal(bad.status, 1); assert.match(bad.stderr, /no InfinityKeys profile/);
  const l = execFileSync(process.execPath, [cli, 'profiles'], { env, encoding: 'utf8' });
  assert.match(l, /Default/); assert.match(l, /Alice/); assert.match(l, /Bob/);
  assert.ok(!/fake-secret|ik-/.test(l));
});

test('MCP: one server serves one profile and only lists that profile\'s keys', async () => {
  const server = path.join(ROOT, 'src/mcp/server.js');
  const env = { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' }; delete env.INFINITYKEYS_PROFILE;
  const c = new Client({ name: 'profiles-test', version: '1.0.0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [server, '--profile', 'Alice'], env }));
  try {
    const names = JSON.parse((await c.callTool({ name: 'list_keys', arguments: {} })).content[0].text).map(k => k.name);
    assert.deepEqual(names, ['alice-key']);
    const ep = JSON.parse((await c.callTool({ name: 'get_universal_endpoint', arguments: {} })).content[0].text);
    assert.deepEqual(ep.profile, { id: alice.id, name: 'Alice' });
    assert.ok(!JSON.stringify(ep).includes(keys.alice));
  } finally { await c.close(); }
});

test('app policy: profile list/switch work while locked; create needs unlock; delete needs Touch ID or the passcode', async () => {
  const { LOCKED_ALLOWED, securityLowering } = await import('../src/main/policy.js');
  assert.ok(LOCKED_ALLOWED.has('profiles:list') && LOCKED_ALLOWED.has('profiles:switch'));
  for (const c of ['profiles:create', 'profiles:rename', 'profiles:delete']) assert.ok(!LOCKED_ALLOWED.has(c), c);
  assert.equal(securityLowering('profiles:delete', ['x'], {}), 'delete a profile');
  assert.equal(securityLowering('profiles:switch', ['x'], {}), null);
});

test('app wiring: switching locks, drops secret-holding scans, restarts gateway + dashboard on the new vault', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  const sw = main.slice(main.indexOf('async function switchToProfile'), main.indexOf('let remoteUi = null', main.indexOf('async function switchToProfile')));
  assert.match(sw, /lockApp\(\);/);
  assert.match(main, /function lockApp\(\) \{ locked = true; authOkUntil = 0; authOkProfile = ''; authOkRevision = -1; lockRevision\+\+; speedTests\.stopAll\(\); dropLiveKeys\(\); approvalWindow\?\.abort\(\); remoteAccess\.lockChanged\(\); \}/);
  assert.match(sw, /remoteAccess\.stop\('profile'\);[\s\S]*vault = initializeVault\(\)[\s\S]*remoteAccess\.start\(\); throw e;[\s\S]*await startGateway\(\);[\s\S]*remoteAccess\.start\(\);/, 'remote calls never meet a half-switched vault');
  assert.match(sw, /if \(switchingProfile\) throw[\s\S]*?finally \{ switchingProfile = false; \}/);
  assert.match(sw, /scans\.clear\(\); leakScans\.clear\(\);/);
  assert.match(sw, /recordActiveProfile\(id\); resetKeyCache\(\); vault = initializeVault\(\);/);
  assert.match(sw, /remoteUi = null;/);
  assert.match(sw, /await startGateway\(\);/);
  assert.match(main, /lockAtLaunch\(\{ profiles: idx\.profiles\.length, sealed: servicesSealed\(\)/, 'several profiles, a sealed vault or any lock set up: launch locked (see second-review-core for the rule)');
  assert.match(main, /new Map\(\);   \/\/ profile id -> recent wrong-passcode times/, 'passcode attempts are not reset by switching');
  assert.match(main, /if \(String\(confirmName \?\? ''\) !== p\.name\)/, 'delete needs the typed name');
  assert.match(main, /verifyPasscode\(String\(targetPass \|\| ''\), ap\)/, 'delete needs that profile\'s passcode when it has one');
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /id="profileSel"/); assert.match(app, /id="lockProfileSel"/); assert.match(app, /id="profilesPanel"/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8'), /id="profileSwitch"/, 'the profile switcher moved out of the sidebar');
  assert.match(app, /class="row profile-active"[\s\S]{0,260}id="profileSel"/, 'the switcher is in Settings → Profiles');
});

test('picker facts are non-secret and kept in the index', () => {
  P.noteProfileFacts(alice.id, { keyCount: 1, hasPasscode: true, secret: 'nope' });
  const p = P.getProfile(alice.id);
  assert.equal(p.keyCount, 1); assert.equal(p.hasPasscode, true); assert.equal(p.secret, undefined);
});

test('MCP snippets and the monitor config pin a non-default profile', async () => {
  const { mcpLaunch } = await import('../src/agent/monitor.js');
  use('default');
  assert.equal(mcpLaunch().args.length, 1);
  use(alice.id);
  assert.deepEqual(mcpLaunch().args.slice(1), ['--profile', alice.id]);
  use('default');
});

test('loosening what the built-in agent may do needs a fresh check, and nothing of it works while locked', async () => {
  const { LOCKED_ALLOWED, securityLowering } = await import('../src/main/policy.js');
  const s = { agentWorkspace: { policy: { read: 'ask', network: 'off' } } };
  assert.ok(securityLowering('agentws:policy', [{ read: 'allow' }], s)); assert.ok(securityLowering('agentws:policy', [{ write: 'allow' }], s)); assert.ok(securityLowering('agentws:policy', [{ network: 'on' }], s)); assert.ok(securityLowering('agentws:addHarness', [], s));
  for (const p of [{ read: 'off' }, { read: 'ask' }, { network: 'off' }, { run: 'ask' }]) assert.equal(securityLowering('agentws:policy', [p], s), null);
  assert.equal(securityLowering('agentws:policy', [{ read: 'allow' }], { agentWorkspace: { policy: { read: 'allow' } } }), null, 'already allowed');
  assert.ok(![...LOCKED_ALLOWED].some(c => /^(agentws|catalog):/.test(c)));
});
