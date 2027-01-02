// The phone dashboard's passcode: five wrong tries and then a wait, however the tries are sent, and checking one never stops the app.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway } = await import('../src/core/gateway.js');
const { createRemoteUI, hashPasscode, verifyPasscode } = await import('../src/core/remoteui.js');
const PASS = 'right-pass-9', wait = ms => new Promise(r => setTimeout(r, ms));
let vault, gw, port, locked = false;
before(async () => { vault = new Vault().init(); vault.updateSettings({ network: { enabled: false, remoteUi: true, accessKey: 'ik-FAKEnetworkKEY00000000000000000000009', uiPass: hashPasscode(PASS) } }); gw = createGateway({ vault }); port = await gw.start(0); });
beforeEach(() => { locked = false; gw.setUi(createRemoteUI({ vault, isLocked: () => locked })); });
after(() => gw.stop());

/** Every request is let in first; then all the bodies arrive together. */
async function together(path, bodies, headers = '') {
  let release; const go = new Promise(r => { release = r; });
  const all = bodies.map(b => new Promise(done => {
    const body = JSON.stringify(b); let got = '';
    const c = net.connect(port, '127.0.0.1', async () => { c.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-IK-UI: 1\r\n${headers}Connection: close\r\nContent-Length: ${body.length}\r\n\r\n`); await go; c.write(body); });
    c.on('data', d => { got += d; }); c.on('close', () => done(Number(got.split(' ')[1]))); c.on('error', () => done(0));
  }));
  await wait(200); release(); return Promise.all(all);
}
const post = (path, body, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-IK-UI': '1', ...headers }, body: JSON.stringify(body) });
const guesses = [...Array.from({ length: 11 }, (_, i) => ({ passcode: `wrong-pass-${i}` })), { passcode: PASS }];

test('twelve guesses at once: five are checked, and the right one that came too late has to wait', async () => {
  const got = await together('/ui/api/login', guesses);
  assert.equal(got.filter(s => s === 401).length, 5, got.join()); assert.equal(got.filter(s => s === 429).length, 7, got.join());
});
test('the same for the passcode that copies the access key', async () => {
  const cookie = (await post('/ui/api/login', { passcode: PASS })).headers.get('set-cookie').split(';')[0];
  const got = await together('/ui/api/reveal-access-key', guesses, `Cookie: ${cookie}\r\n`);
  assert.equal(got.filter(s => s === 401).length, 5, got.join()); assert.equal(got.filter(s => s === 200).length, 0, got.join());
});
test('the right passcode still works when several devices log in at the same moment', async () => {
  assert.deepEqual(await together('/ui/api/login', Array(3).fill({ passcode: PASS })), [200, 200, 200]);
});
test('the app goes on answering while passcodes are checked', async () => {
  const stored = vault.getSettings().network.uiPass; let t = performance.now(); verifyPasscode('wrong', stored); const one = performance.now() - t;
  let longest = 0; t = performance.now();
  const tick = setInterval(() => { const n = performance.now(); longest = Math.max(longest, n - t); t = n; }, 5);
  await together('/ui/api/login', guesses.slice(0, 4)); clearInterval(tick);
  assert.ok(longest < one / 2, `stopped for ${Math.round(longest)} ms; one check takes ${Math.round(one)} ms`);
});
test('locking the app while a passcode is being checked refuses it', async () => {
  const answer = post('/ui/api/login', { passcode: PASS }); await wait(60); locked = true;
  const r = await answer; assert.equal(r.status, 423); assert.equal(r.headers.get('set-cookie'), null);
});
