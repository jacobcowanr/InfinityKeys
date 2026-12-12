// Real Windows DPAPI custody: runs only on Windows (GitHub's windows runners and IK's native
// x64 validation). Exercises the actual PowerShell ProtectedData helper end to end — envelope
// creation, reopen, and the ≤ 0.3.12 bare-key migration — against the operating system itself.
// On macOS/Linux the whole file is skipped (the fake-codec unit tests in dpapi-crypto.test.js
// cover the logic there).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const t = process.platform === 'win32' ? test : test.skip;

t('real DPAPI: create → reopen → migrate a legacy bare-key file', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'infinitykeys-dpapi-'));
  process.env.INFINITYKEYS_HOME = home;
  process.env.INFINITYKEYS_KEYSTORE = 'dpapi';   // CI sets 'file'; this file needs the real path
  return import('../src/core/crypto.js').then(C => {
    const keyFile = path.join(home, 'master.key');
    try {
      // 1. Fresh vault: the key is stored in a DPAPI envelope, not as plaintext.
      const key = C.getDataKey({ allowCreate: true });
      const env = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
      assert.equal(env.dpapi, true);
      assert.ok(!fs.readFileSync(keyFile, 'utf8').includes(key.toString('base64')));
      C.resetKeyCache();
      assert.deepEqual(C.getDataKey({ allowCreate: false }), key);
      assert.equal(C.keyProtection(), 'dpapi');

      // 2. Legacy ≤ 0.3.12 file: a bare base64 key migrates into an envelope on open.
      fs.writeFileSync(keyFile, Buffer.alloc(32, 9).toString('base64'));
      C.resetKeyCache();
      assert.equal(C.keyProtection(), 'file');
      const migrated = C.getDataKey({ allowCreate: false });
      assert.equal(migrated.length, 32);
      const raw = fs.readFileSync(keyFile, 'utf8');
      assert.equal(JSON.parse(raw).dpapi, true);
      assert.ok(!raw.includes(migrated.toString('base64')), 'no bare key may remain');
      C.resetKeyCache();
      assert.deepEqual(C.getDataKey({ allowCreate: false }), migrated);
    } finally {
      C.setDpapiForTests(null);
      C.resetKeyCache();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
