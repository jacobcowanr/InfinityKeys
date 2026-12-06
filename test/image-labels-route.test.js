import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { LOCAL_IMAGE_LABELS_PATH } from '../src/core/local-image-labels.js';

test('image labels require the local universal key, reject bad inputs and stay in-process', async t => {
  const home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway, readGatewayLog } = await import('../src/core/gateway.js');
  const vault = new Vault().init();
  const key = vault.getSettings().universalKey;
  const scoped = vault.createScopedKey({ label: 'No image labels' }).key;
  const png = Buffer.from('89504e470d0a1a0a0000000d', 'hex');
  let invocations = 0;
  const gw = createGateway({ vault, fetchImpl: async () => assert.fail('No provider calls allowed'),
    labelImage: async (raw, opts) => {
      invocations++;
      assert.deepEqual(raw, png);
      assert.equal(opts.format, 'png');
      return { width: 800, height: 400, labels: [{ label: 'synthetic_test_label', score: .8 }] };
    }
  });
  const origin = `http://127.0.0.1:${await gw.start(0)}`;
  t.after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const send = (token = key, headers = {}) => fetch(origin + LOCAL_IMAGE_LABELS_PATH, { method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png', ...headers }, body: png });
  for (const [token, headers, status] of [
    ['', {}, 401], [scoped, {}, 403], [key, { Origin: origin }, 403], [key, { 'Content-Type': 'image/svg+xml' }, 415],
    [key, { 'Content-Type': 'image/jpeg' }, 400]
  ]) {
    const got = await send(token, headers);
    assert.equal(got.status, status);
    await got.text();
  }
  assert.equal(invocations, 0);
  const r = await send();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const body = await r.json();
  assert.deepEqual(body, { width: 800, height: 400, labels: [{ label: 'synthetic_test_label', score: .8 }], provider: 'apple-vision-local' });
  assert.equal(invocations, 1);
  assert.doesNotMatch(JSON.stringify(readGatewayLog()), /synthetic_test_label/);
});
