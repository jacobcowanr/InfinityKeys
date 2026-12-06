// A token stored as an API key is never chained and never sent upstream by any route (found by the 2026-11-27 token tests).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome, mockServer } from './helpers.js';
import { classifyToken } from '../src/renderer/token-kind.js';

let home, Vault, createGateway, importer;
before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway } = await import('../src/core/gateway.js'));
  importer = await import('../src/core/importer.js');
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

const OAT = 'sk-ant-oat01-FAKEOAUTH0000000000000000';

test('chain, picker, aliases, /v1 and the Anthropic route never use a token key, even one chained earlier', async () => {
  let hits = 0;
  const mock = await mockServer(() => { hits++; return { body: { ok: true } }; });
  const v = new Vault().init();
  const t = v.addKey({ name: 'CLAUDE_CODE_OAUTH_TOKEN', provider: 'anthropic', secret: OAT, baseUrl: mock.url });
  v.mutate(d => { d.chain = [{ keyId: t.id, model: '' }]; });   // chained before the app knew it was a token
  assert.deepEqual(v.read().chain, [], 'it is not seen in the chain');
  assert.equal(v.listKeys()[0].inChain, false);
  v.setChain([{ keyId: t.id }]); assert.deepEqual(v.read().chain, [], 'setChain leaves it out');
  assert.throws(() => v.addToChain([t.id]), /is a token/);
  assert.ok(!JSON.stringify(v.chainOptions()).includes('CLAUDE_CODE_OAUTH_TOKEN'), 'the picker does not offer it');
  assert.equal(Vault.chainable(v.read().keys[0]), false);

  const gw = createGateway({ vault: v }); const port = await gw.start(0); const uk = v.getSettings().universalKey;
  const post = (path, model, headers) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }) });
  for (const m of ['auto', 'ik:cheap', 'ik:fast', 'ik:best', 'ik:free']) assert.notEqual((await post('/v1/chat/completions', m, { authorization: `Bearer ${uk}` })).status, 200, m);
  assert.notEqual((await post('/anthropic/v1/messages', 'claude-sonnet-5-5', { 'x-api-key': uk, 'anthropic-version': '2023-06-01' })).status, 200);
  assert.equal(hits, 0, 'the token never left');
  await gw.stop(); await mock.close();
});

test('an ordinary key beside it still chains and routes', () => {
  const v = new Vault();
  const a = v.addKey({ name: 'OPENAI_API_KEY', provider: 'openai', secret: 'sk-proj-fake0000000000000000' });
  const t = v.addKey({ name: 'DISCORD_BOT_TOKEN', provider: 'custom', secret: 'MTfake.fake.fake0000000000', baseUrl: 'https://x.example.test' });
  v.setChain([{ keyId: t.id }, { keyId: a.id }]);
  assert.deepEqual(v.read().chain.map(c => c.keyId), [a.id]);
});

test('token names with a number or environment suffix, and camelCase, are tokens; look-alikes are not', () => {
  for (const n of ['DISCORD_BOT_TOKEN_2', 'DISCORD_BOT_TOKEN_PROD', 'SLACK_TOKEN_DEV_2', 'botToken', 'discord.bot_token', 'GITHUB_TOKEN_N8N', 'GITHUB_TOKEN_PROD', 'GH_TOKEN'])
    assert.ok(classifyToken(n, 'x'.repeat(30)), n);
  for (const n of ['HF_TOKEN', 'TOKEN_LIMIT', 'MAX_TOKENS', 'Tokenizer', 'OPENAI_API_KEY'])
    assert.equal(classifyToken(n, 'x'.repeat(30)), null, n);
  for (const text of ['DISCORD_BOT_TOKEN_2=MTfake.fake.fake0000000000', 'DISCORD_BOT_TOKEN_PROD=MTfake.fake.fake0000000000']) assert.ok(importer.extractFromText(text, 'a.env').every(x => x.oauth), text);
  assert.ok(importer.extractFromText(JSON.stringify({ botToken: 'MTfake.fake.fake0000000000' }), 'a.json').every(x => x.oauth), 'camelCase json');
});
