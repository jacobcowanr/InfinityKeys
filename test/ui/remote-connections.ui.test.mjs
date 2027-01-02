// The connection request window and the Remote connections panel, with a stand-in relay on this computer.
// FAKE data, temp INFINITYKEYS_HOME, file keystore, its own userData, hidden window. Run: npm run test:ui
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');

const REQ = '0123456789', PASS = 'default-pass-1', DIALOG = 'dialog.remote-dialog[open]';
let app, page, home, userData, relay, requests, asked, approved, broken = false;
const ik = (channel, ...args) => page.evaluate(([c, a]) => window.ik.call(c, ...a), [channel, args]);
const remote = () => ik('remote:get');
const pause = ms => new Promise(r => setTimeout(r, ms));
const details = (over = {}) => ({ clientName: 'Composio', redirectHost: 'client.example.com', redirectIsLoopback: false, mayManage: true, expiresAt: 1893456000000, ...over });
const link = (id = REQ) => app.evaluate(({ app: a }, url) => { a.emit('open-url', { preventDefault() {} }, url); }, `infinitykeys-testing://connect?request=${id}`);
/** The passcode counts for a minute. This is that minute passing. */
const later = () => app.evaluate(() => { globalThis.skipped += 61_000; });
const text = sel => page.innerText(sel);
const count = sel => page.locator(sel).count();   // never compare an element itself: printing one when a test fails takes minutes

before(async () => {
  relay = http.createServer(async (req, res) => {
    const answer = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (broken) return req.socket.destroy();
    const id = /^\/connect\/request\/(\w+)$/.exec(req.url)?.[1];
    if (id) { asked.push(id); return requests[id] ? answer(200, requests[id]) : answer(410, { error: 'over' }); }
    if (req.url === '/connect/approve') { let body = ''; for await (const c of req) body += c; approved.push(JSON.parse(body)); return answer(200, { finishCode: 'ABCD0123EFGH4567' }); }
    answer(404, { error: 'over' });
  });
  await new Promise(r => relay.listen(0, '127.0.0.1', r));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19357', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1',
    INFINITYKEYS_USER_DATA: userData, INFINITYKEYS_RELAY_HOST: `127.0.0.1:${relay.address().port}`, INFINITYKEYS_LINK_SCHEME: 'infinitykeys-testing' };
  delete env.INFINITYKEYS_PROFILE;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  app = await _electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  await app.evaluate(({ shell, systemPreferences }) => {
    systemPreferences.canPromptTouchID = () => false; systemPreferences.promptTouchID = async () => { throw new Error('no Touch ID in tests'); };
    globalThis.opened = []; shell.openExternal = async url => { globalThis.opened.push(url); };
    globalThis.skipped = 0; const real = Date.now; Date.now = () => real() + globalThis.skipped;
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });
});
after(async () => { try { await app?.close(); } catch {} relay?.closeAllConnections(); relay?.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });

async function unlock() {
  if (!await page.$('#lockVeil')) return;
  await ik('auth:passcode', PASS); await page.click('#lockVeil [data-act="unlock"]'); await page.waitForSelector('#lockVeil', { state: 'detached' });
}
async function tools() {
  await page.evaluate(() => document.querySelector('[data-view="agents"]').click());
  await page.click('[data-ws="tab"][data-tab="tools"]'); await page.waitForSelector('#remotePanel');
}
beforeEach(async () => {
  requests = { [REQ]: details() }; asked = []; approved = []; broken = false;
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close('cancel')));
  await app.evaluate(() => { globalThis.opened.length = 0; }); await pause(150);   // the app hears that the window closed
});
async function connect(access) {
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  if (access) await page.check(`${DIALOG} [name="access"][value="${access}"]`);
  await ik('auth:passcode', PASS); await page.click(`${DIALOG} [data-remote="connect"]`);
  await page.waitForSelector(`${DIALOG} [data-remote-done]`);
}

