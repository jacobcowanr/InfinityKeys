import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { getProvider, sanitizeFeedEntry } from '../src/core/providers.js';
import { checkWithDiscovery } from '../src/core/checker.js';
import { Vault } from '../src/core/vault.js';

const NOUS_V1 = 'https://inference-api.nousresearch.com/v1';

test('Nous Portal is listed by the Hermes name, serves chat, and cannot be repointed by a feed', () => {
  const p = getProvider('nous');
  assert.equal(p.name, 'Nous Portal (Hermes)');
  assert.equal(p.free, false);
  assert.equal(p.signupUrl, 'https://portal.nousresearch.com/');
  assert.equal(p.openaiBaseUrl, NOUS_V1);
  assert.equal(p.defaultModel, 'deepseek/deepseek-v4-flash');
  assert.equal(p.check, undefined, 'its /models answers without a key, so it is no check');
  const merged = { ...p, ...sanitizeFeedEntry({ id: 'nous', name: 'Other', free: true, defaultModel: 'paid/model',
    check: { url: 'https://example.invalid' }, openaiBaseUrl: 'https://example.invalid/v1', signupUrl: 'https://example.invalid' }, p) };
  assert.equal(merged.name, p.name);
  assert.equal(merged.free, p.free);
  assert.equal(merged.signupUrl, p.signupUrl);
  assert.equal(merged.check, undefined);
  assert.equal(merged.openaiBaseUrl, NOUS_V1);
  assert.equal(merged.defaultModel, p.defaultModel);
});

test('Nous keys can join the chain, and checking one sends no request', async t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const vault = new Vault().init();
  const existing = vault.addKey({ name: 'NOUS_API_KEY', provider: 'custom', secret: 'ik-fixture-reclassify-not-a-credential', baseUrl: NOUS_V1 });
  assert.equal(vault.setChain([{ keyId: existing.id }]).length, 1);
  vault.updateKey(existing.id, { provider: 'nous', baseUrl: '' });
  const added = vault.addKey({ name: 'Nous Portal', provider: 'nous', secret: 'ik-fixture-catalog-not-a-credential' });
  for (const row of [existing, added]) {
    const key = vault.getKey(row.id);
    assert.equal(Vault.chainable(key), true);
    const result = await checkWithDiscovery(vault, key, { fetchImpl() { assert.fail('a Nous key has no free check, so nothing is sent'); } });
    assert.equal(result.state, 'unchecked');
    assert.match(result.message, /Nous Portal.*No request was sent/);
  }
  assert.deepEqual(vault.getChain().map(c => c.keyId), [existing.id], 'reclassifying to Nous keeps it in the chain');
  vault.addToChain([added.id]);
  assert.equal(vault.getChain().length, 2);
});

test('DeepSeek Harness falls through to a Nous key on its chat endpoint with the default model', async t => {
  const home = tempHome();
  const { createGateway } = await import('../src/core/gateway.js');
  const vault = new Vault().init();
  const secret = 'ik-fixture-nous-gateway-not-a-credential';
  const nous = vault.addKey({ name: 'Nous Portal', provider: 'nous', secret });
  vault.setChain([{ keyId: nous.id }]);
  const seen = [];
  const gw = createGateway({ vault, fetchImpl: async (url, opts) => {
    seen.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    return Response.json({ choices: [{ message: { content: 'nous OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 2, completion_tokens: 3 } });
  } });
  const port = await gw.start(0);
  t.after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const r = await fetch(`http://127.0.0.1:${port}/deepseek/v1/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': vault.getSettings().universalKey },
    body: JSON.stringify({ model: 'deepseek-v4-pro', max_tokens: 64, messages: [{ role: 'user', content: 'Hello' }] })
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).content[0].text, 'nous OK');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `${NOUS_V1}/chat/completions`);
  const auth = new Headers(seen[0].headers).get('authorization');
  assert.equal(auth, 'Bearer ' + secret);
  assert.equal(seen[0].body.model, 'deepseek/deepseek-v4-flash');
});
