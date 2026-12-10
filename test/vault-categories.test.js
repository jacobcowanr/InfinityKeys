// Which vault tab a key belongs to. Made-up keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VAULT_TABS, vaultCategory, vaultCategoryCounts } from '../src/renderer/vault-categories.js';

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
  assert.deepEqual(VAULT_TABS.map(t => t.id), ['all', 'regular', 'uncensored', 'scrapers', 'tokens', 'secrets', 'ssh']);
  const keys = [
    { name: 'Alpha', provider: 'groq' },
    { name: 'Beta-Heretic', provider: 'custom' },
    { name: 'search', provider: 'exa' },
    { name: 'GITHUB_TOKEN', token: { kind: 'token', provider: 'github' } },
    { name: 'db_SECRET' },
    { name: 'ssh-box' },
  ];
  const counts = vaultCategoryCounts(keys);
  assert.equal(counts.all, keys.length);
  const parts = ['regular', 'uncensored', 'scrapers', 'tokens', 'secrets', 'ssh'].reduce((n, id) => n + counts[id], 0);
  assert.equal(parts, keys.length);
  assert.deepEqual(
    ['regular', 'uncensored', 'scrapers', 'tokens', 'secrets', 'ssh'].map(id => counts[id]),
    [1, 1, 1, 1, 1, 1]);
});
