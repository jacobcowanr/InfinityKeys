// Remote (Tailscale) dashboard: passcode login, rate limiting, cookie flags, Host checks, masking. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempHome } from './helpers.js';
import { setTailscaleStatusReader } from '../src/core/net.js';

let Vault, createGateway, remoteui, vault, gw, port;
const SECRET = 'gsk_fakeRemoteSecret00000000000000000000001';
const PASS = 'correct-horse-9';

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway } = await import('../src/core/gateway.js'));
  remoteui = await import('../src/core/remoteui.js');
  vault = new Vault().init();
  vault.addKey({ name: 'groq', provider: 'groq', secret: SECRET });
  vault.updateSettings({ network: { enabled: true, remoteUi: true, hosts: [], accessKey: 'ik-FAKEnetworkKEY00000000000000000000009', uiPass: remoteui.hashPasscode(PASS), magicDns: 'mac.tail1234.ts.net' } });
  const ui = remoteui.createRemoteUI({ vault, gatewayInfo: () => ({ port, hosts: ['127.0.0.1'] }), checkFetch: async () => new Response('{}', { status: 200 }) });
  gw = createGateway({ vault, ui });
  port = await gw.start(0);
});
after(() => gw.stop());

function req(path, { method = 'GET', body, headers = {}, host } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: host || `127.0.0.1:${port}`, ...(data ? { 'Content-Type': 'application/json', 'X-IK-UI': '1' } : {}), ...headers } }, res => {
      let t = ''; res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

test('passcode hashing and constant-time verify', () => {
  const h = remoteui.hashPasscode('abcdefgh1');
  assert.ok(remoteui.verifyPasscode('abcdefgh1', h));
  assert.ok(!remoteui.verifyPasscode('abcdefgh2', h));
  assert.ok(!remoteui.verifyPasscode('x', null));
  assert.throws(() => remoteui.hashPasscode('short'), /at least 8/);
});

test('dashboard page is served with a strict CSP; API needs a session', async () => {
  const page = await req('/ui');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /script-src 'self'/);
  assert.match(page.text, /manifest\.webmanifest/);
  assert.equal((await req('/ui/api/state')).status, 401);
});

test('login sets an HttpOnly SameSite=Strict cookie; state is masked', async () => {
  assert.equal((await req('/ui/api/login', { method: 'POST', body: { passcode: 'nope-nope-nope' } })).status, 401);
  const ok = await req('/ui/api/login', { method: 'POST', body: { passcode: PASS } });
  assert.equal(ok.status, 200);
  const cookie = ok.headers['set-cookie'][0];
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/); assert.match(cookie, /Path=\/ui/);
  const c = cookie.split(';')[0];
  const st = await req('/ui/api/state', { headers: { Cookie: c } });
  assert.equal(st.status, 200);
  assert.ok(!st.text.includes(SECRET), 'provider secret never sent');
  assert.ok(!st.text.includes(vault.getSettings().universalKey), 'universal key never sent in state');
  const j = st.json();
  assert.equal(j.keys[0].masked, 'gsk_…0001');
  assert.ok(j.agents.find(a => a.id === 'hermes').text.includes(`127.0.0.1:${port}/v1`));
  // copying the access key needs the passcode again
  assert.equal((await req('/ui/api/reveal-access-key', { method: 'POST', body: { passcode: 'bad-bad-bad' }, headers: { Cookie: c } })).status, 401);
  const rv = await req('/ui/api/reveal-access-key', { method: 'POST', body: { passcode: PASS, which: 'universal' }, headers: { Cookie: c } });
  assert.equal(rv.json().key, vault.getSettings().universalKey);
  // chain toggle
  const id = j.keys[0].id;
  assert.equal((await req('/ui/api/chain', { method: 'POST', body: { keyId: id, inChain: true }, headers: { Cookie: c } })).json().chainLength, 1);
  assert.equal(vault.read().chain[0].keyId, id);
  assert.ok(j.chainOptions.every(g => g.keys.every(k => !k.masked.includes(SECRET))), 'picker is masked');
  assert.equal((await req('/ui/api/chain', { method: 'POST', body: { keyIds: ['made-up'] }, headers: { Cookie: c } })).status, 404, 'only saved keys');
  assert.equal((await req('/ui/api/chain', { method: 'POST', body: { keyId: id, move: 'down' }, headers: { Cookie: c } })).status, 200);
  assert.equal((await req('/ui/api/chain', { method: 'POST', body: { keyId: id, inChain: false }, headers: { Cookie: c } })).json().chainLength, 0);
  assert.equal((await req('/ui/api/chain', { method: 'POST', body: { keyIds: [id] }, headers: { Cookie: c } })).json().chainLength, 1);
  // paste never echoes the pasted secret
  const sc = await req('/ui/api/paste/scan', { method: 'POST', body: { text: 'MISTRAL_API_KEY=fakeMistralKey000000000000000000001' }, headers: { Cookie: c } });
  assert.ok(!sc.text.includes('fakeMistralKey000000000000000000001'));
  const cm = await req('/ui/api/paste/commit', { method: 'POST', body: { scanId: sc.json().scanId, ids: [sc.json().candidates[0].id] }, headers: { Cookie: c } });
  assert.equal(cm.json().added, 1);
  // logout kills the session
  await req('/ui/api/logout', { method: 'POST', body: {}, headers: { Cookie: c } });
  assert.equal((await req('/ui/api/state', { headers: { Cookie: c } })).status, 401);
});

