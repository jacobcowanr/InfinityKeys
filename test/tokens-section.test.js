// Tokens are not API keys: they are recognised by name or value, stored in the Tokens section, never health-checked, never chained.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { classifyToken, classifyKey } from '../src/renderer/token-kind.js';

let home, Vault, checker, importer;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); checker = await import('../src/core/checker.js'); importer = await import('../src/core/importer.js'); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('what is a token and what stays an API key', () => {
  assert.equal(classifyToken('CLAUDE_CODE_OAUTH_TOKEN', 'x'.repeat(30))?.provider, 'anthropic');
  assert.equal(classifyToken('SOMETHING', 'sk-ant-oat01-' + 'a'.repeat(30))?.kind, 'oauth');
  assert.equal(classifyToken('SOMETHING', 'sk-ant-ort01-' + 'a'.repeat(30))?.field, 'refreshToken');
  assert.deepEqual(classifyToken('DISCORD_BOT_TOKEN', 'MTfake.fake.fake0000'), { kind: 'token', provider: 'discord', field: 'accessToken' });
  assert.equal(classifyToken('SLACK_BOT_TOKEN', 'xoxb-fake-0000')?.provider, 'slack');
  for (const v of ['ghp_x', 'gho_x', 'ghs_x', 'github_pat_x']) assert.deepEqual(classifyToken('SOMETHING', v), { kind: 'token', provider: 'github', field: 'accessToken' }, v);
  for (const keep of [['OPENAI_API_KEY', 'sk-proj-x'], ['HF_TOKEN', 'hf_x'], ['GROQ_API_KEY', 'gsk_x'], ['TOKEN_LIMIT', '1000'], ['GOOGLE_API_KEY', 'AIzaFAKE'], ['GEMINI_API_KEY', 'AIzaFAKE'], ['GOOGLE_CLOUD_API_KEY', 'AIzaFAKE']])
    assert.equal(classifyToken(keep[0], keep[1]), null, keep[0]);
  // Google Cloud settings are cloud-service values, not AI Studio keys.
  for (const name of ['GOOGLE_CLOUD_PROJECT_ID', 'GOOGLE_CLOUD_PROJECT_NUMBER', 'GCP_PROJECT', 'GCLOUD_REGION', 'GOOGLE_PROJECT_ID'])
    assert.deepEqual(classifyToken(name, 'demo-project-123'), { kind: 'token', provider: 'google', field: 'accessToken' }, name);
  assert.ok(classifyKey({ name: 'GOOGLE_CLOUD_PROJECT_NUMBER', provider: 'google', secret: '123456789012' }), 'a stored one filed under Google AI Studio is flagged too');
  assert.equal(classifyKey({ name: 'GOOGLE_CLOUD_API_KEY', provider: 'google', secret: 'AIza' + 'x'.repeat(35) }), null);
  assert.equal(classifyToken('MY_SERVICE_TOKEN', 'fake-0000', { providerKnown: true }), null, 'a value recognised as a provider key stays a key');
});

