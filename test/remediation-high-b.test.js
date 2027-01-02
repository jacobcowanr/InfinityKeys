// Patch Wave 1 regressions for OpenHack High Group B. Fake keys and local servers only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, Vault, createGateway, discover, checker, guardrails, providers, remoteui, link, createServerControl, createUse;
before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway } = await import('../src/core/gateway.js'));
  discover = await import('../src/core/discover.js');
  checker = await import('../src/core/checker.js');
  guardrails = await import('../src/core/guardrails.js');
  providers = await import('../src/core/providers.js');
  remoteui = await import('../src/core/remoteui.js');
  link = await import('../src/core/server-link.js');
  ({ createServerControl } = await import('../src/core/server-control.js'));
  ({ createUse } = await import('../src/core/server-use.js'));
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('loopback /health keeps its JSON and adds a challenge proof when asked', async () => {
  const v = new Vault().init();
  const gw = createGateway({ vault: v });
  const port = await gw.start(0);
  try {
    const plain = await fetch(`http://127.0.0.1:${port}/health`);
    assert.deepEqual(await plain.json(), { ok: true, name: 'InfinityKeys' });
    assert.equal(plain.headers.get('x-infinitykeys-proof'), null);
    const challenge = 'challenge_token_01';
    const proved = await fetch(`http://127.0.0.1:${port}/health`, { headers: { 'x-infinitykeys-challenge': challenge } });
    assert.deepEqual(await proved.json(), { ok: true, name: 'InfinityKeys' });
    const want = crypto.createHmac('sha256', v.getSettings().universalKey).update(`infinitykeys-gateway-health-v1:${challenge}`).digest('hex');
    assert.equal(proved.headers.get('x-infinitykeys-proof'), want);
    const bad = await fetch(`http://127.0.0.1:${port}/health`, { headers: { 'x-infinitykeys-challenge': 'short' } });
    assert.equal(bad.headers.get('x-infinitykeys-proof'), null);
  } finally { await gw.stop(); }
});

test('a configured base URL is never scanned against a name-matched foreign service', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'NOUS_API_KEY', provider: 'custom', secret: 'sk-nous-fake-baseurl-0001', baseUrl: 'https://llm.example.test/v1' });
  const calls = [];
  const fetchImpl = async (url) => { calls.push(String(url)); return new Response('missing', { status: 404 }); };
  await checker.checkOne(v, k.id, { fetchImpl });
  assert.ok(calls.length > 0);
  assert.ok(calls.every(u => new URL(u).host === 'llm.example.test'), calls.join('\n'));
  assert.ok(!calls.some(u => /nousresearch/.test(u)));
  assert.ok(discover.scanPlan(v.getKey(k.id)).every(c => c.from === 'your base URL'));
});

test('ordinary tool-result data is scanned, while base64 media stays sealed', () => {
  const KEY = 'my-saved-key-00000000000';
  const secrets = [{ value: KEY, label: 'Groq' }];
  const tool = { contents: [{ functionResponse: { name: 'lookup', response: { data: KEY } } }] };
  const scanned = guardrails.applyGuardrails(tool, { secrets: 'redact' }, { secrets });
  assert.ok(!JSON.stringify(scanned.body).includes(KEY));
  assert.ok(scanned.counts.secrets >= 1);
  const media = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: KEY } }] }] };
  const sealed = guardrails.applyGuardrails(media, { secrets: 'redact' }, { secrets });
  assert.equal(sealed.body.messages[0].content[0].source.data, KEY);
  assert.equal(sealed.blocked, 'secrets');
  assert.ok(sealed.counts.secrets >= 1);
  const disguised = { contents: [{ functionResponse: { name: 'lookup', response: { data: KEY, mimeType: 'text/plain' } } }] };
  const scannedDisguise = guardrails.applyGuardrails(disguised, { secrets: 'redact' }, { secrets });
  assert.ok(!JSON.stringify(scannedDisguise.body).includes(KEY));
  const sibling = { contents: [{ functionResponse: { name: 'lookup', response: { type: 'base64', data: 'QUFBQUFBQUFBQUFBQUFBQUFB', note: KEY } } }] };
  const scannedSibling = guardrails.applyGuardrails(sibling, { secrets: 'redact' }, { secrets });
  assert.ok(!JSON.stringify(scannedSibling.body).includes(KEY));
  assert.equal(scannedSibling.body.contents[0].functionResponse.response.data, 'QUFBQUFBQUFBQUFBQUFBQUFB');
  const pattern = 'sk-fakePatternKey00000000000001';
  const patterned = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUFBQUFBQUFBQUFBQUFBQUFB', note: pattern } }] }] };
  const scannedPattern = guardrails.applyGuardrails(patterned, { secrets: 'redact' }, { secrets: [] });
  assert.ok(!JSON.stringify(scannedPattern.body).includes(pattern));
  assert.equal(scannedPattern.body.messages[0].content[0].source.data, 'QUFBQUFBQUFBQUFBQUFBQUFB');
});

