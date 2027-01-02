// Search palette, tab strips and the small-window layout: keyboard focus, reachability and clipping.
// FAKE data, temp INFINITYKEYS_HOME, file keystore, its own userData, hidden window. Run: npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { _electron } = createRequire(import.meta.url)('playwright-core');
const electronPath = createRequire(import.meta.url)('electron');

let app, page, home, userData;
const ik = (channel, ...args) => page.evaluate(([c, a]) => window.ik.call(c, ...a), [channel, args]);

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_DRY_OPEN: '1', IK_DEMO_PORT: '19302', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  app = await _electron.launch({ executablePath: electronPath, args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForSelector('#lockProfileSel', { timeout: 30000 });
  await ik('auth:passcode', 'default-pass-1');
});
after(async () => { try { await app?.close(); } catch {} fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });

async function unlock() {
  await ik('auth:passcode', 'default-pass-1');
  await ik('lock:unlock');
  await page.reload();
  await page.waitForSelector('#main h1');
  // The app opens on Home; these tests work in the Vault.
  await page.evaluate(() => document.querySelector('#nav [data-view="vault"]').click());
  await page.waitForSelector('[data-act="add"]');
}
const active = () => page.evaluate(() => { const a = document.activeElement; return a?.id || a?.dataset?.goto || a?.dataset?.vaultCat || a?.tagName; });
const paletteOpen = () => page.evaluate(() => !document.querySelector('#palette').hidden);
const refresh = async () => { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' })); await page.waitForTimeout(400); };
const size = async (w, h) => { await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]); await page.waitForTimeout(300); };
const nav = v => page.evaluate(v => document.querySelector(`[data-view="${v}"]`).click(), v);

test('at the minimum window size every search result can be reached and nothing is clipped', async () => {
  await unlock();
  await size(400, 560);
  await page.click('#navPalBtn');
  const box = await page.evaluate(() => { const p = document.querySelector('#palette').getBoundingClientRect(), l = document.querySelector('#palList'); return { bottom: p.bottom, h: innerHeight, scrolls: l.scrollHeight > l.clientHeight }; });
  assert.ok(box.bottom <= box.h, `palette ends at ${box.bottom} in a ${box.h} window`);
  assert.equal(box.scrolls, true);
  await page.keyboard.press('ArrowUp');   // wraps to the last result
  assert.ok(await page.evaluate(() => { const i = document.querySelector('.pal-item.active').getBoundingClientRect(), p = document.querySelector('#palList').getBoundingClientRect(); return i.bottom <= p.bottom + 1 && i.top >= p.top - 1; }));
  await page.fill('#palQ', 'vault');
  assert.equal(await page.evaluate(() => document.querySelector('#palList').scrollTop), 0);
  await page.keyboard.press('Escape');
  for (const v of ['vault', 'universal']) {
    await nav(v); await page.waitForTimeout(500);
    const clipped = await page.evaluate(() => [...document.querySelectorAll('#main button, #main input, #main select')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).map(e => e.textContent.trim().slice(0, 30)));
    assert.deepEqual(clipped, [], `${v} has no clipped controls`);
  }
  await size(1280, 840);
});

test('compact drawer contains focus, closes for Search, and restores the menu button', async () => {
  await size(400, 560);
  await page.click('#navMenuBtn');
  assert.ok(await page.evaluate(() => document.querySelector('#main').inert));
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('.sidebar')));
  }
  await page.keyboard.press('Escape');
  assert.equal(await active(), 'navMenuBtn');
  assert.equal(await page.evaluate(() => document.querySelector('#main').inert), false);
  await page.click('#navMenuBtn');
  await page.keyboard.press('Control+k');
  assert.equal(await active(), 'palQ');
  assert.equal(await page.getAttribute('#navMenuBtn', 'aria-expanded'), 'false');
  await page.keyboard.press('Escape');
  assert.equal(await active(), 'navMenuBtn');
  await size(1280, 840);
});

