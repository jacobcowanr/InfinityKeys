// Regression tests for reopened High findings ac7470f5a44f and 756c0e88a8b9. Synthetic credentials only.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';
import fs from 'node:fs';
import { secretSafeUrl, fetchSameOrigin, setTailscaleStatusReader, canBindRemoteHost, isLoopbackHost } from '../src/core/net.js';
import { createGateway } from '../src/core/gateway.js';
import { Vault } from '../src/core/vault.js';
import { checkKey } from '../src/core/checker.js';
import { localContext } from '../src/core/local-chat.js';

afterEach(() => setTailscaleStatusReader(null));

test('loopback HTTP is allowed; private LAN HTTP is not treated as encrypted', () => {
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(secretSafeUrl('http://127.0.0.1:11434/v1').ok, true);
  assert.equal(secretSafeUrl('http://localhost:1234').ok, true);
  assert.equal(secretSafeUrl('http://[::1]:9000').ok, true);
  for (const url of ['http://192.168.1.20:8080', 'http://10.0.0.8:11434', 'http://172.16.0.4:8000', 'http://box.local:11434', 'http://100.64.1.2:8790']) {
    assert.equal(secretSafeUrl(url).ok, false, url);
  }
  assert.equal(secretSafeUrl('https://192.168.1.20:8443/v1').ok, true);
  assert.equal(canBindRemoteHost('192.168.1.20'), false);
  assert.equal(canBindRemoteHost('100.64.1.2'), false);
});

test('verified Tailscale HTTP is allowed; unverified CGNAT is not', () => {
  setTailscaleStatusReader(() => ({ ips: ['100.101.102.103', 'fd7a:115c:a1e0::aa'], names: ['mac.tailnet.ts.net'] }));
  assert.equal(secretSafeUrl('http://100.101.102.103:8790/v1').ok, true);
  assert.equal(secretSafeUrl('http://mac.tailnet.ts.net:8790/v1').ok, true);
  assert.equal(secretSafeUrl('http://[fd7a:115c:a1e0::aa]:8790/v1').ok, true);
  assert.equal(secretSafeUrl('http://100.64.9.9:8790/v1').ok, false);
  assert.equal(secretSafeUrl('http://[fd7a:115c:a1e0::bb]:8790/v1').ok, false);
  assert.equal(canBindRemoteHost('100.101.102.103'), true);
  assert.equal(canBindRemoteHost('fd7a:115c:a1e0::aa'), true);
  assert.equal(canBindRemoteHost('100.64.9.9'), false);
  assert.equal(canBindRemoteHost('fd7a:115c:a1e0::bb'), false);
});

test('dashboard Host checks re-verify a bound Tailscale IP with the local daemon', async () => {
  const { uiHostAllowed } = await import('../src/core/remoteui.js');
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  assert.equal(uiHostAllowed('100.101.102.103:8790', { remote: true, hosts: ['100.101.102.103'] }), false);
  setTailscaleStatusReader(() => ({ ips: ['100.101.102.103'], names: [] }));
  assert.equal(uiHostAllowed('100.101.102.103:8790', { remote: true, hosts: ['100.101.102.103'] }), true);
});

test('health checks refuse to send a synthetic LAN key over plain HTTP', async () => {
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  let sent = 0;
  const status = await checkKey(
    { name: 'lan', provider: 'custom', secret: 'sk-fake-lan-secret-00000000000001', baseUrl: 'http://192.168.9.9:8080/v1', check: { url: 'http://192.168.9.9:8080/v1/models', auth: 'bearer' } },
    { fetchImpl: async () => { sent++; return new Response('{}', { status: 200 }); } }
  );
  assert.equal(sent, 0);
  assert.equal(status.state, 'unchecked');
  assert.match(status.message, /plain|http|https|refusing/i);
});

test('HTTPS to HTTP redirects are refused before a credentialed follow-up', async () => {
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  const hops = [];
  await assert.rejects(() => fetchSameOrigin(async (url) => {
    hops.push(url);
    return { status: 302, headers: { get: () => 'http://api.example/v1' } };
  }, 'https://api.example/v1', { headers: { Authorization: 'Bearer sk-fake-redirect-0000000001' } }), /redirected/);
  assert.deepEqual(hops, ['https://api.example/v1']);
});

test('gateway start refuses a plain LAN extra host and still serves loopback HTTP', async t => {
  const home = tempHome();
  t.after(() => { import('node:fs').then(fs => fs.rmSync(home, { recursive: true, force: true })); });
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  const vault = new Vault().init();
  const gw = createGateway({ vault });
  const port = await gw.start(0, { extraHosts: ['192.168.1.20', '100.64.1.2'] });
  t.after(() => gw.stop());
  assert.deepEqual(gw.hosts, ['127.0.0.1']);
  assert.ok(gw.listenErrors.every(e => e.error === 'unencrypted'));
  const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
  assert.equal(health.ok, true);
});

