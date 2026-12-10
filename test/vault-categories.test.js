// Which vault tab a key belongs to. Made-up keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VAULT_TABS, FILEABLE_CATEGORIES, vaultCategory, vaultCategoryCounts } from '../src/renderer/vault-categories.js';

const cat = (k, providerCategory) => vaultCategory(k, providerCategory);

test('ordinary LLM keys are regular keys', () => {
  assert.equal(cat({ name: 'Groq personal', provider: 'groq' }), 'regular');
  assert.equal(cat({ name: 'OPENAI_API_KEY', provider: 'openai' }), 'regular');
  assert.equal(cat({ name: 'work key', provider: 'custom', tags: ['work', 'home'] }), 'regular');
  assert.equal(cat({}), 'regular');
  assert.equal(cat(null), 'regular');
});

test('uncensored keys keep their existing meaning (name or tag)', () => {
  assert.equal(cat({ name: 'Beta-Heretic', provider: 'custom' }), 'uncensored');
  assert.equal(cat({ name: 'Venice', tags: ['Uncensored'] }), 'uncensored');
  assert.equal(cat({ name: 'Venice', tags: ['censored'] }), 'regular');
});

test('web-scraper keys: search providers, the search catalog category, or a scraper name', () => {
  for (const provider of ['tavily', 'exa', 'firecrawl', 'brave', 'linkup']) {
    assert.equal(cat({ name: 'search key', provider }), 'scrapers', provider);
  }
  assert.equal(cat({ name: 'Brave wallet', provider: 'custom' }, 'search'), 'scrapers');
  assert.equal(cat({ name: 'my scraper key', provider: 'custom' }), 'scrapers');
  assert.equal(cat({ name: 'example-generating key', provider: 'custom' }), 'regular');
});

test('token-flagged keys are tokens (the core already classified them)', () => {
  assert.equal(cat({ name: 'GITHUB_TOKEN', provider: 'github', token: { kind: 'token', provider: 'github' } }), 'tokens');
  assert.equal(cat({ name: 'ci bot', tags: ['token'] }), 'tokens');
});

test('ssh keys: ssh in the name or purpose, or an ssh tag', () => {
  assert.equal(cat({ name: 'ssh-deploy', provider: 'custom' }), 'ssh');
  assert.equal(cat({ name: 'Prod tunnel', purpose: 'SSH tunnel to the dev box' }), 'ssh');
  assert.equal(cat({ name: 'box login', tags: ['SSH'] }), 'ssh');
  assert.equal(cat({ name: 'mysshkey', provider: 'custom' }), 'regular');
});

test('secrets: secret/password/credential in the name or purpose, or a secret tag', () => {
  assert.equal(cat({ name: 'deploy_SECRET', provider: 'custom' }), 'secrets');
  assert.equal(cat({ name: 'db login', purpose: 'Password for the staging DB' }), 'secrets');
  assert.equal(cat({ name: 'signing', tags: ['secret'] }), 'secrets');
  assert.equal(cat({ name: 'secretary-pool key', provider: 'custom' }), 'regular');
});

test('precedence: explicit tags win, then ssh, uncensored, tokens, scrapers, secrets', () => {
  assert.equal(cat({ name: 'Beta-Heretic', tags: ['ssh'] }), 'ssh');
  assert.equal(cat({ name: 'ssh heretic box' }), 'ssh');
  assert.equal(cat({ name: 'heretic tavily', provider: 'tavily' }), 'uncensored');
  assert.equal(cat({ name: 'tavily ci', provider: 'tavily', token: { kind: 'token', provider: 'tavily' } }), 'tokens');
  assert.equal(cat({ name: 'scraper secret', provider: 'custom' }), 'scrapers');
  assert.equal(cat({ name: 'Alpha', tags: ['scraper'] }), 'scrapers');
  assert.equal(cat({ name: 'Alpha', tags: ['secrets'] }), 'secrets');
});

test('every key lands in exactly one tab, and the tab list is stable', () => {
  const ids = ['providers', 'regular', 'uncensored', 'scrapers', 'tokens', 'secrets', 'ssh'];
  assert.deepEqual(VAULT_TABS.map(t => t.id), ids);
  const keys = [
    { name: 'Hosted key', provider: 'custom', category: 'providers' },
    { name: 'Alpha', provider: 'groq' },
    { name: 'Beta-Heretic', provider: 'custom' },
    { name: 'search', provider: 'exa' },
    { name: 'GITHUB_TOKEN', token: { kind: 'token', provider: 'github' } },
    { name: 'db_SECRET' },
    { name: 'ssh-box' },
  ];
  const counts = vaultCategoryCounts(keys);
  assert.equal(counts.all, keys.length);
  const parts = ids.reduce((n, id) => n + counts[id], 0);
  assert.equal(parts, keys.length);
  assert.deepEqual(ids.map(id => counts[id]), [1, 1, 1, 1, 1, 1, 1]);
});

test('a hand-set Category outranks every heuristic', () => {
  assert.equal(cat({ name: 'ssh-deploy', category: 'regular' }), 'regular');
  assert.equal(cat({ name: 'Plain key', category: 'uncensored' }), 'uncensored');
  assert.equal(cat({ name: 'db_SECRET', category: 'scrapers' }), 'scrapers');
  assert.equal(cat({ name: 'search', provider: 'exa', category: 'secrets' }), 'secrets');
  assert.equal(cat({ name: 'whatever', category: 'tokens' }), 'regular', 'Tokens is the app\'s own classification, not a hand-set filing');
  assert.equal(cat({ name: 'whatever', category: 'bogus' }), 'regular', 'an unknown stored value is ignored');
  assert.deepEqual(FILEABLE_CATEGORIES.map(c => c.id), ['providers', 'regular', 'uncensored', 'scrapers', 'secrets', 'ssh']);
});

test('the core vault stores, exposes and validates a hand-set category', async () => {
  const { tempHome } = await import('./helpers.js');
  tempHome();
  const { Vault, FILEABLE_CATEGORIES: coreIds } = await import('../src/core/vault.js');
  // The renderer names the categories and the core validates them.
  assert.deepEqual(coreIds, FILEABLE_CATEGORIES.map(c => c.id));
  const v = new Vault().init();
  const k = v.addKey({ name: 'Plain name', provider: 'custom', secret: 'fixture-key-only-1', category: 'ssh' });
  assert.equal(k.category, 'ssh');
  assert.equal(v.updateKey(k.id, { category: 'secrets' }).category, 'secrets');
  assert.equal(v.updateKey(k.id, { category: 'providers' }).category, 'providers');
  assert.equal(v.getKey(k.id).provider, 'custom');
  assert.equal(v.updateKey(k.id, { category: '' }).category, '', 'empty is back to Automatic');
  assert.equal(v.updateKey(k.id, { category: 'nope' }).category, '', 'an unknown value clears back to Automatic');
  assert.equal(v.addKey({ name: 'Other', provider: 'custom', secret: 'fixture-key-only-2', category: 'nope' }).category, '');
  assert.equal(v.getKey(k.id).category, '', 'the validated value is what is stored, not what was sent');
});
