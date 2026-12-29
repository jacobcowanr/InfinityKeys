// Settings changes language at once: every text on the page, with whatever was typed but not saved left alone.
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
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
let app, page, home, userData;

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19354', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });   // the first page load must be over before using it
  await page.evaluate(() => window.ik.call('auth:passcode', 'default-pass-1'));
  await page.click('#lockVeil [data-act="unlock"]');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
});
after(async () => { try { await app?.close(); } catch {} fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });
const open = view => page.click(`button[data-view="${view}"]`);
const settings = async () => { await open('settings'); await page.waitForSelector('#netOn'); };
// Every text a person can see or hear on the page, in order.
const texts = () => page.evaluate(() => [...document.querySelectorAll('#main *')].flatMap(e => [
  ...[...e.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim()).map(n => n.nodeValue.trim().replace(/\s+/g, ' ')),
  ...['title', 'aria-label', 'placeholder', 'alt'].filter(a => e.hasAttribute(a)).map(a => `${a}: ${e.getAttribute(a)}`)]));

test('changing the language in Settings gives the same page as opening it in that language', async () => {
  await settings();
  for (const locale of ['fr-CA', 'es', 'en']) {
    await page.selectOption('#desktopLanguage', locale);
    const now = await texts();
    await open('home');
    await settings();
    assert.deepEqual(now, await texts(), locale);
    assert.ok(now.length > 150, 'the whole page was read');
  }
});

test('changing the language keeps unsaved edits, shown passwords, the open place and the focus', async () => {
  await settings();
  const boxes = ['#setClip', '#netLan', '#profNewSwitch', '#setNotices'];
  const fields = { '#setPort': '24444', '#setLead': '21', '#setFeed': 'https://example.com/list.json', '#appPass': 'fixture words 1', '#vpNew': 'fixture words 2',
    '#setHook': 'https://example.com/hook', '#exPass': 'fixture words 3', '#bkPass': 'fixture words 4', '#netPass': 'fixture words 5', '#profNew': 'Draft profile' };
  for (const [id, value] of Object.entries(fields)) await page.fill(id, value);
  await page.selectOption('#setLock', '15');
  await page.selectOption('#bkMode', 'merge');
  for (const id of boxes) await page.locator(id).evaluate(e => e.click());
  await page.locator('[data-for="bkPass"]').click();
  const read = () => page.evaluate(([ids, boxes]) => ({
    values: ids.map(id => document.querySelector(id).value), boxes: boxes.map(id => document.querySelector(id).checked),
    picked: ['#setLock', '#bkMode'].map(id => document.querySelector(id).value), shown: document.querySelector('#bkPass').type, scroll: Math.round(document.scrollingElement.scrollTop + document.querySelector('#main').scrollTop), focus: document.activeElement.id
  }), [Object.keys(fields), boxes]);
  await page.locator('#desktopLanguage').focus();
  const before = await read();
  assert.deepEqual(before.values, Object.values(fields));
  for (const [locale, hide] of [['fr-CA', 'Masquer'], ['es', 'Ocultar'], ['en', 'Hide']]) {
    await page.selectOption('#desktopLanguage', locale);
    assert.deepEqual(await read(), before, locale);
    assert.equal(await page.locator('[data-for="bkPass"]').textContent(), hide);
  }
});