test('a request waits for the unlock, and the relay is not asked before', async () => {
  await link(); await pause(500);
  assert.equal(await count(DIALOG), 0); assert.deepEqual(asked, []);
  await unlock(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  const shown = await text(DIALOG);
  assert.match(shown, /Connect “Composio” to InfinityKeys\?/); assert.match(shown, /client\.example\.com/); assert.match(shown, /Default/); assert.match(shown, /can never read your keys/);
  assert.equal(await page.isChecked(`${DIALOG} [value="view"]`), true, 'View only is what you get without choosing');
});
test('Cancel sends nothing, and the next request can be shown', async () => {
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  await page.click(`${DIALOG} button[value="cancel"]`); await page.waitForSelector(DIALOG, { state: 'detached' });
  assert.deepEqual(approved, []); assert.deepEqual((await remote()).connections, []); await pause(150);
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
});
test('Enter is not a yes', async () => {
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  await page.focus(`${DIALOG} [value="view"]`); await page.keyboard.press('Enter'); await page.waitForSelector(DIALOG, { state: 'detached' });
  assert.deepEqual(approved, []);
});
test('a second link cannot change the request on screen', async () => {
  requests.ABCDEFGHJK = details({ clientName: 'Other' });
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`); await link('ABCDEFGHJK'); await pause(300);
  assert.match(await text(DIALOG), /Composio/); assert.deepEqual(asked, [REQ]);
  await page.click(`${DIALOG} button[value="cancel"]`); await pause(300); assert.equal(await count(DIALOG), 0);
});
test('a name is only ever text', async () => {
  requests[REQ] = details({ clientName: '<img src=x onerror=boom()>' });
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  assert.match(await text(DIALOG), /<img src=x onerror=boom\(\)>/); assert.equal(await count(`${DIALOG} img`), 0);
});
test('an app that may only look is offered only that, and one on this computer is called that', async () => {
  requests[REQ] = details({ mayManage: false, redirectHost: '127.0.0.1:5000', redirectIsLoopback: true });
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  assert.equal(await page.locator(`${DIALOG} [name="access"]`).count(), 1); assert.match(await text(DIALOG), /An app on this computer/);
});
test('a request that is over, or a relay out of reach, is said plainly', async () => {
  requests = {}; await link(); await page.waitForSelector(`${DIALOG} [role="alert"]`); assert.match(await text(DIALOG), /no longer works/);
  await page.click(`${DIALOG} button[value="cancel"]`);
  broken = true; await link(); await page.waitForSelector(`${DIALOG} [role="alert"]`); assert.match(await text(DIALOG), /couldn’t reach its relay/);
  assert.equal(await count(`${DIALOG} [data-remote="connect"]`), 0);
});
test('work in another window is not interrupted; the request comes after it', async () => {
  await page.evaluate(() => document.querySelector('#nav [data-view="vault"]').click()); await page.click('[data-act="add"]'); await page.fill('#fSecret', 'FAKE-DRAFT');
  await link(); await pause(400); assert.equal(await count(DIALOG), 0); assert.equal(await page.inputValue('#fSecret'), 'FAKE-DRAFT');
  await page.evaluate(() => document.querySelector('#modal').close('cancel')); await page.waitForSelector(`${DIALOG} [name="access"]`);
});
test('locking closes the request and the passcode window over it, and nothing is approved', async () => {
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`); await later();
  await page.click(`${DIALOG} [data-remote="connect"]`); await page.waitForSelector('#askPass');
  await ik('lock:now'); await page.waitForSelector('#lockVeil'); assert.equal(await page.$$eval('dialog[open]', d => d.length), 0);
  await unlock(); await pause(400); assert.equal(await count(DIALOG), 0); assert.deepEqual(approved, []);
});