test('Search returns focus to where it was opened, survives a refresh and closes on an outside click', async () => {
  await nav('vault');
  await page.focus('#vaultQ');
  await page.keyboard.press('Control+k');
  assert.equal(await active(), 'palQ');
  await page.fill('#palQ', 'team');
  await refresh();
  assert.equal(await paletteOpen(), true, 'a background refresh keeps Search open');
  assert.equal(await page.inputValue('#palQ'), 'team');
  await page.keyboard.press('Escape');
  assert.equal(await active(), 'vaultQ');
  await page.click('#navPalBtn');
  assert.equal(await paletteOpen(), true);
  await page.click('.head h1');
  assert.equal(await paletteOpen(), false);
  await page.click('#navPalBtn'); await page.click('#navPalBtn');
  assert.equal(await paletteOpen(), false, 'the button toggles');
});

test('choosing a search result starts at the top of that page', async () => {
  await nav('settings');
  await page.evaluate(() => { document.querySelector('#main').scrollTop = 900; });
  await page.click('#navPalBtn'); await page.fill('#palQ', 'team'); await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.view, document.querySelector('#main').scrollTop]), ['team', 0]);
});

test('tab strips keep keyboard focus and support arrows, Home and End', async () => {
  await nav('activity'); await page.waitForTimeout(200);
  await page.focus('.subtabs [aria-selected="true"]');
  await page.keyboard.press('Home'); assert.equal(await active(), 'spend');
  await page.keyboard.press('ArrowRight'); assert.equal(await active(), 'audit');
  await page.keyboard.press('End'); assert.equal(await active(), 'monitor');
  await page.keyboard.press('ArrowRight'); assert.equal(await active(), 'spend');
  await refresh(); assert.equal(await active(), 'spend', 'a refresh keeps the tab focused');
  assert.equal(await page.$$eval('.subtabs [role="tab"][tabindex="0"]', t => t.length), 1);
  await nav('vault'); await page.focus('.vault-tabs [aria-selected="true"]');
  await page.keyboard.press('ArrowRight'); assert.equal(await active(), 'uncensored');
  await page.keyboard.press('End'); assert.equal(await active(), 'providers');
  await page.keyboard.press('ArrowLeft'); assert.equal(await active(), 'secrets');
  await page.keyboard.press('ArrowLeft'); assert.equal(await active(), 'ssh');
  await page.click('#navPalBtn');
  await page.fill('#palQ', 'vault free');
  assert.equal(await page.locator('#palList [data-pal="providers"]').count(), 1);
  await page.keyboard.press('Enter');
  await page.locator('.vault-tabs [data-goto="providers"][aria-selected="true"]').waitFor();
  await nav('leaks'); await page.focus('.diagnostics-tabs [aria-selected="true"]');
  await page.keyboard.press('ArrowRight'); assert.equal(await active(), 'diagnostics');
});

test('Home shows a new request by itself, without reopening the page', async () => {
  await nav('home');
  await page.locator('#homeSpendBody .home-lead').waitFor();
  const entry = { at: new Date().toISOString(), type: 'failover_served', key: 'Backup key', provider: 'groq', attempts: [{ key: 'First key', status: 429 }] };
  fs.appendFileSync(path.join(home, 'gateway-log.jsonl'), JSON.stringify(entry) + '\n');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('gateway:event', {}));
  await page.locator('#homeAnswer', { hasText: 'Backup key' }).waitFor();
  assert.match(await page.locator('#homeAnswer').textContent(), /Groq/);
  assert.match(await page.locator('#homeFailovers').textContent(), /First key \(429\)/);
});

