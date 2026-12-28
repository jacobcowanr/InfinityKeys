// Management keys (OpenAI and Anthropic admin keys, Cloudflare account tokens, or any key marked by hand) are stored,
// but never reach a provider as part of an AI request, on any route.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome, mockServer } from './helpers.js';

const ADMIN = 'sk-admin-FAKE' + 'x'.repeat(30), ANT = 'sk-ant-admin01-FAKE' + 'x'.repeat(30), PLAIN = 'xai-FAKEmanagement' + 'x'.repeat(20);
let vault, Vault, gw, base, upstream, ids, checker, providers, combos, prices;

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  checker = await import('../src/core/checker.js');
  providers = await import('../src/core/providers.js');
  combos = await import('../src/core/combos.js');
  const { createGateway } = await import('../src/core/gateway.js');
  upstream = await mockServer(() => ({ body: { id: 'x', object: 'chat.completion', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }] } }));
  vault = new Vault().init();
  const add = (name, provider, secret, extra = {}) => { const k = vault.addKey({ name, provider, secret, baseUrl: `${upstream.url}/v1`, ...extra }); vault.setStatus(k.id, { state: 'valid' }); return k.id; };
  ids = { admin: add('OpenAI admin', 'openai', ADMIN), ant: add('Anthropic admin', 'custom', ANT), marked: add('xAI management', 'custom', PLAIN, { management: true }) };
  gw = createGateway({ vault });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); await upstream.close(); });

const post = (path, body, key = vault.getSettings().universalKey) => fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'x-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const chat = { model: 'auto', messages: [{ role: 'user', content: 'hi' }] };

test('they are recognised by documented prefix or by hand, and normal keys are not', () => {
  for (const secret of [ADMIN, ANT, 'cfk_' + 'x'.repeat(40)]) assert.ok(providers.isDirectNonChatCredential({ provider: 'custom', secret }), secret.slice(0, 12));
  assert.ok(providers.isDirectNonChatCredential({ provider: 'xai', secret: PLAIN, management: true }));
  for (const secret of ['sk-proj-' + 'x'.repeat(40), 'sk-ant-api03-' + 'x'.repeat(40), PLAIN, 'sk-or-v1-' + 'x'.repeat(40)]) assert.equal(providers.isDirectNonChatCredential({ provider: 'custom', secret }), false, secret.slice(0, 12));
  const pub = Object.fromEntries(vault.listKeys().map(k => [k.name, k.managementKey]));
  assert.deepEqual(pub, { 'OpenAI admin': 'detected', 'Anthropic admin': 'detected', 'xAI management': 'marked' });
});

test('no picker, chain or combo accepts one', () => {
  for (const id of Object.values(ids)) {
    assert.throws(() => vault.addToChain([id]), /management key/);
    assert.equal(Vault.chainable(vault.getKey(id)), false);
  }
  vault.setChain(Object.values(ids).map(keyId => ({ keyId, model: 'm' })));
  assert.deepEqual(vault.read().chain, []);
  assert.deepEqual(vault.chainOptions(), []);
  assert.throws(() => combos.upsertCombo([], { name: 'c', strategy: 'priority', targets: [{ keyId: ids.admin, model: 'm' }] }, vault.read()));
});

test('a chain saved by an older version drops them, on every Universal Key', () => {
  vault.mutate(d => { d.chain = [{ keyId: ids.admin, model: 'm' }]; for (const u of d.universals || []) u.chain = [{ keyId: ids.marked, model: 'm' }]; });
  const d = vault.read();
  assert.deepEqual([d.chain, ...(d.universals || []).map(u => u.chain)].flat(), []);
});

test('no route sends one to a provider, for the Universal Key or a member key', async () => {
  const forced = { ...vault.read() };
  const realRead = vault.read.bind(vault);
  vault.read = () => ({ ...realRead(), chain: Object.values(ids).map(keyId => ({ keyId, model: 'm' })),
    settings: { ...realRead().settings, routes: { 'ik:fast': Object.values(ids).map(keyId => ({ keyId, model: 'm' })) } } });   // as if the saved data had been tampered with
  try {
    const member = vault.createScopedKey({ label: 'Agent', providers: ['openai', 'custom'] }).key;
    for (const key of [undefined, member]) {
      for (const [path, body] of [['/v1/chat/completions', chat], ['/v1/chat/completions', { ...chat, model: 'ik:fast' }], ['/v1/responses', { model: 'auto', input: 'hi' }],
        ['/anthropic/v1/messages', { ...chat, max_tokens: 5 }], ['/gemini/v1beta/models/auto:generateContent', { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }], ['/deepseek/v1/messages', { ...chat, max_tokens: 5 }]]) {
        const r = await post(path, body, key); assert.ok(r.status >= 400, `${path} answered ${r.status}`); await r.text();
      }
    }
    assert.throws(() => gw.prepareClient('opencode', ids.admin, 'm'), /validated key/);
  } finally { vault.read = realRead; }
  assert.equal(upstream.seen.length, 0, 'nothing reached a provider');
  assert.ok(forced);
});

test('checking one sends nothing and says why', async () => {
  const fetchImpl = () => assert.fail('a management key must not be sent anywhere');
  for (const id of Object.values(ids)) {
    const s = await checker.checkKey(vault.getKey(id), { fetchImpl });
    assert.equal(s.state, 'unchecked'); assert.match(s.message, /management key/);
  }
  const { listModels } = await import('../src/core/models.js');
  await assert.rejects(listModels(vault.getKey(ids.admin), { fetchImpl }), /not used for AI requests/);
});

test('marking a chained key takes it out of the chain, and unmarking makes it usable again', () => {
  const k = vault.addKey({ name: 'Later', provider: 'custom', secret: 'fixture-later-key-000', baseUrl: `${upstream.url}/v1` });
  vault.addToChain([k.id]);
  vault.updateKey(k.id, { management: true });
  assert.deepEqual(vault.read().chain, []);
  vault.updateKey(k.id, { management: false });
  assert.equal(Vault.chainable(vault.getKey(k.id)), true); assert.equal('management' in vault.getKey(k.id), false);
});
