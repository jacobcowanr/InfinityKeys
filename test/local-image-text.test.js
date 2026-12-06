import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { IMAGE_MAX_BYTES, LOCAL_IMAGE_TEXT_PATH, imageTextFormat, validateImageTextInput, validImageTextResult } from '../src/core/local-image-text.js';

const png = Buffer.from('89504e470d0a1a0a0000000d', 'hex');

test('image text checks MIME, raster signature and output bounds', () => {
  assert.equal(imageTextFormat('image/png'), 'png');
  assert.equal(imageTextFormat('image/jpeg'), 'jpeg');
  for (const mime of ['image/gif', 'image/svg+xml', 'image/png; foo=1', '__proto__', 'constructor']) assert.equal(imageTextFormat(mime), null);
  assert.equal(validateImageTextInput(png, 'png'), true);
  assert.equal(validateImageTextInput(png, 'jpeg'), false);
  assert.equal(validateImageTextInput(Buffer.from('not an image'), 'png'), false);
  assert.equal(validateImageTextInput(Buffer.alloc(IMAGE_MAX_BYTES + 1), 'png'), false);
  assert.equal(validImageTextResult({ text: '', width: 800, height: 400 }), true);
  assert.equal(validImageTextResult({ text: '', width: 4096, height: 4096 }), false);
  assert.equal(validImageTextResult({ text: 'é'.repeat(32769), width: 1, height: 1 }), false);
});

test('image text is local, exclusive and private; rejects unauthenticated, scoped, browser and mismatched inputs', async t => {
  const home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway, readGatewayLog } = await import('../src/core/gateway.js');
  const vault = new Vault().init();
  const key = vault.getSettings().universalKey;
  const scoped = vault.createScopedKey({ label: 'No image text' }).key;
  let release;
  let hold = false;
  let secret = false;
  let calls = 0;
  let upstream = 0;
  const gw = createGateway({ vault, fetchImpl: async () => { upstream++; throw Error('no upstream permitted'); },
    recognizeImage: async (raw, opts) => {
      calls++;
      assert.deepEqual(raw, png);
      assert.equal(opts.format, 'png');
      if (hold) await new Promise(r => { release = r; });
      return { text: secret ? key : 'Private OCR sample', width: 800, height: 400 };
    }
  });
  const origin = `http://127.0.0.1:${await gw.start(0)}`;
  const url = origin + LOCAL_IMAGE_TEXT_PATH;
  t.after(async () => { await gw.stop(); fs.rmSync(home, { force: true, recursive: true }); });
  const send = (token = key, opts = {}, body = png) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${token}`, ...opts }, body
  });
  for (const [token, opts, code] of [['', {}, 401], [scoped, {}, 403], [key, { Origin: origin }, 403],
    [key, { 'Content-Type': 'image/svg+xml' }, 415], [key, { 'Content-Type': 'image/jpeg' }, 400]]) {
    const response = await send(token, opts);
    assert.equal(response.status, code);
    await response.text();
  }
  assert.equal(calls, 0);
  const response = await send();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { text: 'Private OCR sample', width: 800, height: 400, provider: 'apple-vision-local' });
  secret = true;
  const blocked = await send();
  assert.equal(blocked.status, 400);
  assert.ok(!(await blocked.text()).includes(key));
  hold = true;
  const first = send();
  try {
    for (let i = 0; i < 50 && !release; i++) await new Promise(r => setTimeout(r, 10));
    assert.ok(release);
    const busy = await send();
    assert.equal(busy.status, 429);
    await busy.text();
  } finally { release?.(); await (await first).text(); }
  assert.equal(calls, 3);
  assert.equal(upstream, 0);
  assert.doesNotMatch(JSON.stringify(readGatewayLog()), /Private OCR sample/);
});