test('Connect asks for the passcode, then sends the person back to the browser', async () => {
  await tools(); assert.match(await text('#remotePanel'), /Nothing is connected/);
  await link(); await page.waitForSelector(`${DIALOG} [name="access"]`); await later();
  await page.click(`${DIALOG} [data-remote="connect"]`); await page.waitForSelector('#askPass'); assert.deepEqual(approved, []);
  await page.fill('#askPass', PASS); await page.press('#askPass', 'Enter'); await page.waitForSelector(`${DIALOG} [data-remote-done]`);
  assert.equal(approved.length, 1); assert.equal(approved[0].access, 'view');
  assert.match(await text(DIALOG), /Approved\. Continue in your browser\./);
  assert.doesNotMatch(await text(DIALOG), /ABCD/, 'the code is out of sight'); assert.equal(await page.isVisible(`${DIALOG} .remote-code`), false);
  await page.click(`${DIALOG} summary`); assert.match(await text(DIALOG), /ABCD-0123-EFGH-4567/); assert.match(await text(DIALOG), /don’t share it/);
  const opened = await app.evaluate(() => globalThis.opened); assert.equal(opened.length, 1); assert.match(opened[0], /\/connect\/finish\?request=0123456789#ABCD0123EFGH4567$/);
});
test('it is listed, can be switched off and on, and Remove works with the relay out of reach', async () => {
  assert.equal((await remote()).connections.length, 1); await page.waitForSelector('#remotePanel [data-remote="remove"]');
  assert.match(await text('#remotePanel'), /Composio/); assert.match(await text('#remotePanel'), /client\.example\.com/); assert.match(await text('#remotePanel'), /View only/);
  assert.match(await text('#remotePanel'), /The relay and the agent never get your keys\./);
  await later(); await page.click('#remoteOn'); await pause(300); assert.equal((await remote()).on, false); assert.equal(await count('#askPass'), 0, 'switching off is free');
  assert.match(await text('#remotePanel'), /Connected apps get no answer/);
  await page.click('#remoteOn'); await page.waitForSelector('#askPass'); await page.click('dialog:has(#askPass) button[value="cancel"]'); await pause(300);
  assert.equal(await page.isChecked('#remoteOn'), false, 'a cancelled check leaves it off'); assert.equal((await remote()).on, false);
  await page.click('#remoteLocked'); await page.waitForSelector('#askPass'); await page.fill('#askPass', PASS); await page.press('#askPass', 'Enter'); await pause(400);
  assert.equal((await remote()).viewWhileLocked, true); assert.equal(await page.isChecked('#remoteLocked'), true);
  broken = true; await page.click('#remotePanel [data-remote="remove"]'); await page.click('dialog[open] button[value="ok"]');
  await page.waitForFunction(() => /Nothing is connected/.test(document.querySelector('#remotePanel').innerText)); assert.deepEqual((await remote()).connections, []);
});
test('View and ask is only given when chosen, and approving says it turns connections back on', async () => {
  await connect('manage'); assert.equal(approved[0].access, 'manage'); await page.click(`${DIALOG} button[value="cancel"]`);
  await page.waitForSelector('#remotePanel [data-remote="remove"]'); assert.match(await text('#remotePanel'), /View and ask/);
  await ik('remote:set', { on: false }); await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  assert.match(await text(DIALOG), /turns them on again/);
});
test('Remove all data counts them first', async () => {
  await page.evaluate(() => document.querySelector('[data-view="settings"]').click());
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.act = 'removeAll'; document.querySelector('#main').append(b); b.click(); b.remove(); });
  await page.waitForSelector('#rmPhrase'); assert.match(await text('#modal'), /1 remote connection/);
});
test('Remove all removes every one after asking', async () => {
  await tools(); assert.equal(await count('[data-remote="removeAll"]'), 0, 'one has its own button'); await connect('view'); await page.click(`${DIALOG} button[value="cancel"]`);
  await page.click('#remotePanel [data-remote="removeAll"]'); await page.click('dialog[open] button[value="ok"]');
  await page.waitForFunction(() => /Nothing is connected/.test(document.querySelector('#remotePanel').innerText));
});
test('a request code can be typed', async () => {
  await tools(); await page.click('#remotePanel [data-remote="code"]'); await page.fill('#askTxt', 'nope'); await page.press('#askTxt', 'Enter');
  await page.waitForSelector(`${DIALOG} [role="alert"]`); assert.match(await text(DIALOG), /10 letters and numbers/); await page.click(`${DIALOG} button[value="cancel"]`);
  await page.click('#remotePanel [data-remote="code"]'); await page.fill('#askTxt', 'o1234-56789'); await page.press('#askTxt', 'Enter');
  await page.waitForSelector(`${DIALOG} [name="access"]`); assert.deepEqual(asked, [REQ]);
});

test('on carbon nothing keeps the app’s purple; light themes keep their own colors', async () => {
  await connect('view'); await page.click(`${DIALOG} button[value="cancel"]`); await tools(); await page.waitForSelector('#remoteOn');
  const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const look = theme => page.evaluate(t => { document.documentElement.setAttribute('data-theme', t); const s = q => getComputedStyle(document.querySelector(`#remotePanel ${q}`)); return { tick: s('#remoteOn').accentColor, label: s('.pill').color, plate: s('.steel-plate').backgroundImage !== 'none' }; }, theme);
  const dark = await look('dark'), light = await look('light'); await page.evaluate(t => (t ? document.documentElement.setAttribute('data-theme', t) : document.documentElement.removeAttribute('data-theme')), before);
  assert.deepEqual(dark, { tick: 'rgb(198, 203, 208)', label: 'rgb(238, 240, 242)', plate: true }); assert.equal(light.plate, false); assert.notEqual(light.tick, dark.tick);
  await ik('remote:removeAll');
});

