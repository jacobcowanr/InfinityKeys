// High residual regressions after Wave 1. Synthetic fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanPlan } from '../src/core/discover.js';
import { previewUrl } from '../src/core/agent-setup.js';
import { applyGuardrails } from '../src/core/guardrails.js';
import { localContext } from '../src/core/local-chat.js';
import { setTailscaleStatusReader } from '../src/core/net.js';

test('a key name without a base URL is not scanned against a known service', () => {
  assert.deepEqual(scanPlan({ name: 'NOUS_API_KEY', provider: 'custom' }), []);
});

test('previewUrl redacts secret-like path segments as well as userinfo and query', () => {
  const shown = previewUrl('https://user:secret@old.example/v1/sk-fakePathSecret0001?token=abc');
  assert.equal(shown.includes('secret'), false);
  assert.equal(shown.includes('sk-fakePathSecret0001'), false);
  assert.equal(shown.includes('token=abc'), false);
  assert.match(shown, /old\.example/);
});

test('base64 image data without a media MIME is scanned instead of sealed', () => {
  const KEY = 'my-saved-key-00000000000';
  const body = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', data: KEY } }] }] };
  const r = applyGuardrails(body, { secrets: 'redact' }, { secrets: [{ value: KEY, label: 'Groq' }] });
  assert.ok(!JSON.stringify(r.body).includes(KEY));
});

test('local context probes refuse a same-origin HTTPS hop that drops to HTTP', async () => {
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  const hops = [];
  const n = await localContext(
    { key: { baseUrl: 'https://models.example/v1', secret: 'sk-fake-local-hop-000000000001' }, model: 'big-local' },
    async (url) => {
      hops.push(String(url));
      return { status: 302, headers: { get: () => 'http://models.example/v1/models' }, ok: false, json: async () => ({}) };
    }
  );
  assert.equal(n, 0);
  assert.deepEqual(hops, ['https://models.example/v1/models']);
  setTailscaleStatusReader(null);
});

test('encrypted export always asks again instead of using the 60s unlock window', async () => {
  const fs = await import('node:fs');
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.match(main, /forceAuth\('export your keys', \{ ignoreFresh: true \}\)/);
  assert.doesNotMatch(main, /else await requireUnlock\('export your keys'\)/);
});

test('unscannable keys are told to add a base URL, not that the name matched nothing', async () => {
  const { unscannableReason } = await import('../src/core/discover.js');
  assert.match(unscannableReason({ name: 'NOUS_API_KEY', provider: 'custom' }), /base URL/);
  assert.doesNotMatch(unscannableReason({ name: 'NOUS_API_KEY', provider: 'custom' }), /name matches/);
});
