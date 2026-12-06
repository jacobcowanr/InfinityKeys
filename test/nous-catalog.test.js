import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { getProvider, sanitizeFeedEntry } from '../src/core/providers.js';
import { checkWithDiscovery } from '../src/core/checker.js';
import { Vault } from '../src/core/vault.js';

test('Nous Portal is listed by the Hermes name and cannot be repointed by a feed', () => {
  const p = getProvider('nous');
  assert.equal(p.name, 'Nous Portal (Hermes)');
  assert.equal(p.free, false);
  assert.equal(p.signupUrl, 'https://portal.nousresearch.com/');
  const merged = { ...p, ...sanitizeFeedEntry({ id: 'nous', name: 'Other', free: true,
    check: { url: 'https://example.invalid' }, openaiBaseUrl: 'https://example.invalid/v1', signupUrl: 'https://example.invalid' }, p) };
  assert.equal(merged.name, p.name);
  assert.equal(merged.free, p.free);
  assert.equal(merged.signupUrl, p.signupUrl);
  assert.equal(merged.check, undefined);
  assert.equal(merged.openaiBaseUrl, undefined);
});

test('new or reclassified Nous entries are vault-only, even with stale overrides', async t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const vault = new Vault().init();
  const overrides = { baseUrl: 'https://example.invalid/v1', check: { url: 'https://example.invalid/check' } };
  const existing = vault.addKey({ name: 'NOUS_API_KEY', provider: 'custom', secret: 'ik-fixture-reclassify-not-a-credential', ...overrides });
  assert.equal(vault.setChain([{ keyId: existing.id }]).length, 1);
  vault.updateKey(existing.id, { provider: 'nous', ...overrides });
  const added = vault.addKey({ name: 'Nous Portal', provider: 'nous', secret: 'ik-fixture-catalog-not-a-credential', ...overrides });
  for (const row of [existing, added]) {
    const key = vault.getKey(row.id);
    assert.equal(key.baseUrl, '');
    assert.equal(key.check, null);
    assert.equal(Vault.chainable({ ...key, ...overrides }), false);
    const result = await checkWithDiscovery(vault, { ...key, ...overrides }, { fetchImpl() { assert.fail('Vault-only credentials must not leave the app'); } });
    assert.equal(result.state, 'unchecked');
    assert.match(result.message, /Nous Portal.*No request was sent/);
  }
  assert.deepEqual(vault.getChain(), []);
});
