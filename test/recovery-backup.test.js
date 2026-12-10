// A backup file is the only thing moved between two independent file keystores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Vault } from '../src/core/vault.js';
import { encryptBackup, restoreBackup, writeBackup } from '../src/core/backup.js';
import { resetKeyCache } from '../src/core/crypto.js';
import { keyFile, vaultFile } from '../src/core/paths.js';

test('new-device restore needs only the backup, and keeps destination security and gateway identity', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-recovery-'));
  t.after(() => { resetKeyCache(); fs.rmSync(root, { recursive: true, force: true }); });
  process.env.INFINITYKEYS_KEYSTORE = 'file';
  delete process.env.INFINITYKEYS_PROFILE;
  const oldHome = path.join(root, 'old');
  process.env.INFINITYKEYS_HOME = oldHome;
  const passphrase = 'fixture recovery words only';
  const source = new Vault().init();
  const seeded = source.addKey({ name: 'Fixture API', provider: 'groq', secret: 'gsk_fixture_for_recovery_12345' });
  source.setChain([{ keyId: seeded.id, model: 'fixture-model' }]);
  source.addCredential({ provider: 'aws-s3', fields: { accessKeyId: 'AKIAFAKE0000000001', secretAccessKey: 'fixture-storage-key-12345' } });
  source.addOAuthToken({ provider: 'github', name: 'Fixture token', fields: { accessToken: 'ghp_fixture_only_123456789' } });
  source.createScopedKey({ label: 'Fixture agent' });
  source.updateSettings({ security: { autoLockMin: 2, windowsHello: true, touchId: true }, network: { enabled: true, accessKey: 'fixture-network-key' }, secretAccess: 'on' });
  const sourceData = source.read(), sourceDek = fs.readFileSync(keyFile(), 'utf8');
  const file = path.join(root, 'portable.ikbackup');
  writeBackup(source, file, passphrase);
  resetKeyCache();
  fs.rmSync(oldHome, { recursive: true });

  process.env.INFINITYKEYS_HOME = path.join(root, 'replacement');
  const destination = new Vault().init();
  destination.updateSettings({ security: { autoLockMin: 10 }, secretAccess: 'off' });
  const before = destination.read(), beforeDisk = fs.readFileSync(vaultFile());
  const blob = fs.readFileSync(file, 'utf8');
  assert.ok(!blob.includes(sourceData.keys[0].secret));
  assert.throws(() => restoreBackup(destination, blob, 'incorrect backup words', { mode: 'recover' }), /Wrong passphrase/);
  const damaged = JSON.parse(blob);
  const bytes = Buffer.from(damaged.data, 'base64'); bytes[0] ^= 1; damaged.data = bytes.toString('base64');
  assert.throws(() => restoreBackup(destination, JSON.stringify(damaged), passphrase, { mode: 'recover' }), /backup file is damaged/);
  assert.throws(() => restoreBackup(destination, encryptBackup({ version: 1, keys: [null] }, passphrase), passphrase, { mode: 'recover' }), /supported vault/);
  assert.deepEqual(fs.readFileSync(vaultFile()), beforeDisk);
  assert.deepEqual(restoreBackup(destination, blob, passphrase, { mode: 'recover' }),
    { mode: 'recover', keys: 1, credentials: 1, oauthTokens: 1, scopedKeys: 0 });
  const recovered = destination.read();
  for (const field of ['keys', 'credentials', 'oauthTokens', 'chain']) assert.deepEqual(recovered[field], sourceData[field]);
  assert.deepEqual(recovered.settings, before.settings);
  assert.notEqual(recovered.settings.universalKey, sourceData.settings.universalKey);
  assert.deepEqual(recovered.scopedKeys, []);
  assert.notEqual(fs.readFileSync(keyFile(), 'utf8'), sourceDek);
  resetKeyCache();
  assert.equal(new Vault().getKey(seeded.id).secret, sourceData.keys[0].secret);
  const restoredDisk = fs.readFileSync(vaultFile());
  assert.throws(() => restoreBackup(destination, blob, passphrase, { mode: 'recover' }), /needs an empty profile/);
  assert.deepEqual(fs.readFileSync(vaultFile()), restoredDisk);
});