test('the window has the app’s own arrow, and Connect stands out from Cancel in every look', async () => {
  const start = await page.evaluate(() => document.documentElement.getAttribute('data-theme')), same = [];
  await tools(); await link(); await page.waitForSelector(`${DIALOG} [name="access"]`);
  for (const theme of ['steel', 'dark', 'light', 'matcha']) {
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme); await pause(250);
    const [yes, no] = await page.evaluate(() => ['[data-remote="connect"]', '[value="cancel"]'].map(q => { const s = getComputedStyle(document.querySelector(`dialog.remote-dialog[open] .foot ${q}`)); return s.backgroundImage + s.backgroundColor; }));
    if (yes === no) same.push(theme);
  }
  await page.evaluate(t => (t ? document.documentElement.setAttribute('data-theme', t) : document.documentElement.removeAttribute('data-theme')), start);
  assert.deepEqual(same, []);
  await ik('auth:passcode', PASS); await page.click(`${DIALOG} [data-remote="connect"]`); await page.waitForSelector(`${DIALOG} [data-remote-done]`);
  const arrow = await page.evaluate(() => { const e = document.querySelector('dialog.remote-dialog[open] summary'); return [getComputedStyle(e).listStyleType, getComputedStyle(e, '::before').width]; });
  assert.deepEqual(arrow, ['none', '6px']);
  await page.click(`${DIALOG} button[value="cancel"]`); await ik('remote:removeAll');
});

// ---------------------------------------------------------------- languages and room
const overflowing = () => page.evaluate(() => {
  const box = document.querySelector('dialog.remote-dialog[open]') || document.querySelector('#remotePanel'), edge = box.getBoundingClientRect(), out = [];
  for (const e of [box, ...box.querySelectorAll('*')]) {
    const r = e.getBoundingClientRect(); if (!r.width || e.closest('.sr-only')) continue;
    if (r.right > edge.right + 1 || r.left < edge.left - 1) out.push(`${e.tagName} sticks out: ${e.textContent.slice(0, 40)}`);
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') out.push(`${e.tagName} is cut off: ${e.textContent.slice(0, 40)}`);
  }
  return out;
});
const ENGLISH = /(?<!\p{L})(the|and|your|with|this|that|is|are|keys?|connect|browser|only|never|remove|name|access|profile)(?!\p{L})/iu;
test('Spanish and French say everything, and fit, down to the narrowest window', async () => {
  await connect('manage'); await page.click(`${DIALOG} button[value="cancel"]`); const left = [];
  requests[REQ] = details({ clientName: 'Agente Muy Largo '.repeat(3).trim(), redirectHost: 'a-very-long-host-name-for-an-agent-service.example.com' });
  for (const locale of ['fr-CA', 'es']) {
    await page.evaluate(() => document.querySelector('[data-view="settings"]').click()); await page.waitForSelector('#desktopLanguage', { state: 'attached' }); await page.selectOption('#desktopLanguage', locale);
    await tools(); await page.waitForSelector('#remotePanel [data-remote="remove"]');
    const read = async (where, sel) => { for (const line of (await text(sel)).split('\n').map(x => x.trim()).filter(Boolean)) if (ENGLISH.test(line.replace(/InfinityKeys|Composio|\S+\.example\.com/g, ''))) left.push(`${locale} ${where}: ${line}`); };
    for (const width of [1280, 400]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width); await pause(250);
      assert.deepEqual(await overflowing(), [], `${locale} panel at ${width}`);
      await link(); await page.waitForSelector(`${DIALOG} [name="access"]`); assert.deepEqual(await overflowing(), [], `${locale} request at ${width}`);
      if (width === 1280) await read('request', DIALOG);
      await page.click(`${DIALOG} button[value="cancel"]`); await page.waitForSelector(DIALOG, { state: 'detached' }); await pause(150);
    }
    await read('panel', '#remotePanel');
  }
  assert.deepEqual(left, []);
});