test('the importer sends DISCORD_BOT_TOKEN and GITHUB_TOKEN to the Tokens section with the right providers', () => {
  const r = importer.extractFromText('DISCORD_BOT_TOKEN=MTfake.fake.fake0000000000\nGITHUB_TOKEN=ghp_' + 'a'.repeat(36) + '\nOPENAI_API_KEY=sk-proj-fake000000000000000000\n', 'a.env');
  const d = r.find(x => x.nameHint === 'DISCORD_BOT_TOKEN');
  assert.equal(d.oauth, true); assert.equal(d.tokenProvider, 'discord');
  const g = r.find(x => x.nameHint === 'GITHUB_TOKEN');
  assert.equal(g.oauth, true); assert.equal(g.tokenProvider, 'github');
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
  assert.match(app, /\n  tokens\(\) \{/); assert.match(app, /vaultTabs\('tokens'\)/); assert.match(app, /function tokenStrayPanel/);
  assert.match(app, /case 'moveTokens'/);
  assert.match(main, /handle\('keys:moveToTokens'/);
});

// Built at runtime so no Discord-token-shaped literal sits in the source (secret scanners would flag it). FAKE value.
const FAKE_DISCORD_BOT = ['MT' + 'FAKE'.repeat(6), 'FAKE00', 'FAKE'.repeat(8)].join('.');

test('a Discord bot token is a token by its value shape, whatever it was called (CSV "API key" column, free-text label)', async () => {
  const tok = { kind: 'token', provider: 'discord', field: 'accessToken' };
  assert.deepEqual(classifyToken('Discord bot API key', FAKE_DISCORD_BOT), tok);
  assert.deepEqual(classifyToken('MY_SECRET', FAKE_DISCORD_BOT), tok);
  assert.deepEqual(classifyToken('Discord bot', 'not-the-usual-shape-0000000000'), tok, 'a Discord bot named in free text is a token');
  assert.equal(classifyToken('Mistral API key', 'a'.repeat(32)), null);
  assert.equal(classifyToken('Discord API key', 'a'.repeat(32)), null, 'only a Discord *bot* name makes a token without the shape');
  // The real upload path: CSV -> table rows -> candidates. A stub vault with nothing stored yet.
  const csv = `name,API key,base_url\nDiscord bot,${FAKE_DISCORD_BOT},\nAcme,acmeFAKEFAKEFAKEFAKEFAKEFAKEFAKE41,\n`;
  const r = await importer.scanUploads([{ name: 'keys.csv', bytes: Buffer.from(csv) }], { read: () => ({ keys: [], credentials: [], oauthTokens: [] }) });
  const d = r.find(x => /Discord/.test(x.name || ''));
  assert.equal(d?.kind, 'oauth', 'Discord row goes to Tokens');
  assert.equal(d.oauthProvider, 'discord');
  assert.equal(r.find(x => /Acme/.test(x.name || ''))?.kind, 'key', 'Acme stays an API key');
});

test('Add key form: a token is told apart from an API key as you type, and saved under Tokens', async () => {
  const { normalizeSecret } = importer;
  // A pasted "NAME=value" line keeps its name, so the name can decide (DISCORD_BOT_TOKEN, CLAUDE_CODE_OAUTH_TOKEN).
  const n = normalizeSecret('SLACK_BOT_TOKEN=xoxb-FAKE-0000-0000-FAKEFAKE');
  assert.equal(n.varName, 'SLACK_BOT_TOKEN'); assert.equal(n.value, 'xoxb-FAKE-0000-0000-FAKEFAKE');
  assert.equal(normalizeSecret('gsk_' + 'a'.repeat(40)).varName, '');
  // What the form asks: the picked provider alone never makes a token an API key...
  assert.equal(classifyKey({ name: n.varName, provider: 'groq', secret: n.value })?.provider, 'slack');
  assert.equal(classifyKey({ name: 'Work bot', provider: 'groq', secret: FAKE_DISCORD_BOT })?.provider, 'discord');
  // ...and an API key stays a key whatever it is called.
  assert.equal(classifyKey({ name: 'Groq token', provider: 'groq', secret: 'gsk_' + 'a'.repeat(40) }), null);
  assert.equal(classifyKey({ name: 'Together API token', provider: 'together', secret: 'f'.repeat(40) }), null);
  assert.equal(classifyKey({ name: 'Groq personal', provider: 'groq', secret: 'x'.repeat(40) }), null);

  const rd = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const app = rd('../src/renderer/app.js'), main = rd('../src/main/main.js');
  // main: the form's check uses the stored-key rules; keys:add routes a token to Tokens unless the user says it is a key
  assert.match(main, /handle\('keys:normalize', input =>[\s\S]{0,1200}classifyKey\(/);
  assert.match(main, /handle\('keys:add', async \(\{ addToChain, model, asKey = false[\s\S]{0,1200}addOAuthToken\([\s\S]{0,400}savedAsToken: true/);
  // renderer: re-checks on key, name and provider; the override; save button and chain follow the verdict
  assert.match(app, /call\('keys:normalize', \{ secret: secretEl\.value, name: \$\('#fName'\)\.value, provider: \$\('#fProvider'\)\.value \}\)/);
  assert.match(app, /id="fAsKey"/); assert.match(app, /'Add to Tokens'/); assert.match(app, /savedAsToken/);
});

test('provider dropdowns are A to Z by name, with Custom API key last', () => {
  const app = fs.readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
  assert.match(app, /const providersAZ = \(\) => \[\.\.\.providers\.providers\]\.sort\(/);
  assert.ok(!/providers\.providers\.map\(p => `<option/.test(app), 'every provider <select> uses providersAZ()');
  const body = app.match(/const providersAZ = \(\) => ([\s\S]*?\}\)\);)/)[1];
  const providers = { providers: JSON.parse(fs.readFileSync(new URL('../data/providers.json', import.meta.url), 'utf8')).providers };
  const sorted = new Function('providers', `return (${body.replace(/;$/, '')})`)(providers);
  assert.equal(sorted.at(-1).id, 'custom');
  const names = sorted.slice(0, -1).map(p => p.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })));
});

test('"It is an API key" sticks: the key is never treated as a token afterwards', () => {
  const v = new Vault();
  const k = v.addKey({ name: 'Test override', provider: 'custom', secret: FAKE_DISCORD_BOT, isApiKey: true });
  assert.equal(classifyKey(v.getKey(k.id)), null);
  assert.ok(!v.listKeys().find(x => x.id === k.id).token, 'not flagged for the stray-tokens panel');
  assert.deepEqual(v.moveKeysToTokens([k.id]).skipped.map(s => s.why), ['is an API key']);
  const plain = v.addKey({ name: 'No override', provider: 'custom', secret: FAKE_DISCORD_BOT + 'x' });
  assert.ok(v.listKeys().find(x => x.id === plain.id).token, 'without the override it is still flagged');
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.match(main, /if \(asKey\) input\.isApiKey = true;/);
});
