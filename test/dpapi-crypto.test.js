// Windows DPAPI custody (0.3.13): the 'dpapi' keystore mode with an injected fake codec.
// Covers the envelope format, the automatic migration of a ≤ 0.3.12 bare-key master.key,
// fail-closed behaviour when DPAPI is unavailable (never a plaintext key), and the passphrase
// flows that must keep working with and without DPAPI. Fake keys + temp home only; the real
// PowerShell DPAPI path is exercised on Windows by test/dpapi-windows.test.js.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome } from './helpers.js';

let C, home, keyFilePath;
const PASS = 'correct horse battery staple';

// Fake codec: real AES-256-GCM under a fixed test key (so the ciphertext never contains the
// plaintext, like actual DPAPI output), prefixed to look like a blob. fakeMachine simulates a
// vault moved to another machine/profile (DPAPI refuses to decrypt it).
const FAKE_DPAPI_KEY = Buffer.alloc(32, 0x5a);   // test-only key; the real codec uses OS DPAPI
const codec = {
  broken: false,
  fakeMachine: false,
  protect(b64) {
    if (codec.broken) throw new Error('DPAPI protect unavailable');
    return Buffer.from(`DP!${C.encrypt(b64, FAKE_DPAPI_KEY)}`, 'latin1').toString('base64');
  },
  unprotect(b64) {
    if (codec.broken) throw new Error('DPAPI unprotect unavailable');
    if (codec.fakeMachine) throw new Error('the data is invalid');
    const raw = Buffer.from(b64, 'base64').toString('latin1');
    if (!raw.startsWith('DP!')) throw new Error('not a DPAPI blob');
    return C.decrypt(raw.slice(3), FAKE_DPAPI_KEY);
  },
};

before(async () => {
  home = tempHome();                        // sets INFINITYKEYS_HOME + KEYSTORE=file
  process.env.INFINITYKEYS_KEYSTORE = 'dpapi';
  C = await import('../src/core/crypto.js');
  keyFilePath = path.join(home, 'master.key');
  C.setDpapiForTests(codec);
});
beforeEach(() => {
  codec.broken = false;
  codec.fakeMachine = false;
  C.resetKeyCache();
  fs.rmSync(keyFilePath, { force: true });
});

const envelopeOf = () => JSON.parse(fs.readFileSync(keyFilePath, 'utf8'));

test('a new vault stores the key DPAPI-protected, never as plaintext', () => {
  const key = C.getDataKey({ allowCreate: true });
  const raw = fs.readFileSync(keyFilePath, 'utf8');
  const o = envelopeOf();
  assert.equal(o.dpapi, true);
  assert.equal(o.v, 1);
  assert.equal(typeof o.data, 'string');
  assert.ok(!raw.includes(key.toString('base64')), 'raw key must not appear in master.key');
  assert.equal(C.keyProtection(), 'dpapi');
  // Reopen from a clean cache: same key, decoded through the envelope.
  C.resetKeyCache();
  assert.deepEqual(C.getDataKey({ allowCreate: false }), key);
});

test('DPAPI-unavailable: creating a vault refuses instead of writing plaintext', () => {
  codec.broken = true;
  assert.throws(() => C.getDataKey({ allowCreate: true }), e =>
    /refuses to store the vault key unprotected/.test(e.message)
    && /reopen InfinityKeys to retry/.test(e.message)
    && !/passphrase/i.test(e.message));
  assert.equal(fs.existsSync(keyFilePath), false, 'master.key must not be created');
});

test('keyStorageFingerprint is stable and changes when protection changes', () => {
  C.getDataKey({ allowCreate: true });
  const fp1 = C.keyStorageFingerprint();
  assert.equal(C.keyStorageFingerprint(), fp1);
  C.enablePassphrase(PASS);
  assert.notEqual(C.keyStorageFingerprint(), fp1);
  assert.equal(C.keyProtection(), 'passphrase');
});

