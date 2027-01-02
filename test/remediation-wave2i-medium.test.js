// Synthetic regressions for Wave 2I. Fake keys and local fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validWebhookUrl } from '../src/core/alerts.js';
import { tempHome } from './helpers.js';
import fs from 'node:fs';

test('alert webhooks refuse private and loopback hosts, including 172.16/12', () => {
  assert.throws(() => validWebhookUrl('https://172.16.0.8/hook'), /public/);
  assert.throws(() => validWebhookUrl('https://10.0.0.8/hook'), /public/);
  assert.throws(() => validWebhookUrl('https://192.168.1.8/hook'), /public/);
  assert.equal(validWebhookUrl('https://hooks.example.com/x'), 'https://hooks.example.com/x');
});

test('file-backed vault keys are reported as file protection', async () => {
  const home = tempHome();
  try {
    const C = await import('../src/core/crypto.js');
    C.resetKeyCache();
    C.getDataKey({ allowCreate: true });
    assert.equal(C.keyProtection(), 'file');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