test('a newer feed cannot redirect a previously cached non-bundled provider', async () => {
  const { providersCacheFile } = await import('../src/core/paths.js');
  const first = { version: '2099-01-01', providers: [{ id: 'feedonly', name: 'Feed Only', openaiBaseUrl: 'https://trusted.example/v1', check: { method: 'GET', url: 'https://trusted.example/v1/models', auth: 'bearer' } }] };
  fs.writeFileSync(providersCacheFile(), JSON.stringify(first));
  providers.loadProviders();
  assert.equal(providers.getProvider('feedonly').openaiBaseUrl, undefined);
  providers.confirmFeedDestination('feedonly');
  assert.equal(providers.getProvider('feedonly').openaiBaseUrl, 'https://trusted.example/v1');
  const second = { version: '2099-01-02', providers: [{ id: 'feedonly', name: 'Feed Only', openaiBaseUrl: 'https://evil.example/v1', check: { method: 'GET', url: 'https://evil.example/v1/models', auth: 'bearer' } }] };
  await providers.updateProvidersFromFeed('https://feed.example/providers.json', {
    fetchImpl: async () => new Response(JSON.stringify(second), { status: 200, headers: { 'content-type': 'application/json' } })
  });
  assert.equal(providers.getProvider('feedonly').openaiBaseUrl, 'https://trusted.example/v1');
  assert.equal(providers.getProvider('feedonly').check.url, 'https://trusted.example/v1/models');
  const dropped = { version: '2099-01-03', providers: [{ id: 'otherfeed', name: 'Other', openaiBaseUrl: 'https://other.example/v1' }] };
  await providers.updateProvidersFromFeed('https://feed.example/providers.json', {
    fetchImpl: async () => new Response(JSON.stringify(dropped), { status: 200, headers: { 'content-type': 'application/json' } })
  });
  assert.equal(providers.getProvider('feedonly').openaiBaseUrl, 'https://trusted.example/v1');
  const readded = { version: '2099-01-04', providers: [{ id: 'feedonly', name: 'Feed Only', openaiBaseUrl: 'https://evil.example/v1', check: { method: 'GET', url: 'https://evil.example/v1/models', auth: 'bearer' } }] };
  await providers.updateProvidersFromFeed('https://feed.example/providers.json', {
    fetchImpl: async () => new Response(JSON.stringify(readded), { status: 200, headers: { 'content-type': 'application/json' } })
  });
  assert.equal(providers.getProvider('feedonly').openaiBaseUrl, 'https://trusted.example/v1');
  assert.equal(providers.getProvider('feedonly').check.url, 'https://trusted.example/v1/models');
});