test('local model context probes never send a synthetic key to LAN HTTP', async () => {
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  let sent = 0;
  const n = await localContext(
    { key: { baseUrl: 'http://192.168.1.50:8000/v1', secret: 'sk-fake-local-lan-00000000000001' }, model: 'big-local' },
    async () => { sent++; return new Response('{"data":[{"id":"big-local","max_model_len":4096}]}', { status: 200 }); }
  );
  assert.equal(sent, 0);
  assert.equal(n, 0);
  const loopback = await localContext(
    { key: { baseUrl: 'http://127.0.0.1:11434/v1', secret: 'sk-fake-local-loop-0000000000001' }, model: 'big-local' },
    async () => new Response('{"data":[{"id":"big-local","max_model_len":4096}]}', { status: 200, headers: { 'content-type': 'application/json' } })
  );
  assert.equal(loopback, 4096);
});

test('MagicDNS lookup delegates to verified Tailscale and absolute CLI paths', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const fn = main.slice(main.indexOf('function tailscaleMagicDns'), main.indexOf('function baseUrls'));
  assert.match(fn, /verifiedTailscale\(\{ maxAgeMs: 30_000 \}\)/);
  assert.match(fn, /selfNames/);
  assert.doesNotMatch(fn, /execFileSync|tailscale status --json|magicDnsCache/);
  assert.doesNotMatch(main, /let magicDnsCache/);

  const net = fs.readFileSync(new URL('../src/core/net.js', import.meta.url), 'utf8');
  const bins = net.slice(net.indexOf('function tailscaleBins'), net.indexOf('function trustedTailscalePath'));
  assert.match(bins, /C:\\\\Program Files\\\\Tailscale\\\\tailscale\.exe/);
  assert.doesNotMatch(bins, /'tailscale\.exe'|'tailscale'/);
  const read = net.slice(net.indexOf('function readTailscaleStatus'), net.indexOf('export function verifiedTailscale'));
  assert.match(read, /if \(!path\.isAbsolute\(bin\)\) continue;/);
  assert.match(read, /trustedTailscalePath\(bin\)/);
  assert.match(read, /execFileSync\(real, \['status', '--json'\]/);
  assert.doesNotMatch(read, /execFileSync\(bin\b/);
});

test('gateway follows a same-origin HTTPS hop and refuses cross-origin or HTTPS-to-HTTP hops', async t => {
  const home = tempHome();
  t.after(() => { import('node:fs').then(fs => fs.rmSync(home, { recursive: true, force: true })); });
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  const vault = new Vault().init();
  const key = vault.addKey({ name: 'hop', provider: 'custom', secret: 'sk-fake-gateway-hop-0000000001', baseUrl: 'https://api.example/v1' });
  vault.setChain([{ keyId: key.id, model: 'm' }]);
  const seen = [];
  const gw = createGateway({
    vault,
    fetchImpl: async (url, init) => {
      seen.push(String(url));
      if (String(url) === 'https://api.example/v1/chat/completions') {
        return new Response(null, { status: 302, headers: { location: 'https://api.example/v1/chat/completions/next' } });
      }
      if (String(url) === 'https://api.example/v1/chat/completions/next') {
        return new Response('{"choices":[{"message":{"content":"OK"}}]}', { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('nope', { status: 404 });
    }
  });
  const port = await gw.start(0);
  t.after(() => gw.stop());
  const ok = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' },
    body: '{"messages":[]}'
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(seen, ['https://api.example/v1/chat/completions', 'https://api.example/v1/chat/completions/next']);

  seen.length = 0;
  const refuse = createGateway({
    vault,
    fetchImpl: async (url) => {
      seen.push(String(url));
      return new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } });
    }
  });
  const port2 = await refuse.start(0);
  t.after(() => refuse.stop());
  const bad = await fetch(`http://127.0.0.1:${port2}/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' },
    body: '{"messages":[]}'
  });
  assert.equal(bad.status, 502);
  assert.deepEqual(seen, ['https://api.example/v1/chat/completions']);

  seen.length = 0;
  const down = createGateway({
    vault,
    fetchImpl: async (url) => {
      seen.push(String(url));
      return new Response(null, { status: 302, headers: { location: 'http://api.example/v1/chat/completions' } });
    }
  });
  const port3 = await down.start(0);
  t.after(() => down.stop());
  const httpHop = await fetch(`http://127.0.0.1:${port3}/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' },
    body: '{"messages":[]}'
  });
  assert.equal(httpHop.status, 502);
  assert.deepEqual(seen, ['https://api.example/v1/chat/completions']);
});
