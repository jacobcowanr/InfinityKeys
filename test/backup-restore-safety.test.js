// A backup must never cost you something: not the backup it replaces, and not what you renewed since it was made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tempHome, assertMode, posixShell } from './helpers.js';

const home = tempHome();
const { Vault } = await import('../src/core/vault.js');
const { encryptBackup, decryptBackup, restoreBackup, writeBackup } = await import('../src/core/backup.js');
const core = f => JSON.stringify(pathToFileURL(path.join(import.meta.dirname, '..', 'src', 'core', f)).href);
const PASS = 'a long test passphrase';
const kdf = { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const windows = process.platform === 'win32';

test('merging an older backup leaves one of each renewed record, the current one', () => {
  const vault = new Vault().init();
  const cred = vault.addCredential({ provider: 'aws-s3', name: 'bucket', fields: { accessKeyId: 'AKIAFAKEFAKEFAKEFAKE', secretAccessKey: `fake-old-${'0'.repeat(31)}`, region: 'us-east-1', bucket: 'b' } });
  const token = vault.addOAuthToken({ provider: 'custom', name: 'sign-in', fields: { accessToken: 'fake-old-access-token-000' } });
  const { scoped, key: oldKey } = vault.createScopedKey({ label: 'agent' });
  const gone = vault.addCredential({ provider: 'aws-s3', name: 'removed since', fields: { accessKeyId: 'AKIAFAKEFAKEFAKEFAK2', secretAccessKey: `fake-gone-${'0'.repeat(30)}`, region: 'us-east-1', bucket: 'b' } });
  const backup = encryptBackup(vault.read(), PASS, { kdf });
  vault.updateCredential(cred.id, { fields: { secretAccessKey: `fake-new-${'0'.repeat(31)}` } });
  vault.updateOAuthToken(token.id, { fields: { accessToken: 'fake-new-access-token-000' } });
  const { key: newKey } = vault.rotateScopedKey(scoped.id);
  vault.removeCredential(gone.id);

  const r = restoreBackup(vault, backup, PASS, { mode: 'merge' });
  const d = vault.read();
  assert.deepEqual(d.credentials.map(c => c.fields.secretAccessKey).sort(), [`fake-gone-${'0'.repeat(30)}`, `fake-new-${'0'.repeat(31)}`], 'the renewed one once, and the removed one is back');
  assert.deepEqual(d.oauthTokens.map(t => t.fields.accessToken), ['fake-new-access-token-000']);
  assert.equal(d.scopedKeys.length, 1);
  assert.ok(vault.matchScopedToken(newKey));
  assert.ok(!vault.matchScopedToken(oldKey), 'a replaced access key stays replaced');
  assert.deepEqual([r.credentials, r.oauthTokens, r.scopedKeys], [1, 0, 0], 'the counts say what was really added');
});

test('a backup that does not fit leaves the old backup as it was', { skip: windows ? 'needs a POSIX file size limit' : false }, () => {
  const vault = new Vault().init();
  const file = path.join(home, 'my.ikbackup');
  writeBackup(vault, file, PASS, { kdf });
  const before = fs.readFileSync(file, 'utf8');
  // Its own process, where no file may grow past about 20 to 40 KB: like a disk that fills up.
  const code = `const { writeBackup } = await import(${core('backup.js')});
    try { writeBackup({ read: () => ({ version: 1, keys: [], pad: '0'.repeat(200000) }) }, ${JSON.stringify(file)}, ${JSON.stringify(PASS)}, { kdf: ${JSON.stringify(kdf)} }); console.log('saved'); } catch (e) { console.log('failed ' + e.code); }`;
  const r = spawnSync(posixShell(), ['-c', 'ulimit -f 40; exec "$0" --input-type=module -e "$1"', process.execPath, code], { encoding: 'utf8', env: process.env });
  assert.equal(r.stdout.trim(), 'failed EFBIG', r.stderr);
  assert.ok(fs.readFileSync(file, 'utf8') === before, 'the old backup is unchanged');
  assert.ok(decryptBackup(before, PASS));
  assert.deepEqual(fs.readdirSync(home).filter(f => f.endsWith('.tmp')), []);
});

test('a backup file that is a link keeps being a link, and is private', { skip: windows ? 'links need extra rights on Windows' : false }, () => {
  const vault = new Vault().init();
  const real = path.join(home, 'elsewhere.ikbackup'), link = path.join(home, 'link.ikbackup');
  fs.writeFileSync(real, 'old'); fs.symlinkSync(real, link);
  writeBackup(vault, link, PASS, { kdf });
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(decryptBackup(fs.readFileSync(real, 'utf8'), PASS));
  assertMode(real, 0o600);
});
