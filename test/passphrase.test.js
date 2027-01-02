// Passphrase-wrapped data key (F-1 mitigation). File keystore + temp home + fake keys only;
// never touches the real Keychain or a real vault.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { tempHome } from './helpers.js';

let C, Vault, home, keyFilePath;
const PASS = 'correct horse battery staple';

before(async () => {
  home = tempHome();
  C = await import('../src/core/crypto.js');
  ({ Vault } = await import('../src/core/vault.js'));
  keyFilePath = path.join(home, 'master.key');
});
beforeEach(() => { C.resetKeyCache(); });

function freshVault() {
  // start each test from a clean vault + key in this temp home
  for (const f of ['vault.enc', 'master.key']) fs.rmSync(path.join(home, f), { force: true });
  C.resetKeyCache();
  return new Vault().init();
}

test('wrapKey / unwrapKey round-trips and never stores the raw key', () => {
  const key = Buffer.alloc(32, 7);
  const blob = C.wrapKey(key, PASS);
  const o = JSON.parse(blob);
  assert.equal(o.wrapped, true);
  assert.equal(o.kdf.name, 'scrypt');
  assert.ok(!blob.includes(key.toString('base64')), 'raw key not in the blob');
  assert.deepEqual(C.unwrapKey(blob, PASS), key);
  assert.throws(() => C.unwrapKey(blob, 'wrong pass phrase!!'), e => e.message === C.WRONG_PASSPHRASE);
  assert.throws(() => C.wrapKey(key, 'short'), /at least/);
  assert.throws(() => C.wrapKey(Buffer.alloc(16), PASS), /32 bytes/);
});

test('no passphrase: behaves exactly as before', () => {
  freshVault();
  assert.equal(C.keyProtection(), 'file');       // a raw key now exists
  const k1 = C.getDataKey({ allowCreate: false });
  C.resetKeyCache();
  const k2 = C.getDataKey({ allowCreate: false });
  assert.deepEqual(k1, k2, 'stable key across cache resets');
  const stored = fs.readFileSync(keyFilePath, 'utf8').trim();
  assert.equal(Buffer.from(stored, 'base64').length, 32, 'raw base64 key on disk');
});

test('enabling the passphrase keeps the data key and vault.enc unchanged', () => {
  const v = freshVault();
  v.addKey({ name: 'groq', provider: 'groq', secret: 'gsk_FAKEpassphraseTEST00000000001' });
  const keyBefore = Buffer.from(C.getDataKey({ allowCreate: false }));
  const vaultBytesBefore = fs.readFileSync(path.join(home, 'vault.enc'));

  C.enablePassphrase(PASS);
  assert.equal(C.keyProtection(), 'passphrase');
  const storedAfter = fs.readFileSync(keyFilePath, 'utf8').trim();
  assert.ok(storedAfter.startsWith('{') && JSON.parse(storedAfter).wrapped, 'stored item is a wrapped blob');
  assert.ok(!storedAfter.includes(keyBefore.toString('base64')), 'raw key no longer on disk');
  assert.deepEqual(C.getDataKey({ allowCreate: false }), keyBefore, 'same data key (still cached)');
  assert.deepEqual(fs.readFileSync(path.join(home, 'vault.enc')), vaultBytesBefore, 'vault.enc NOT re-encrypted');

  // the vault still reads with the same key
  assert.equal(v.getKey('groq').secret, 'gsk_FAKEpassphraseTEST00000000001');
});

test('after a restart, a wrapped profile needs the passphrase', () => {
  freshVault();
  const v = new Vault();
  v.addKey({ name: 'k', provider: 'custom', secret: 'secretvalue-000000000000' });
  const key = Buffer.from(C.getDataKey({ allowCreate: false }));
  C.enablePassphrase(PASS);
  C.resetKeyCache();                                  // simulate app restart

  assert.throws(() => C.getDataKey({ allowCreate: false }), e => e.message === C.PASSPHRASE_REQUIRED);
  assert.throws(() => new Vault().read(), e => e.message === C.PASSPHRASE_REQUIRED, 'vault read blocked until unlock');
  assert.throws(() => C.getDataKey({ allowCreate: false, passphrase: 'nope nope nope' }), e => e.message === C.WRONG_PASSPHRASE);
  // a wrong passphrase must NOT mint a fresh key or orphan the vault
  assert.equal(C.keyProtection(), 'passphrase');

  assert.ok(C.unlockWithPassphrase(PASS));
  assert.deepEqual(C.getDataKey({ allowCreate: false }), key, 'unlock yields the original key');
  assert.equal(new Vault().getKey('k').secret, 'secretvalue-000000000000');

  C.lockVaultKey();
  assert.throws(() => C.getDataKey({ allowCreate: false }), e => e.message === C.PASSPHRASE_REQUIRED, 'lock clears the cached key');
});