test('a passphrase-wrapped blob is stored without a DPAPI envelope', () => {
  C.getDataKey({ allowCreate: true });
  C.enablePassphrase(PASS);
  const raw = fs.readFileSync(keyFilePath, 'utf8');
  assert.equal(JSON.parse(raw).wrapped, true);
  assert.equal(JSON.parse(raw).dpapi, undefined);
  // Sealed: no passphrase → PASSPHRASE_REQUIRED, correct one → same key again.
  C.lockVaultKey();
  assert.throws(() => C.getDataKey({ allowCreate: false }), e => e.message === C.PASSPHRASE_REQUIRED);
  assert.doesNotThrow(() => C.unlockWithPassphrase(PASS));
  C.lockVaultKey();
  assert.throws(() => C.unlockWithPassphrase('wrong pass phrase!!'), e => e.message === C.WRONG_PASSPHRASE);
});

test('a ≤ 0.3.12 bare-key file migrates to a DPAPI envelope on open', () => {
  const legacyKey = C.getDataKey({ allowCreate: true });          // create, then downgrade the file
  const bare = legacyKey.toString('base64');
  fs.writeFileSync(keyFilePath, bare);
  C.resetKeyCache();
  assert.equal(C.keyProtection(), 'file');                        // honest label for the legacy state
  assert.deepEqual(C.getDataKey({ allowCreate: false }), legacyKey);
  const raw = fs.readFileSync(keyFilePath, 'utf8');
  assert.equal(JSON.parse(raw).dpapi, true);
  assert.ok(!raw.includes(bare), 'no legacy bare key may remain after migration');
  C.resetKeyCache();
  assert.equal(C.keyProtection(), 'dpapi');
  assert.deepEqual(C.getDataKey({ allowCreate: false }), legacyKey);
});

test('malformed legacy key is rejected before DPAPI protection and stays byte-for-byte unchanged', (t) => {
  const malformed = Buffer.alloc(31, 0x42).toString('base64') + '\r\n';
  fs.writeFileSync(keyFilePath, malformed);
  const protect = t.mock.method(codec, 'protect');
  assert.throws(() => C.getDataKey({ allowCreate: false }), { code: 'DPAPI_MIGRATION_REQUIRED' });
  assert.equal(protect.mock.callCount(), 0);
  assert.equal(fs.readFileSync(keyFilePath, 'utf8'), malformed);
  assert.equal(C.keyAvailable(), false);
});
test('a passphrase-wrapped legacy vault is stored as-is (no envelope, no plaintext)', () => {
  const key = C.getDataKey({ allowCreate: true });
  const wrapped = C.wrapKey(key, PASS);
  fs.writeFileSync(keyFilePath, wrapped);
  C.resetKeyCache();
  assert.equal(C.keyProtection(), 'passphrase');
  assert.doesNotThrow(() => C.unlockWithPassphrase(PASS));
  assert.equal(fs.readFileSync(keyFilePath, 'utf8'), wrapped, 'wrapped blob must not be rewritten');
});

test('migration failure preserves the exact legacy key and seals until verified retry', () => {
  const key = C.getDataKey({ allowCreate: true });
  const bare = key.toString('base64');
  fs.writeFileSync(keyFilePath, bare);
  C.resetKeyCache();
  codec.broken = true;
  assert.throws(() => C.getDataKey({ allowCreate: false }), { code: 'DPAPI_MIGRATION_REQUIRED' });
  assert.equal(C.keyAvailable(), false, 'no plaintext key may enter the cache');
  assert.equal(fs.readFileSync(keyFilePath, 'utf8'), bare, 'legacy file must be left in place');
  codec.broken = false;
  C.resetKeyCache();
  assert.deepEqual(C.getDataKey({ allowCreate: false }), key);    // and a later open migrates
  assert.equal(envelopeOf().dpapi, true);
});

test('failed migration blocks vault reads and writes without touching encrypted data', async () => {
  const { Vault } = await import('../src/core/vault.js');
  const vaultPath = path.join(home, 'vault.enc');
  try {
    const vault = new Vault().init();
    const key = C.getDataKey({ allowCreate: false });
    const before = fs.readFileSync(vaultPath);
    const settings = vault.getSettings();
    const legacy = key.toString('base64') + '\r\n';
    fs.writeFileSync(keyFilePath, legacy);
    C.resetKeyCache();
    codec.broken = true;
    assert.throws(() => vault.getSettings(), { code: 'DPAPI_MIGRATION_REQUIRED' });
    assert.throws(() => vault.updateSettings({ gatewayPort: 9876 }), { code: 'DPAPI_MIGRATION_REQUIRED' });
    assert.deepEqual(fs.readFileSync(vaultPath), before);
    assert.equal(fs.readFileSync(keyFilePath, 'utf8'), legacy);
    codec.broken = false;
    C.resetKeyCache();
    assert.deepEqual(vault.getSettings(), settings);
    assert.equal(envelopeOf().dpapi, true);
    assert.deepEqual(fs.readFileSync(vaultPath), before);
  } finally {
    fs.rmSync(vaultPath, { force: true });
  }
});