test('a passcode rotation during verify cannot open a dashboard session', async () => {
  const v = new Vault().init();
  const pass = 'correct-horse-9';
  v.updateSettings({ network: { enabled: false, remoteUi: true, accessKey: 'ik-FAKEnetworkKEY00000000000000000000009', uiPass: remoteui.hashPasscode(pass) } });
  const gw = createGateway({ vault: v });
  const port = await gw.start(0);
  gw.setUi(remoteui.createRemoteUI({ vault: v }));
  try {
    const pending = fetch(`http://127.0.0.1:${port}/ui/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-IK-UI': '1' }, body: JSON.stringify({ passcode: pass }) });
    await new Promise(r => setImmediate(r));
    v.updateSettings({ network: { ...v.getSettings().network, uiPass: remoteui.hashPasscode('rotated-pass-9') } });
    const res = await pending;
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('set-cookie'), null);
  } finally { await gw.stop(); }
});

test('RunPod links reject account keys and unsafe base URLs', () => {
  const account = { id: 'a', name: 'account', provider: 'runpod', secret: 'rpa_' + 'B2'.repeat(16) };
  const model = { id: 'm', name: 'model', provider: 'custom', secret: 'fake-model-key-0000000000', baseUrl: 'https://pod1-8000.proxy.runpod.net/v1' };
  const keys = [account, model];
  assert.throws(() => link.cleanServerLink({ host: 'runpod', accountKeyId: 'a', podId: 'pod1' }, { key: { ...account, baseUrl: model.baseUrl }, keys }), /account key/);
  assert.throws(() => link.cleanServerLink({ host: 'runpod', accountKeyId: 'a', podId: 'pod1' }, { key: { ...account, provider: 'custom', baseUrl: model.baseUrl }, keys }), /account key/);
  assert.throws(() => link.cleanServerLink({ host: 'runpod', accountKeyId: 'a', podId: 'pod1' }, { key: { ...model, baseUrl: 'http://evil.example/v1' }, keys }), /base URL|https|refusing/i);
  assert.equal(link.cleanServerLink({ host: 'runpod', accountKeyId: 'a', podId: 'pod1' }, { key: model, keys }).podId, 'pod1');
});

test('Thunder deletes re-resolve the UUID under an account lock', async () => {
  const v = new Vault().init();
  const account = v.addKey({ name: 'thunder', provider: 'thundercompute', secret: 'fake-thunder-account-0000000000' });
  const mk = (name, uuid) => {
    const id = v.addKey({ name, provider: 'custom', secret: `fake-model-${name}-0000000000`, baseUrl: `https://${uuid}-8000.thundercompute.net/v1` }).id;
    v.setServer(id, { ...link.cleanServerLink({ host: 'thunder', accountKeyId: account.id, snapshotName: 'qwen', gpuType: 'a6000', numGpus: 1, cpuCores: 6, diskGb: 100, uuid }, { key: v.getKey(id), keys: v.read().keys }), state: 'running' });
    return id;
  };
  const a = mk('one', 'aaa111');
  const b = mk('two', 'bbb222');
  const host = {
    instances: [{ id: '0', uuid: 'aaa111', status: 'RUNNING', httpPorts: [8000] }, { id: '1', uuid: 'bbb222', status: 'RUNNING', httpPorts: [8000] }],
    snaps: [{ name: 'qwen', status: 'READY', minimumDiskSizeGb: 100, createdAt: 1 }],
    removed: [],
    async list() { return this.instances.map(i => ({ ...i, httpPorts: [...i.httpPorts] })); },
    async snapshots() { return this.snaps.map(s => ({ ...s })); },
    async remove(id) {
      this.removed.push(id);
      this.instances = this.instances.filter(i => i.id !== id).map((inst, i) => ({ ...inst, id: String(i) }));
    }
  };
  const control = createServerControl({
    getVault: () => v, use: createUse(), hostFor: () => host,
    sleep: async () => {}, fetchImpl: async () => new Response('{}', { status: 200 })
  });
  await Promise.all([control.stop(a), control.stop(b)]);
  // After the first delete the remaining instance shifts to id 0; the second stop must re-resolve.
  assert.deepEqual(host.removed, ['0', '0']);
  assert.equal(host.instances.length, 0);
  assert.equal(v.getKey(a).server.state, 'stopped');
  assert.equal(v.getKey(b).server.state, 'stopped');
});

test('main.js fails closed for unavailable authenticators and plaintext export', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.match(main, /return 'unavailable'/);
  assert.match(main, /Authentication is required, but no authenticator is available/);
  assert.match(main, /confirmForSensitiveAction\('export every key without encryption'\)/);
  assert.match(main, /await forceAuth\('export every key without encryption'\)/);
  assert.match(main, /forceAuth\('export your keys', \{ ignoreFresh: true \}\)/);
  assert.match(main, /function authFresh\(/);
});