test('change and disable the passphrase', () => {
  freshVault();
  const key = Buffer.from(C.getDataKey({ allowCreate: false }));
  C.enablePassphrase(PASS);
  C.resetKeyCache();

  const PASS2 = 'a different long passphrase';
  C.unlockWithPassphrase(PASS);
  C.changePassphrase(PASS, PASS2);
  C.resetKeyCache();
  assert.throws(() => C.getDataKey({ allowCreate: false, passphrase: PASS }), e => e.message === C.WRONG_PASSPHRASE, 'old passphrase rejected');
  assert.ok(C.unlockWithPassphrase(PASS2));
  assert.deepEqual(C.getDataKey({ allowCreate: false }), key);

  C.disablePassphrase(PASS2);
  assert.equal(C.keyProtection(), 'file');
  C.resetKeyCache();
  assert.deepEqual(C.getDataKey({ allowCreate: false }), key, 'raw key restored, unchanged');
  assert.throws(() => C.changePassphrase(PASS2, 'x'), /does not use a passphrase/);
});

test('guards: wrong state and bad passphrases', () => {
  freshVault();
  C.getDataKey({ allowCreate: false });
  assert.throws(() => C.disablePassphrase(PASS), /does not use a passphrase/);
  assert.throws(() => C.enablePassphrase('tiny'), /at least/);
  C.enablePassphrase(PASS);
  assert.throws(() => C.enablePassphrase('another one entirely'), /already uses a passphrase/);
});

