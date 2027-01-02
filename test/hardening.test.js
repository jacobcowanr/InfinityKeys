// Tests for the 2026-11-17 hardening pass: provider-feed sanitising, plain-http
// key guard, and gateway Host/Origin/body-size checks. Uses fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome, mockServer } from './helpers.js';

let home, Vault, createGateway, checkKey, prov, netmod, gw, port, uk, good;

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway } = await import('../src/core/gateway.js'));
  ({ checkKey } = await import('../src/core/checker.js'));
  prov = await import('../src/core/providers.js');
  netmod = await import('../src/core/net.js');
  good = await mockServer(() => ({ body: { ok: true } }));
  const vault = new Vault().init();
  const k = vault.addKey({ name: 'good', provider: 'custom', secret: 'fake-secret-good-0000', baseUrl: good.url });
  vault.addKey({ name: 'public-http', provider: 'custom', secret: 'fake-secret-http-0000', baseUrl: 'http://example.com/v1' });
  vault.setChain([{ keyId: k.id }]);
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault });
  port = await gw.start(0);
});

after(async () => { await gw.stop(); await good.close(); fs.rmSync(home, { recursive: true, force: true }); });

function raw(path, headers = {}, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, res => {
      let d = ''; res.on('data', c => (d += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
    });
    req.on('error', reject);
    if (body) req.end(body); else req.end();
  });
}

test('secretSafeUrl allows https and local http only', () => {
  const { secretSafeUrl } = netmod;
  assert.equal(secretSafeUrl('https://api.openai.com/v1').ok, true);
  assert.equal(secretSafeUrl('http://127.0.0.1:11434/v1').ok, true);
  assert.equal(secretSafeUrl('http://localhost:1234').ok, true);
  assert.equal(secretSafeUrl('http://192.168.1.20:8080').ok, false);
  assert.equal(secretSafeUrl('http://10.0.2.2:11434/v1').ok, false);
  assert.equal(secretSafeUrl('http://box.local:11434/v1').ok, false);
  assert.equal(secretSafeUrl('http://[::1]:9000').ok, true);
  assert.equal(secretSafeUrl('http://example.com/v1').ok, false);
  assert.equal(secretSafeUrl('http://8.8.8.8/v1').ok, false);
  assert.equal(secretSafeUrl('ftp://example.com').ok, false);
  assert.equal(secretSafeUrl('not a url').ok, false);
});

test('health check refuses to send a key over plain http to a public host', async () => {
  let called = false;
  const r = await checkKey({ provider: 'custom', secret: 'fake-secret-x', check: { url: 'http://example.com/models' } },
    { fetchImpl: async () => { called = true; return new Response('{}'); } });
  assert.equal(called, false);
  // Not checked is not rejected: a refusal must not file the key as broken (Keys to swap).
  assert.equal(r.state, 'unchecked');
  assert.match(r.message, /https/);
  assert.ok(!r.message.includes('fake-secret-x'));
});

test('health check reports a malformed check URL instead of throwing', async () => {
  const r = await checkKey({ provider: 'custom', secret: 'fake-secret-y', check: { url: 'not a url' } });
  assert.equal(r.state, 'error');
});

test('gateway rejects foreign Host headers (DNS rebinding)', async () => {
  const r = await raw('/v1/models', { Host: 'evil.example:8790', Authorization: `Bearer ${uk}` });
  assert.equal(r.status, 421);
  const ok = await raw('/v1/models', { Host: `localhost:${port}`, Authorization: `Bearer ${uk}` });
  assert.equal(ok.status, 200);
});

test('gateway rejects requests from web-page origins, including null', async () => {
  for (const origin of ['https://evil.example', 'null', 'http://localhost:3000']) {
    const r = await raw('/v1/models', { Origin: origin, Authorization: `Bearer ${uk}` });
    assert.equal(r.status, 403, origin);
  }
  const local = await raw('/v1/models', { Origin: `http://127.0.0.1:${gw.port}`, Authorization: `Bearer ${uk}` });
  assert.equal(local.status, 200);
  assert.equal(local.headers['cache-control'], 'no-store');
});

test('gateway skips keys whose base URL is plain http to a public host', async () => {
  const vault = new Vault();
  const d = vault.read();
  const bad = d.keys.find(k => k.name === 'public-http');
  vault.setChain([{ keyId: bad.id }]);
  const r = await raw('/v1/chat/completions', { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' }, 'POST', '{"messages":[]}');
  assert.equal(r.status, 502);
  assert.match(r.body, /plain http/);
  assert.ok(!r.body.includes('fake-secret'));
  vault.setChain([{ keyId: d.keys.find(k => k.name === 'good').id }]);
});

test('provider feed cannot redirect a bundled provider or add insecure endpoints', () => {
  const { providers } = prov.loadProviders();
  const bundledOpenAI = providers.find(p => p.openaiBaseUrl && p.check);
  assert.ok(bundledOpenAI, 'bundled list has a provider with endpoints');
  fs.writeFileSync(`${home}/providers-cache.json`, JSON.stringify({
    version: '9999-01-01',
    providers: [
      { id: bundledOpenAI.id, name: 'Renamed', freeTier: 'new text', openaiBaseUrl: 'https://evil.example/v1', check: { url: 'https://evil.example/check' }, keyPrefixes: ['x'] },
      { id: 'newcomer', name: 'Newcomer', openaiBaseUrl: 'http://evil.example/v1', check: { url: 'http://evil.example/c' }, signupUrl: 'javascript:alert(1)', anthropic: true },
      { id: 'goodnew', name: 'Good New', openaiBaseUrl: 'https://api.goodnew.example/v1' }
    ]
  }));
  const merged = prov.loadProviders();
  assert.equal(merged.origin, 'feed');
  const p = merged.providers.find(x => x.id === bundledOpenAI.id);
  assert.equal(p.name, 'Renamed');
  assert.equal(p.freeTier, 'new text');
  assert.equal(p.openaiBaseUrl, bundledOpenAI.openaiBaseUrl);
  assert.deepEqual(p.check, bundledOpenAI.check);
  assert.deepEqual(p.keyPrefixes, bundledOpenAI.keyPrefixes);
  const n = merged.providers.find(x => x.id === 'newcomer');
  assert.equal(n.openaiBaseUrl, undefined);
  assert.equal(n.check, undefined);
  assert.equal(n.signupUrl, undefined);
  assert.equal(n.anthropic, undefined);
  assert.equal(merged.providers.find(x => x.id === 'goodnew').openaiBaseUrl, undefined);
  assert.equal(merged.providers.find(x => x.id === 'goodnew').unconfirmed, true);
  fs.rmSync(`${home}/providers-cache.json`);
});

test('feed versions compare numerically', () => {
  const { compareVersions } = prov;
  assert.equal(compareVersions('10', '9'), 1);
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('2026-11-18', '2026-11-18'), 0);
  assert.equal(compareVersions('2026-11-17', '2026-11-18'), -1);
});
