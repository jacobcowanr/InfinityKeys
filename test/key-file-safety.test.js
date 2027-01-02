// The key file is what opens the vault: it is never half written, and the tamper check counts in full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tempHome, assertMode } from './helpers.js';

const home = tempHome();
const { Vault } = await import('../src/core/vault.js');
const c = await import('../src/core/crypto.js');
const { keyFile, vaultFile } = await import('../src/core/paths.js');
const core = f => JSON.stringify(pathToFileURL(path.join(import.meta.dirname, '..', 'src', 'core', f)).href);
const PASS = 'a long test passphrase';
const shorten = blob => JSON.stringify({ ...blob, tag: Buffer.from(blob.tag, 'base64').subarray(0, 4).toString('base64') });

test('a crash while the passphrase is being set leaves a key that opens the vault', { skip: process.platform === 'win32' ? 'Windows swaps the file already' : false }, () => {
  new Vault().init().addKey({ name: 'a', provider: 'custom', secret: 'fake-aaaaaaaaaaaaaaaa' });
  // The process stops at the worst moment of every write: the file is open and empty, nothing is in it yet.
  const code = `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const { enablePassphrase } = await import(${core('crypto.js')});
    fs.writeFileSync = f => { if (typeof f === 'string') fs.closeSync(fs.openSync(f, 'w')); process.kill(process.pid, 'SIGKILL'); };
    syncBuiltinESMExports(); enablePassphrase(${JSON.stringify(PASS)});`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: process.env, encoding: 'utf8' });
  assert.equal(r.signal, 'SIGKILL', r.stderr);
  c.resetKeyCache();
  assert.deepEqual(new Vault().read().keys.map(k => k.name), ['a']);
});

test('setting, changing and removing the passphrase still works, and the file stays private', () => {
  const vault = new Vault().init(); const before = fs.readdirSync(home);
  c.enablePassphrase(PASS); assertMode(keyFile(), 0o600);
  c.changePassphrase(PASS, `${PASS} 2`); c.lockVaultKey();
  assert.throws(() => c.unlockWithPassphrase(PASS), new RegExp(c.WRONG_PASSPHRASE));
  c.unlockWithPassphrase(`${PASS} 2`); c.disablePassphrase(`${PASS} 2`);
  assert.ok(vault.read()); assertMode(keyFile(), 0o600);
  assert.deepEqual(fs.readdirSync(home).filter(f => f.startsWith('master.key.') && !before.includes(f)), [], 'no copies stay behind');
});

test('a vault or a wrapped key with a shortened tag is refused', () => {
  new Vault().init();
  const whole = fs.readFileSync(vaultFile(), 'utf8');
  fs.writeFileSync(vaultFile(), shorten(JSON.parse(whole)));
  assert.throws(() => new Vault().read());
  fs.writeFileSync(vaultFile(), whole);
  assert.ok(new Vault().read());
  const wrapped = c.wrapKey(Buffer.alloc(32, 7), PASS);
  assert.throws(() => c.unwrapKey(shorten(JSON.parse(wrapped)), PASS));
  assert.deepEqual(c.unwrapKey(wrapped, PASS), Buffer.alloc(32, 7));
});
