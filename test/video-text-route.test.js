import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { LOCAL_VIDEO_TEXT_PATH } from '../src/core/local-video-text.js';

test('video OCR accepts only local universal-key calls and never sends media to a provider', async t => {
  const home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway, readGatewayLog } = await import('../src/core/gateway.js');
  const vault = new Vault().init();
  const key = vault.getSettings().universalKey;
  const scoped = vault.createScopedKey({ label: 'Text test' }).key;
  const avi = fs.readFileSync(new URL('./fixtures/local-video-text.avi', import.meta.url));
  let calls = 0, block = false;
  const gateway = createGateway({ vault, fetchImpl: async () => assert.fail('Media must never reach an upstream provider'),
    recognizeVideo: async ({ width, height, durationMs, samples }) => {
      calls++;
      return { width, height, durationMs, frames: samples.map(({timestampMs}) => ({
        timestampMs, text: block ? key : 'Synthetic text seen on screen'
      })) };
    }
  });
  const origin = `http://127.0.0.1:${await gateway.start(0)}`;
  t.after(async () => { await gateway.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const send = (token, headers = {}, body = avi) => fetch(origin + LOCAL_VIDEO_TEXT_PATH, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'video/x-msvideo', ...headers }, body
  });
  for (const [response, status] of [
    [await send(''), 401],
    [await send(scoped), 403],
    [await send(key, { Origin: origin }), 403],
    [await send(key, { 'Content-Type': 'video/mp4' }), 415],
    [await send(key, {}, avi.subarray(0, 24)), 400],
  ]) {
    assert.equal(response.status, status);
    await response.text();
  }
  assert.equal(calls, 0);
  let r = await send(key);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const result = await r.json();
  assert.equal(result.provider, 'apple-vision-local');
  assert.deepEqual(result.frames.map(f => f.timestampMs), [0, 1000]);
  assert.ok(result.frames.every(f => f.text === 'Synthetic text seen on screen'));
  block = true;
  r = await send(key);
  assert.equal(r.status, 400);
  assert.doesNotMatch(await r.text(), /Synthetic text|ik-/);
  assert.equal(calls, 2);
  assert.doesNotMatch(JSON.stringify(readGatewayLog()), /Synthetic text seen on screen/);
});
