// Three protections that could be removed without any test noticing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempHome, mockServer } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway, routeOnly } = await import('../src/core/gateway.js');
const { createRemoteUI, hashPasscode } = await import('../src/core/remoteui.js');
const { setTailscaleStatusReader } = await import('../src/core/net.js');
const PASS = 'right-pass-9'; const TAIL = '100.101.102.103';
let vault, ui, server, port;
const set = (network) => vault.updateSettings({ network: { enabled: true, remoteUi: true, accessKey: 'ik-FAKEnetworkKEY00000000000000000000009', uiPass: hashPasscode(PASS), ...network } });
before(async () => {
  setTailscaleStatusReader(() => ({ ips: [TAIL], names: [] }));
  vault = new Vault().init(); set({}); ui = createRemoteUI({ vault, isLocked: () => false });
  // What the gateway does for a request that arrives at the Tailscale address.
  server = http.createServer(async (req, res) => { if (!await ui.handle(req, res, { remote: true, hosts: [TAIL] })) { res.statusCode = 418; res.end(); } });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
});
after(() => { setTailscaleStatusReader(null); server.closeAllConnections(); server.close(); });
const ask = (method, path, body, headers = {}) => new Promise((done, fail) => {
  const r = http.request({ host: '127.0.0.1', port, method, path, headers: { Host: `${TAIL}:${port}`, 'X-IK-UI': '1', 'Content-Type': 'application/json', ...headers } }, res => { let t = ''; res.on('data', d => { t += d; }); res.on('end', () => done({ status: res.statusCode, text: t, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] })); });
  r.on('error', fail); r.end(body ? JSON.stringify(body) : undefined);
});

test('a dashboard that is switched off is not served on the network: no page, no login, no session', async () => {
  assert.equal((await ask('GET', '/ui')).status, 200, 'switched on, it is served');
  const { cookie } = await ask('POST', '/ui/api/login', { passcode: PASS }); assert.ok(cookie);
  for (const off of [{ remoteUi: false }, { enabled: false }]) {
    set(off);
    for (const [m, p, b] of [['GET', '/ui'], ['GET', '/ui/app.js'], ['POST', '/ui/api/login', { passcode: PASS }], ['POST', '/ui/api/reveal-access-key', { passcode: PASS }], ['GET', '/ui/api/state']]) {
      const r = await ask(m, p, b, { Cookie: cookie }); assert.equal(r.status, 404, `${JSON.stringify(off)} ${m} ${p}`); assert.ok(!r.cookie && !r.text.includes('ik-FAKE'));
    }
  }
  set({});
});

test('copying the access key allows five wrong passcodes, one after another, then none', async () => {
  const { cookie } = await ask('POST', '/ui/api/login', { passcode: PASS }); const got = [];
  for (let i = 0; i < 8; i++) got.push((await ask('POST', '/ui/api/reveal-access-key', { passcode: `wrong-${i}` }, { Cookie: cookie })).status);
  assert.deepEqual(got, [401, 401, 401, 401, 401, 429, 429, 429]);
  assert.equal((await ask('POST', '/ui/api/reveal-access-key', { passcode: PASS }, { Cookie: cookie })).status, 429, 'the right one has to wait as well');
});

test('long IDs are not written to the activity log', async t => {
  const ids = ['file-abcdefghijklmnopqrstuvwx', 'a'.repeat(24), 'AbC_-'.repeat(6), 'x.y~'.repeat(11), '1234567'];
  for (const id of ids) assert.equal(routeOnly(`/v1/files/${id}/content`), '/v1/files/:id/content', id);
  assert.equal(routeOnly('/v1/chat/completions'), '/v1/chat/completions');
  const up = await mockServer(() => ({ body: { ok: true } })); const events = [];
  vault.setChain([{ keyId: vault.addKey({ name: 'A', provider: 'custom', secret: 'fake-a-000000000000', baseUrl: up.url }).id, model: 'm' }]);
  const gw = createGateway({ vault }); gw.onEvent(e => events.push(e)); const p = await gw.start(0); t.after(async () => { await gw.stop(); await up.close(); });
  await (await fetch(`http://127.0.0.1:${p}/v1/files/${ids[0]}`, { headers: { Authorization: `Bearer ${vault.getSettings().universalKey}` } })).text();
  const fs = await import('node:fs'); const { gatewayLogFile } = await import('../src/core/paths.js');
  const log = fs.existsSync(gatewayLogFile()) ? fs.readFileSync(gatewayLogFile(), 'utf8') : '';
  assert.ok(events.length && log, 'it was logged'); assert.ok(!log.includes(ids[0]), log);
});
