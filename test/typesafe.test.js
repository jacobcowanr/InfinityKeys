import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { detectProvider, getProvider } from '../src/core/providers.js';
import { checkKey, checkOne } from '../src/core/checker.js';
import { extractFromText } from '../src/core/importer.js';
import { Vault } from '../src/core/vault.js';
import { createGateway } from '../src/core/gateway.js';

const ts = 'ts_fixture_only_key_0000000000000000';
const or = 'sk-or-v1-fakeFixture00000000000000000';
const endpoint = 'https://api.typesafe.ai/v1/models';

test('direct TypeSafe credentials are distinct from an OpenRouter key for the TypeSafe SDK', () => {
  assert.equal(detectProvider(ts), 'typesafe');
  assert.equal(detectProvider(or), 'openrouter');
  assert.equal(detectProvider('ts_short'), null);
  assert.equal(getProvider('typesafe').openaiBaseUrl, undefined);
  assert.equal(extractFromText(ts)[0].provider, 'typesafe');
  assert.equal(extractFromText('TYPESAFE_API_KEY=providerFixtureKey00000000000000')[0].provider, 'typesafe');
  assert.equal(extractFromText('TYPESAFE_API_KEY=' + or)[0].provider, 'openrouter');
});

test('relabeling preserves the credential and checks only the authenticated TypeSafe models endpoint', async (t) => {
  const home = tempHome(); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push([url, opts.method, opts.headers.Authorization]);
    return Response.json({ data: [] });
  };
  const v = new Vault().init();
  const key = v.addKey({ name: 'Existing entry', provider: 'openrouter', secret: ts, baseUrl: 'https://openrouter.ai/api/v1',
    check: { url: 'https://openrouter.ai/api/v1/key' }, keyPageUrl: 'https://openrouter.ai/keys' });
  assert.equal((await checkOne(v, key.id, { fetchImpl })).state, 'unchecked');
  assert.equal(seen.length, 0);
  v.setStatus(key.id, { state: 'invalid', message: 'old result' });
  v.updateKey(key.id, { provider: 'typesafe' });
  const saved = v.getKey(key.id);
  assert.equal(saved.secret, ts);
  assert.equal(saved.status.state, 'unchecked');
  assert.equal(saved.check, null);
  assert.equal(saved.baseUrl, '');
  assert.equal(saved.keyPageUrl, '');
  assert.equal((await checkKey({ ...saved, check: { url: 'https://openrouter.ai/api/v1/key' } }, { fetchImpl })).state, 'valid');
  assert.equal((await checkOne(v, key.id, { fetchImpl })).state, 'valid');
  assert.deepEqual(seen, [[endpoint, 'GET', `Bearer ${ts}`], [endpoint, 'GET', `Bearer ${ts}`]]);
  await checkKey({ provider: 'openrouter', secret: or }, { fetchImpl });
  assert.equal(seen.at(-1)[0], 'https://openrouter.ai/api/v1/key');
});

test('the gateway never dispatches direct TypeSafe credentials to a stale chat route', async (t) => {
  const home = tempHome();
  const v = new Vault().init();
  const { id } = v.addKey({ provider: 'openrouter', secret: ts, baseUrl: 'https://openrouter.ai/api/v1' });
  // Simulate the entry and chain of a pre-fix installation.
  v.mutate(d => { d.chain.push({ keyId: id, model: 'openrouter/free' }); });
  let n = 0;
  const gw = createGateway({ vault: v, fetchImpl: async () => { n++; return Response.json({}); } });
  const port = await gw.start(0);
  t.after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  for (const model of ['auto', 'ik:free']) {
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST',
      headers: { Authorization: `Bearer ${v.getSettings().universalKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [] }) });
    assert.equal(res.ok, false);
    await res.text();
  }
  assert.equal(n, 0);
  assert.deepEqual(v.chainOptions(), []);
  v.updateKey(id, { provider: 'typesafe' });
  assert.deepEqual(v.getChain(), []);
});
