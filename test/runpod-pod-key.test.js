// RunPod in the Add key list: one entry for the account key and for a pod's own model key. Fake keys only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

const POD = 'https://abc123-8080.proxy.runpod.net/v1';
const POD_SECRET = 'fake-pod-model-key-0000000000';
const ACCOUNT_SECRET = 'rpa_' + 'A1'.repeat(20);
let checkKey, link, podKey;

before(async () => {
  tempHome();
  ({ checkKey } = await import('../src/core/checker.js'));
  link = await import('../src/core/server-link.js');
  podKey = await import('../src/renderer/pod-key.js');
});

const checkedAt = async (key) => {
  let url;
  await checkKey({ provider: 'runpod', ...key }, { fetchImpl: async (u) => { url = String(u); return new Response('{}', { status: 200 }); } });
  return url;
};

test('a pod\'s model key is checked at the pod, and never sent to RunPod\'s account API', async () => {
  assert.equal(await checkedAt({ secret: POD_SECRET, baseUrl: POD }), `${POD}/models`);
  assert.equal(await checkedAt({ secret: POD_SECRET, baseUrl: `${POD}/` }), `${POD}/models`);
});

test('the account key is checked at RunPod, and never sent to a pod', async () => {
  const account = 'https://api.runpod.io/v2/pods';
  assert.equal(await checkedAt({ secret: ACCOUNT_SECRET }), account);
  assert.equal(await checkedAt({ secret: ACCOUNT_SECRET, baseUrl: POD }), account);
  assert.equal(await checkedAt({ secret: ACCOUNT_SECRET, baseUrl: 'https://api.runpod.ai/v2/x/openai/v1' }), account);
});

test('only RunPod\'s own proxy counts as a pod address', () => {
  assert.equal(podKey.isPodAddress(POD), true);
  for (const bad of ['http://abc123-8080.proxy.runpod.net/v1', 'https://abc123-8080.proxy.runpod.net.evil.example/v1', 'https://proxy.runpod.net/v1', 'nope', '', undefined]) {
    assert.equal(podKey.isPodAddress(bad), false, String(bad));
  }
});

test('a pod\'s model key can be linked to its pod, but is never offered as the account key', () => {
  const account = { id: 'a', name: 'account', provider: 'runpod', secret: ACCOUNT_SECRET };
  const pod = { id: 'p', name: 'pod', provider: 'runpod', secret: POD_SECRET, baseUrl: POD };
  const other = { ...pod, id: 'q', name: 'other pod' };
  const keys = [account, pod, other];
  assert.equal(link.cleanServerLink({ host: 'runpod', accountKeyId: 'a', podId: 'abc123' }, { key: pod, keys }).podId, 'abc123');
  assert.throws(() => link.cleanServerLink({ host: 'runpod', accountKeyId: 'q', podId: 'abc123' }, { key: pod, keys }), /RunPod account key/);
  assert.equal(podKey.isPodKey({ provider: 'runpod', masked: 'rpa_…abcd', baseUrl: POD }), false);
});

test('RunPod is in the Add key list, and its address hint covers both kinds of key', () => {
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const entry = JSON.parse(read('../data/providers.json')).providers.find(p => p.id === 'runpod');
  assert.equal(entry.name, 'RunPod');
  assert.equal(entry.baseUrlRequired, true);
  assert.equal(entry.baseUrlHint, 'https://<POD_ID>-8080.proxy.runpod.net/v1');
  assert.match(read('../src/renderer/app.js'), /Account key \(starts with rpa_\): leave this blank/);
});