test('migration verifies the staged envelope before replacing the live key', (t) => {
  const legacy = Buffer.alloc(32, 0x42);
  const bare = legacy.toString('base64');
  fs.writeFileSync(keyFilePath, bare);
  const observed = [];
  const unprotect = codec.unprotect.bind(codec);
  t.mock.method(codec, 'unprotect', b64 => {
    observed.push(fs.readFileSync(keyFilePath, 'utf8'));
    return unprotect(b64);
  });
  t.mock.method(fs, 'renameSync', () => { throw new Error('simulated interruption before replacement'); });
  assert.throws(() => C.getDataKey({ allowCreate: false }), { code: 'DPAPI_MIGRATION_REQUIRED' });
  assert.equal(C.keyAvailable(), false);
  assert.deepEqual(observed, [bare]);
  assert.equal(fs.readFileSync(keyFilePath, 'utf8'), bare);
  assert.equal(fs.readdirSync(home).some(name => name.startsWith('master.key.')), false);
});

test('an envelope that cannot be decrypted is a clear error, never a fresh key', () => {
  const key = C.getDataKey({ allowCreate: true });
  const before = fs.readFileSync(keyFilePath, 'utf8');
  C.resetKeyCache();
  codec.fakeMachine = true;
  assert.throws(() => C.getDataKey({ allowCreate: false }), /could not be decrypted on this Windows profile/);
  assert.equal(fs.readFileSync(keyFilePath, 'utf8'), before, 'master.key must be untouched');
  codec.fakeMachine = false;
  C.resetKeyCache();
  assert.deepEqual(C.getDataKey({ allowCreate: false }), key);
});

test('passphrase flows keep working through DPAPI storage', () => {
  const key = C.getDataKey({ allowCreate: true });
  C.enablePassphrase(PASS);
  C.changePassphrase(PASS, 'a longer second passphrase!');
  C.lockVaultKey();
  assert.doesNotThrow(() => C.unlockWithPassphrase('a longer second passphrase!'));
  C.disablePassphrase('a longer second passphrase!');
  C.resetKeyCache();
  assert.equal(C.keyProtection(), 'dpapi');
  assert.deepEqual(C.getDataKey({ allowCreate: false }), key);
});

test('DPAPI-unavailable: disabling the passphrase refuses and the passphrase stays on', () => {
  C.getDataKey({ allowCreate: true });
  C.enablePassphrase(PASS);
  C.lockVaultKey();
  codec.broken = true;
  assert.throws(() => C.disablePassphrase(PASS));
  C.resetKeyCache();
  assert.equal(C.keyProtection(), 'passphrase');
  codec.broken = false;
  assert.doesNotThrow(() => C.unlockWithPassphrase(PASS));
});

test('desktop DPAPI recovery gates vault IPC and startup services before vault reads', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
  const recoveryIPC = /const DPAPI_RECOVERY_ALLOWED = new Set\(\[([^\]]+)\]\)/.exec(main)?.[1];
  assert.deepEqual(recoveryIPC?.match(/'[^']+'/g)?.map(s => s.slice(1, -1)).sort(),
    ['state:get', 'profiles:list', 'profiles:switch', 'providers:list', 'appearance:get'].sort());
  assert.match(main, /async function authorize\(channel, args\) \{\s+if \(dpapiRecovery\) \{[\s\S]{0,180}return;/);
  assert.match(main, /function servicesSealed\(\) \{ return dpapiRecovery \|\| sealed\(\); \}/);
  assert.match(main, /const startGateway = inTurn\(async \(\) => \{[\s\S]{0,120}if \(servicesSealed\(\)\) return;/);
  assert.match(main, /if \(dpapiRecovery\) return \{ \.\.\.lockedState\([\s\S]{0,90}dpapiRecovery: true/);
  assert.match(app, /if \(state\.dpapiRecovery\) \{[\s\S]{0,400}Windows vault recovery required/);
});