test('POSTs need the X-IK-UI header and same origin', async () => {
  const noHdr = await new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port, path: '/ui/api/login', method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => { res.resume(); resolve(res.statusCode); });
    r.end('{"passcode":"x"}');
  });
  assert.equal(noHdr, 403);
  assert.equal((await req('/ui/api/login', { method: 'POST', body: { passcode: PASS }, headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('foreign Host names are refused (DNS rebinding)', async () => {
  assert.equal((await req('/ui', { host: 'evil.example' })).status, 421);
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  assert.ok(!remoteui.uiHostAllowed('100.101.102.103:8790', { remote: true, hosts: ['100.101.102.103'] }), 'unverified Tailscale IP is refused');
  setTailscaleStatusReader(() => ({ ips: ['100.101.102.103'], names: [] }));
  assert.ok(remoteui.uiHostAllowed('100.101.102.103:8790', { remote: true, hosts: ['100.101.102.103'] }));
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  assert.ok(!remoteui.uiHostAllowed('mac.tail1234.ts.net:8790', { remote: true, magicDns: 'mac.tail1234.ts.net.', hosts: [] }), 'unverified MagicDNS is refused');
  setTailscaleStatusReader(() => ({ ips: [], names: ['mac.tail1234.ts.net'] }));
  assert.ok(remoteui.uiHostAllowed('mac.tail1234.ts.net:8790', { remote: true, magicDns: 'mac.tail1234.ts.net.', hosts: [] }));
  setTailscaleStatusReader(null);
  assert.ok(!remoteui.uiHostAllowed('192.168.1.5:8790', { remote: true, hosts: ['192.168.1.5'] }), 'LAN addresses do not get the dashboard');
  assert.ok(!remoteui.uiHostAllowed('100.101.102.103', { remote: true, hosts: [] }), 'must be a bound address');
  assert.ok(!remoteui.uiHostAllowed('evil.ts.net', { remote: true, magicDns: 'mac.tail1234.ts.net', hosts: [] }));
});

test('login is rate-limited after 5 wrong passcodes', async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await req('/ui/api/login', { method: 'POST', body: { passcode: `wrong-${i}-xxxx` } });
  assert.equal(last.status, 429);
  assert.equal((await req('/ui/api/login', { method: 'POST', body: { passcode: PASS } })).status, 429, 'even the right passcode waits');
});
