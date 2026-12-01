// Tokens are not API keys: they are recognised by name or value, stored in the Tokens section, never health-checked, never chained.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { classifyToken } from '../src/renderer/token-kind.js';

let home, Vault, checker, importer;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); checker = await import('../src/core/checker.js'); importer = await import('../src/core/importer.js'); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('what is a token and what stays an API key', () => {
  assert.equal(classifyToken('CLAUDE_CODE_OAUTH_TOKEN', 'x'.repeat(30))?.provider, 'anthropic');
  assert.equal(classifyToken('SOMETHING', 'sk-ant-oat01-' + 'a'.repeat(30))?.kind, 'oauth');
  assert.equal(classifyToken('SOMETHING', 'sk-ant-ort01-' + 'a'.repeat(30))?.field, 'refreshToken');
  assert.deepEqual(classifyToken('DISCORD_BOT_TOKEN', 'MTfake.fake.fake0000'), { kind: 'token', provider: 'discord', field: 'accessToken' });
  assert.equal(classifyToken('SLACK_BOT_TOKEN', 'xoxb-fake-0000')?.provider, 'slack');
  for (const keep of [['OPENAI_API_KEY', 'sk-proj-x'], ['GITHUB_TOKEN', 'ghp_x'], ['HF_TOKEN', 'hf_x'], ['GROQ_API_KEY', 'gsk_x'], ['TOKEN_LIMIT', '1000'], ['GOOGLE_CLOUD_PROJECT_ID', 'proj']])
    assert.equal(classifyToken(keep[0], keep[1]), null, keep[0]);
  assert.equal(classifyToken('MY_SERVICE_TOKEN', 'fake-0000', { providerKnown: true }), null, 'a value recognised as a provider key stays a key');
});

test('the importer sends DISCORD_BOT_TOKEN to the Tokens section with the right provider, and GITHUB_TOKEN stays a key', () => {
  const r = importer.extractFromText('DISCORD_BOT_TOKEN=MTfake.fake.fake0000000000\nGITHUB_TOKEN=ghp_' + 'a'.repeat(36) + '\nOPENAI_API_KEY=sk-proj-fake000000000000000000\n', 'a.env');
  const d = r.find(x => x.nameHint === 'DISCORD_BOT_TOKEN');
  assert.equal(d.oauth, true); assert.equal(d.tokenProvider, 'discord');
  assert.ok(!r.find(x => x.nameHint === 'GITHUB_TOKEN').oauth);
  assert.ok(!r.find(x => x.nameHint === 'OPENAI_API_KEY').oauth);
});

test('a stored key that is really a token is flagged, is not health-checked, and no request leaves the app', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'DISCORD_BOT_TOKEN', provider: 'custom', secret: 'MTfake.fake.fake0000000000' });
  assert.deepEqual(v.listKeys().find(x => x.id === k.id).token, { kind: 'token', provider: 'discord' });
  let called = 0;
  const r = await checker.checkOne(v, k.id, { fetchImpl: async () => { called++; return new Response('{}'); } });
  assert.equal(called, 0, 'the token is never sent to a provider check');
  assert.equal(r.state, 'unchecked'); assert.match(r.message, /Move it to Tokens/);
  assert.ok(!v.getHealthBroken?.length);
});

test('moving keys to Tokens: secret preserved, key and chain entry gone, API keys refused, duplicates handled', async () => {
  const v = new Vault();
  const t = v.addKey({ name: 'CLAUDE_CODE_OAUTH_TOKEN', provider: 'anthropic', secret: 'sk-ant-oat01-' + 'a'.repeat(30), notes: 'my login' });
  const api = v.addKey({ name: 'OPENAI_API_KEY', provider: 'openai', secret: 'sk-proj-fake0000000000000000' });
  v.setChain([{ keyId: t.id }, { keyId: api.id }]);
  const r = v.moveKeysToTokens([t.id, api.id, 'nope']);
  assert.deepEqual(r.moved.map(m => m.name), ['CLAUDE_CODE_OAUTH_TOKEN']);
  assert.deepEqual(r.skipped.map(s => s.why).sort(), ['is an API key', 'not found']);
  const d = v.read();
  assert.ok(!d.keys.some(k => k.name === 'CLAUDE_CODE_OAUTH_TOKEN'), 'the API-key entry is gone');
  assert.deepEqual(d.chain.map(c => c.keyId), [api.id], 'and so is its chain entry');
  const tok = d.oauthTokens.find(x => x.name === 'CLAUDE_CODE_OAUTH_TOKEN');
  assert.equal(tok.provider, 'anthropic'); assert.equal(tok.fields.accessToken, 'sk-ant-oat01-' + 'a'.repeat(30)); assert.equal(tok.notes, 'my login');
  // moving a key whose token is already stored just removes the duplicate key
  const again = v.addKey({ name: 'CLAUDE_CODE_OAUTH_TOKEN', provider: 'anthropic', secret: 'sk-ant-oat01-' + 'a'.repeat(30) });
  const r2 = v.moveKeysToTokens([again.id]);
  assert.equal(r2.moved[0].alreadyStored, true);
  assert.equal(v.read().oauthTokens.filter(x => x.fields.accessToken === tok.fields.accessToken).length, 1);
});

test('wiring: Tokens tab, the stray-keys panel, the move action and IPC', () => {
  const rd = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const app = rd('../src/renderer/app.js'), main = rd('../src/main/main.js');
  assert.match(app, /data-goto="tokens"/); assert.match(app, /\n  tokens\(\) \{/); assert.match(app, /function tokenStrayPanel/);
  assert.match(app, /case 'moveTokens'/);
  assert.match(main, /handle\('keys:moveToTokens'/);
});