test('Home shows the fallback order, marks the key that answered last, and can swap a broken key', async () => {
  await size(1280, 840);
  await nav('home');
  const chain = (await page.evaluate(async () => (await window.ik.call('state:get')).chain)).map(k => k.name);
  assert.ok(chain.length > 1);
  assert.deepEqual(await page.locator('.route-stop .route-name').allTextContents(), chain);
  const entry = { at: new Date().toISOString(), type: 'served', key: chain[1], provider: 'openrouter' };
  fs.appendFileSync(path.join(home, 'gateway-log.jsonl'), JSON.stringify(entry) + '\n');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('gateway:event', {}));
  await page.locator('.route-stop.is-last', { hasText: chain[1] }).waitFor();
  assert.equal(await page.locator('.route-stop.is-last').count(), 1);
  // Swap watches the clipboard. Keep this hidden fixture isolated from the user's clipboard.
  await app.evaluate(({ clipboard }) => { clipboard.readText = () => ''; });
  await page.locator('.home-row [data-act="swap"]').first().click();
  await page.locator('dialog[open]').waitFor();
  assert.equal(await page.getAttribute('#sSecret', 'type'), 'password');
  assert.match(await page.locator('.swap-context').textContent(), /routing settings/);
  await page.keyboard.press('Escape');
});

test('Home sends reordering to Universal Key, where drag and keyboard edit only the displayed slot', async () => {
  await size(1280, 840);
  await nav('universal');
  await page.locator('[data-act="ukMore"]').click();
  await page.locator('.uk-slots [data-i="2"]').click();
  await nav('home');
  assert.equal(await page.locator('.route-stop [data-grip], .route-stop[draggable="true"]').count(), 0);
  await page.locator('.home-route-footer [data-goto="universal"]').click();
  assert.equal(await page.locator('.uk-slot[aria-pressed="true"]').getAttribute('data-i'), '1');
  const cards = page.locator('.chain-item');
  const saved = async () => (await ik('state:get')).universals.map(u => u.chain.map(k => [k.keyId, k.model]));
  const start = await saved();
  assert.ok(start[0].length >= 3);
  const waitFirst = key => page.locator(`.chain-item:first-child[data-chain-key="${key}"]`).waitFor();
  await cards.nth(1).dragTo(cards.first(), { targetPosition: { x: 100, y: 4 } });
  await waitFirst(start[0][1][0]);
  const expected = structuredClone(start);
  [expected[0][0], expected[0][1]] = [expected[0][1], expected[0][0]];
  assert.deepEqual(await saved(), expected);
  await nav('vault'); await nav('universal');
  await waitFirst(start[0][1][0]);
  await cards.first().locator('[data-grip]').press('ArrowDown');
  await waitFirst(start[0][0][0]);
  assert.deepEqual(await saved(), start);
  assert.ok(await cards.nth(1).locator('[data-grip]').evaluate(el => el === document.activeElement));
  await size(400, 740);
  // Align both cards within the narrow viewport before initiating a native drag.
  await cards.first().evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await cards.first().locator('[data-grip]').dragTo(cards.nth(1), { targetPosition: { x: 100, y: (await cards.nth(1).boundingBox()).height - 5 } });
  await waitFirst(start[0][1][0]);
  await cards.nth(1).locator('[data-grip]').press('ArrowUp');
  await waitFirst(start[0][0][0]);
  assert.deepEqual(await saved(), start);
  await page.locator('[data-act="ukMore"]').click();
});

test('Vault rows keep their status and buttons in straight columns', async () => {
  await size(1280, 840);
  await nav('vault');
  await page.locator('[data-vault-cat="regular"]').first().click();   // an earlier test leaves another tab open
  await page.locator('#vaultList .vrow').first().waitFor();
  const edges = await page.$$eval('#vaultList .vrow:not([hidden])', els => [['.badge', 'left'], ['.vrow-copy', 'right']].map(([s, side]) => [...new Set(els.map(e => Math.round(e.querySelector(s).getBoundingClientRect()[side])))]));
  assert.ok(await page.locator('#vaultList .vrow').count() > 1);
  for (const at of edges) assert.equal(at.length, 1, `columns line up at ${at}`);
});

test('Settings offers Open downloads only when a newer release is waiting', async () => {
  await page.evaluate(() => document.querySelector('.nav-bottom [data-view="settings"]').click());
  const button = page.locator('#updDownloads');
  await button.waitFor({ state: 'attached' });
  assert.equal(await button.isVisible(), false, 'nothing to download, so no button');
});

