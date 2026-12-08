import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { trustedDesktopSender } from '../src/main/policy.js';

const require = createRequire(import.meta.url);
const { forbiddenPackageEntry, verifyAppFiles } = require('../build/check-package.cjs');

test('release package check excludes local vault artifacts and debugging maps, not runtime files', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-package-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, 'app');
  fs.mkdirSync(app);
  assert.throws(() => verifyAppFiles(dir), /Cannot verify/);
  fs.writeFileSync(path.join(app, 'package.json'), '{}');
  fs.writeFileSync(path.join(app, 'pdf.worker.mjs'), '');
  assert.doesNotThrow(() => verifyAppFiles(dir));
  for (const name of ['.env', '.env.local', '.infinitykeys', 'MASTER.KEY', 'vault.enc', 'snapshot.ikbackup', 'vault.ikexport.json', 'Debug-Plaintext.json', 'bundle.js.map']) {
    assert.equal(forbiddenPackageEntry(name), true, name);
    const nested = path.join(app, 'nested');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, name), '');
    assert.throws(() => verifyAppFiles(dir), /Unexpected staged package file/);
    fs.unlinkSync(path.join(nested, name));
  }
});


test('privileged desktop IPC is limited to the current top-level application page', () => {
  const url = 'file:///synthetic/renderer/index.html';
  const frame = { url };
  const contents = { mainFrame: frame };
  const event = { sender: contents, senderFrame: frame };
  assert.equal(trustedDesktopSender(event, contents, url), true);
  assert.equal(trustedDesktopSender(event, undefined, url), false);
  assert.equal(trustedDesktopSender({ ...event, sender: {} }, contents, url), false);
  assert.equal(trustedDesktopSender({ ...event, senderFrame: { url } }, contents, url), false);
  assert.equal(trustedDesktopSender({ ...event, senderFrame: null }, contents, url), false);
  assert.equal(trustedDesktopSender(event, contents, 'file:///synthetic/other.html'), false);
});
