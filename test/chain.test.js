// Fallback chain is built only from saved keys: picker data, add/move/remove, stale entries,
// MCP-style validation and the phone dashboard endpoint. Fake keys only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let Vault, vault, ids = {};
before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  vault = new Vault().init();
  ids.g1 = vault.addKey({ name: 'Groq main', provider: 'groq', secret: 'gsk_fakefakefakefakefake0001' }).id;
  ids.g2 = vault.addKey({ name: 'Groq spare', provider: 'groq', secret: 'gsk_fakefakefakefakefake0002' }).id;
  ids.or = vault.addKey({ name: 'OpenRouter', provider: 'openrouter', secret: 'sk-or-v1-fakefakefakefakefake0003' }).id;
  ids.brave = vault.addKey({ name: 'Brave', provider: 'brave', secret: 'BSAfakefakefakefakefake0004' }).id;
});

test('picker only offers providers that have saved chainable keys, masked, with health', () => {
  const opts = vault.chainOptions();
  assert.deepEqual(opts.map(g => g.provider).sort(), ['groq', 'openrouter'], 'providers with no keys (and non-LLM keys) are not offered');
  const groq = opts.find(g => g.provider === 'groq');
  assert.equal(groq.keys.length, 2);
  assert.ok(groq.keys.every(k => k.masked.includes('…') && !k.masked.includes('fakefakefake')), 'masked only');
  assert.ok(groq.keys.every(k => k.state === 'unchecked' && k.inChain === false));
  assert.ok(!JSON.stringify(opts).includes('gsk_fakefakefakefakefake0001'), 'no secrets in picker data');
});

test('add one key, add all of a provider, reorder, set a model, remove', () => {
  vault.addToChain([ids.or]);
  vault.addToChain([ids.g1, ids.g2, ids.g1]);   // "add all", with a duplicate
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [ids.or, ids.g1, ids.g2]);
  vault.moveInChain(ids.g2, 0);
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [ids.g2, ids.or, ids.g1]);
  vault.setChainModel(ids.or, '  openai/gpt-4o-mini ');
  assert.equal(vault.getChain().find(c => c.keyId === ids.or).model, 'openai/gpt-4o-mini');
  assert.equal(vault.chainOptions().find(g => g.provider === 'groq').keys.find(k => k.id === ids.g2).chainPosition, 1);
  vault.removeFromChain(ids.g1);
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [ids.g2, ids.or]);
});

test('no manual entries: unknown ids and non-LLM keys are refused', () => {
  assert.throws(() => vault.addToChain(['not-a-key']), /Unknown key id/);
  assert.throws(() => vault.addToChain([ids.brave]), /not a chain-ready key/);
  assert.throws(() => vault.setChain([{ keyId: 'made-up', model: 'x' }]), /Unknown key id/);
  assert.throws(() => vault.setChainModel('made-up', 'x'), /not in the chain/);
});

test('saved chains still load; entries for deleted keys are dropped and counted', () => {
  // simulate a legacy chain entry whose key was removed outside the app
  vault.mutate(d => { d.chain.push({ keyId: 'deleted-key-id', model: 'old' }); });
  assert.equal(vault.getChain().length, 2, 'stale entry is hidden from the chain view');
  assert.equal(vault.pruneChain(), 1);
  assert.equal(vault.pruneChain(), 0);
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [ids.g2, ids.or], 'the rest of the saved chain is untouched');
  // setChain tolerates stale entries that were already there (drops them) but not new unknown ones
  vault.mutate(d => { d.chain.push({ keyId: 'gone', model: '' }); });
  vault.setChain(vault.read().chain);
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [ids.g2, ids.or]);
});

test('smart-routing overrides only accept providers that have saved keys', async () => {
  const { cleanRouteEntries } = await import('../src/core/routing.js');
  const keys = vault.read().keys;
  assert.deepEqual(cleanRouteEntries([{ provider: 'groq', model: ' llama ' }, { provider: 'groq', model: 'llama' }, { provider: 'openrouter' }], keys),
    [{ provider: 'groq', model: 'llama' }, { provider: 'openrouter', model: '' }]);
  assert.throws(() => cleanRouteEntries([{ provider: 'mistral' }], keys), /No saved key for provider "mistral"/);
});

test('guided setup calls a key free only when its chosen model is known to be free', () => {
  const v = new Vault().init(), pro = v.addKey({ name: 'Gemini pro', provider: 'google', secret: 'AIzaFakeFakeFakeFake0009' }).id;
  const free = () => v.chainOptions().find(g => g.provider === 'google').keys.find(k => k.id === pro).free;
  assert.equal(free(), true, 'its free-tier model');
  v.addToChain([pro]); v.setChain(v.read().chain.map(c => (c.keyId === pro ? { ...c, model: 'gemini-2.5-pro' } : c)));
  assert.equal(free(), false, 'a paid model');
});