test('the Add key window never scrolls sideways', async () => {
  await size(1280, 840);
  await nav('vault');
  await page.locator('#main [data-act="add"]').click();
  await page.locator('dialog[open] .foot').waitFor();
  const extra = await page.evaluate(() => { const f = document.querySelector('#modalForm'); return f.scrollWidth - f.clientWidth; });
  await page.keyboard.press('Escape');
  assert.ok(extra <= 0, `the form is ${extra}px wider than its window`);
});

test('Search finds a saved key by name, runs its actions, and never lists a secret', async () => {
  await size(1280, 840);
  const keys = (await ik('state:get')).d?.keys ?? (await page.evaluate(async () => (await window.ik.call('state:get')).keys));
  const key = keys.find(k => !k.token && k.category !== 'providers') || keys[0];
  await nav('universal');
  await page.click('#navPalBtn');
  await page.fill('#palQ', key.name);
  await page.locator(`#palList [data-act="palKey"][data-id="${key.id}"]`).waitFor();
  const listed = await page.locator('#palList').textContent();
  for (const k of keys) assert.ok(!k.masked || !listed.includes(k.masked), 'no masked value in Search');
  assert.equal(await page.locator('#palList [data-secret]').count(), 0);
  // Delete from Search asks first, exactly like the button; cancelling keeps the key.
  let asked = '';
  page.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await page.locator(`#palList [data-act="delete"][data-id="${key.id}"]`).click();
  await page.waitForTimeout(300);
  assert.match(asked, /^Delete "/, 'the same confirmation as the Delete button');
  assert.equal(await paletteOpen(), false, 'choosing an action closes Search');
  assert.ok((await page.evaluate(async () => (await window.ik.call('state:get')).keys)).some(k => k.id === key.id), 'the key is still there');
  // Show in Vault opens the key's own tab with that key selected and nothing filtered out.
  await page.click('#navPalBtn');
  await page.fill('#palQ', key.name);
  await page.locator(`#palList [data-act="palKey"][data-id="${key.id}"]`).click();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.view), 'vault');
  assert.equal(await page.inputValue('#vaultQ'), '');
  assert.equal(await page.locator('#vaultDetailName').textContent(), key.name);
  // Actions are listed only for a typed query, so the opening list stays the page index.
  await page.click('#navPalBtn');
  assert.equal(await page.locator('#palList [data-act]').count(), 0);
  await page.fill('#palQ', 'check all');
  assert.equal(await page.locator('#palList [data-act="checkAll"]').count(), 1);
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('[data-act="vaultClear"]')?.click());
});

test('the app opens on Home, which summarises the gateway, keys and today without showing a secret', async () => {
  await page.reload();
  await page.waitForSelector('#main h1');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.view), 'home', 'Home is the opening page');
  await page.locator('#homeSpendBody .home-lead').waitFor();
  assert.equal((await page.locator('.head h1').textContent()).trim(), 'Home');
  assert.equal(await page.locator('#nav [data-view="home"]').getAttribute('aria-current'), 'page');
  assert.deepEqual(await page.locator('.home-head h2').evaluateAll(nodes => nodes.map(el => el.id)), ['homeAgent', 'homeVault', 'homeUniversal']);
  assert.ok(await page.locator('.home-agent .primary[data-workspace="chat"]').isVisible());
  assert.match(await page.locator('.route-meta').first().textContent(), /Check time/);
  assert.match(await page.locator('#homeGw + .home-lead').textContent(), /Gateway (on|off)/);
  assert.equal(await page.locator('#main [data-secret]').count(), 0);
  const text = await page.locator('#main').textContent();
  for (const k of await page.evaluate(async () => (await window.ik.call('state:get')).keys)) assert.ok(!k.masked || !text.includes(k.masked), 'no masked value on Home');
  await page.locator('#main [data-goto="vault"]').click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.view), 'vault');
});

test('the copy message states the configured clipboard clearing time', async () => {
  const src = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  assert.doesNotMatch(src, /clipboard clears in \d+s/, 'no hard-coded time');
  assert.match(src, /call\('keys:copy', id\), copiedText\('Copied'\)/);
});