test('keychainWriteCommand quotes a wrapped blob safely and rejects newlines', () => {
  const blob = C.wrapKey(Buffer.alloc(32, 3), PASS);
  const { args, input } = C.keychainWriteCommand(blob, 'infinitykeys-data-key');
  assert.deepEqual(args, ['-i']);
  assert.ok(input.includes(`-w '${blob.replace(/'/g, `'\\''`)}'`), 'blob is single-quoted with quotes escaped');
  assert.ok(input.startsWith('add-generic-password -s "InfinityKeys Vault"'));
  assert.throws(() => C.keychainWriteCommand('line1\nline2', 'infinitykeys-data-key'), /one line/);
  assert.throws(() => C.keychainWriteCommand('x', 'evil account'), /Bad Keychain account/);
});

// ---------------------------------------------------------------- CLI, MCP and app wiring
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAKE_SECRET = 'gsk_FAKEsealedVAULTtest00000000042';

function sealedVault() {
  freshVault();
  new Vault().addKey({ name: 'sealed-groq', provider: 'groq', secret: FAKE_SECRET });
  C.enablePassphrase(PASS);
  C.resetKeyCache();
}
const childEnv = (extra = {}) => ({ ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_PASSPHRASE: '', ...extra });
const cli = (args, extra) => spawnSync(process.execPath, [path.join(ROOT, 'src/cli/infinitykeys.js'), ...args], { env: childEnv(extra), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('unlockFromEnv reports each state', () => {
  freshVault();
  assert.equal(C.unlockFromEnv({}), 'not-wrapped');
  sealedVault();
  assert.equal(C.unlockFromEnv({}), 'needs-passphrase');
  assert.equal(C.unlockFromEnv({ INFINITYKEYS_PASSPHRASE: 'not the passphrase' }), 'wrong');
  assert.equal(C.unlockFromEnv({ INFINITYKEYS_PASSPHRASE: PASS }), 'unlocked');
  assert.equal(C.unlockFromEnv({}), 'unlocked', 'stays unlocked once cached');
});

test('CLI: sealed vault refuses without the passphrase, accepts it from the environment', () => {
  sealedVault();
  const none = cli(['list']);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /passphrase-protected/);
  assert.ok(!none.stdout.includes('sealed-groq'), 'nothing listed while sealed');

  const wrong = cli(['list'], { INFINITYKEYS_PASSPHRASE: 'definitely wrong pass' });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /wrong/i);

  const good = cli(['list'], { INFINITYKEYS_PASSPHRASE: PASS });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /sealed-groq/);
  assert.ok(!good.stdout.includes(FAKE_SECRET) && !good.stderr.includes(FAKE_SECRET), 'secret never printed');
});

test('MCP: a sealed vault gives a readable message; with the passphrase the tools work', async () => {
  sealedVault();
  const run = async (env) => {
    const client = new Client({ name: 'sealed-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'src/mcp/server.js')], env: childEnv(env) }));
    try { return await client.callTool({ name: 'list_keys', arguments: {} }); } finally { await client.close(); }
  };
  const sealed = await run({});
  assert.equal(sealed.isError, true);
  assert.match(sealed.content[0].text, /passphrase-protected/);
  assert.ok(!sealed.content[0].text.includes('PASSPHRASE_REQUIRED'), 'no raw error code');
  assert.ok(!sealed.content[0].text.includes(FAKE_SECRET));

  const open = await run({ INFINITYKEYS_PASSPHRASE: PASS });
  assert.ok(!open.isError);
  const list = JSON.parse(open.content[0].text);
  assert.equal(list[0].name, 'sealed-groq');
  assert.ok(!open.content[0].text.includes(FAKE_SECRET), 'masked');
});

test('MCP: a live connection loses cached access when passphrase protection is enabled', async () => {
  freshVault();
  new Vault().addKey({ name: 'sealed-groq', provider: 'groq', secret: FAKE_SECRET });
  const client = new Client({ name: 'live-passphrase-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [path.join(ROOT, 'src/mcp/server.js')], env: childEnv() }));
  try {
    const before = await client.callTool({ name: 'list_keys', arguments: {} });
    assert.equal(before.isError, undefined);
    assert.match(before.content[0].text, /sealed-groq/);

    C.enablePassphrase(PASS);
    const after = await client.callTool({ name: 'list_keys', arguments: {} });
    assert.equal(after.isError, true);
    assert.match(after.content[0].text, /key protection changed.*access is sealed/i);
    assert.ok(!after.content[0].text.includes(FAKE_SECRET));
  } finally { await client.close(); }
});

test('app wiring: unlock endpoints, security gates, sealed state and launch behavior', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  const policy = fs.readFileSync(path.join(ROOT, 'src/main/policy.js'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  // unlock works while locked; the sensitive changes do not
  assert.match(policy, /'vault:unlock', 'security:keyProtection'/);
  for (const ch of ['security:enablePassphrase', 'security:changePassphrase', 'security:disablePassphrase']) assert.ok(!policy.includes(`'${ch}'`), `${ch} is not allowed while locked`);
  // turning it on/off needs Touch ID or the app passcode; unlock is rate limited per profile
  assert.match(main, /forceAuth\('turn on the vault passphrase'\)/);
  assert.match(main, /forceAuth\('turn off the vault passphrase'\)/);
  assert.match(main, /handle\('vault:unlock'[\s\S]{0,800}fails\.length >= 5/);
  assert.match(main, /throw new Error\('Wrong passphrase'\)/);
  // a sealed profile reports a state that never reads the vault, and starts nothing until unlocked
  assert.match(main, /if \(sealed\(\)\) return \{ \.\.\.lockedState\([\s\S]{0,160}sealed: true \};/);   // lockedState: no settings, keys or health
  assert.match(main, /if \(!servicesSealed\(\)\) await startGateway\(\);/);
  assert.match(main, /if \(!servicesSealed\(\)\) startBackgroundWork\(\);/);
  assert.match(main, /if \(!servicesSealed\(\)\) \{ await startGateway\(\); if \(!SMOKE_DIR\) \{ schedule\(\); setupClipboardWatch\(\); \} \}/, 'switching to a sealed profile starts nothing');
  // the renderer shows a passphrase prompt (not the Touch ID button) and the Settings controls
  assert.match(app, /if \(state\.sealed\) \{[\s\S]{0,200}Vault passphrase/);
  assert.match(app, /data-act="vaultUnlock"/); assert.match(app, /data-act="vpOn"/); assert.match(app, /data-act="vpOff"/);
  assert.match(app, /Make a recovery backup first/);
});

test('renderer: sealed and locked profiles clear the view without reading protected data', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  const render = /^function render\(\) \{[\s\S]*?^\}/m.exec(app)?.[0];
  assert.ok(render, 'find the renderer entry point');
  for (const mode of ['sealed', 'locked']) {
    const fail = () => assert.fail(`rendered a protected view while ${mode}`);
    const state = { [mode]: true };
    for (const name of ['settings', 'health', 'keys']) Object.defineProperty(state, name, { get: fail });
    const main = { innerHTML: 'old private view' };
    const calls = [];
    const context = {
      state, main, view: 'vault', agentSetupCache: {}, mcpInfoCache: {},
      document: { querySelectorAll: () => [], get activeElement() { fail(); } },
      views: new Proxy({}, { get: fail }),
      modal: { open: true, classList: { contains: () => true }, close: reason => calls.push(reason) },
      clearRevealedSecrets() {}, renderSidebarUpdate() {}, clearLocalModels() {},
      renderLock() { calls.push('lock screen'); },
    };
    runInNewContext(`${render}\nrender();`, context, { timeout: 1000 });
    assert.equal(main.innerHTML, '');
    assert.equal(context.agentSetupCache, null);
    assert.equal(context.mcpInfoCache, null);
    assert.deepEqual(calls, ['cancel', 'lock screen']);
  }
});

test('key-changing writes update in place (-U) and are verified; a failed write restores the old key', () => {
  const { input } = C.keychainWriteCommand(C.wrapKey(Buffer.alloc(32, 1), PASS), 'infinitykeys-data-key');
  assert.match(input, / -U\n$/, 'updates an existing item instead of deleting it first');
  const src = fs.readFileSync(path.join(ROOT, 'src/core/crypto.js'), 'utf8');
  assert.ok(!/delete-generic-password/.test(src), 'no delete-then-add window that could orphan the vault');
  for (const fn of ['enablePassphrase', 'disablePassphrase', 'changePassphrase']) {
    const body = src.slice(src.indexOf(`export function ${fn}`), src.indexOf(`export function ${fn}`) + 700);
    assert.match(body, /writeStoredVerified\(/, `${fn} verifies its write`);
  }
  // behaviourally (file keystore): a blocked write leaves the previous key in place
  freshVault();
  const before = fs.readFileSync(keyFilePath, 'utf8');
  const inTheWay = `${keyFilePath}.${process.pid}.tmp`;   // a folder where the new copy would go: no write can succeed, not even as root
  fs.mkdirSync(inTheWay);
  try {
    assert.throws(() => C.enablePassphrase(PASS), /previous key was left in place/);
  } finally { fs.rmdirSync(inTheWay); }
  assert.equal(fs.readFileSync(keyFilePath, 'utf8'), before, 'the stored key is unchanged after a failed change');
  assert.equal(C.keyProtection(), 'file', 'still a raw key, not half-wrapped');
});

test('keyProtection is remembered (the app asks on every IPC call) and kept current by our own writes', () => {
  freshVault();
  assert.equal(C.keyProtection(), 'file');
  fs.rmSync(keyFilePath);                                  // if it re-read the store it would now say 'none'
  assert.equal(C.keyProtection(), 'file', 'served from memory, not re-read');
  C.resetKeyCache();
  assert.equal(C.keyProtection(), 'none', 'a reset forgets it');
  freshVault();
  C.enablePassphrase(PASS);
  assert.equal(C.keyProtection(), 'passphrase', 'enabling updates the remembered state');
  C.disablePassphrase(PASS);
  assert.equal(C.keyProtection(), 'file', 'disabling updates it too');
  // and the app checks the cheap "is the key already unlocked?" first
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  assert.match(main, /function sealed\(\) \{ try \{ return !keyAvailable\(\) && keyProtection\(\) === 'passphrase'/);
});

test('vault:unlock cannot be used to get around Touch ID / the app passcode', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  const h = main.slice(main.indexOf("handle('vault:unlock'"), main.indexOf("handle('vault:unlock'") + 1400);
  // it refuses unless the vault is sealed, and does so BEFORE it can set locked = false
  const guard = h.indexOf('if (!sealed()) throw');
  const unlockLine = h.indexOf('locked = false');
  assert.ok(guard > 0 && unlockLine > guard, 'the sealed check comes first');
  // why the guard is needed: an already-cached key is returned without looking at the passphrase
  freshVault();
  C.enablePassphrase(PASS);                                // key now cached (unlocked)
  assert.ok(C.unlockWithPassphrase('totally the wrong passphrase'), 'a cached key ignores the passphrase, so main.js must not rely on it');
  C.lockVaultKey();
  assert.throws(() => C.unlockWithPassphrase('totally the wrong passphrase'), e => e.message === C.WRONG_PASSPHRASE, 'a sealed vault really checks it');
});
