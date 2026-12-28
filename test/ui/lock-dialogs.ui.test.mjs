// Locking must leave nothing from the unlocked session on screen, including open dialogs and unsaved drafts.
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
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19301', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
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
const openDialogs = () => page.$$eval('dialog[open]', d => d.length);
const DRAFT = 'FAKE-DRAFT-not-a-real-key';

test('locking closes the Add key dialog and discards the typed secret', async () => {
  await unlock();
  await page.click('[data-act="add"]');
  await page.fill('#fSecret', DRAFT);
  assert.equal(await page.getAttribute('#fSecret', 'type'), 'password');
  await page.click('#fToggleSecret');
  assert.equal(await page.getAttribute('#fSecret', 'type'), 'text');
  await ik('lock:now');
  await page.waitForSelector('#lockVeil');
  assert.equal(await openDialogs(), 0, 'no dialog stays above the lock screen');
  const left = await page.$$eval('input, textarea', (els, d) => els.filter(e => e.value === d).length, DRAFT);
  assert.equal(left, 0, 'the draft is gone from the page');
});

test('locking clears saved-key search results and makes the workspace inert', async () => {
  await unlock();
  await page.click('#navPalBtn');
  await page.fill('#palQ', 'Groq');
  await page.waitForSelector('#palList [data-id]');
  await ik('lock:now');
  await page.waitForSelector('#lockVeil');
  assert.equal(await page.inputValue('#palQ'), '');
  assert.equal(await page.locator('#palList > *').count(), 0);
  assert.ok(await page.evaluate(() => document.querySelector('.app').inert));
  await page.keyboard.press('Control+k');
  assert.equal(await page.isVisible('#palette'), false);
});

test('locking during test review cancels both dialogs', async () => {
  await unlock();
  await page.click('#nav [data-view="universal"]');
  await page.locator('.uk-chain-head [data-act="chainSetup"]').click();
  await page.click('[data-act="chainSetupTest"]');
  await page.waitForSelector('#testReview');
  await ik('lock:now');
  await page.waitForSelector('#lockVeil');
  await page.waitForSelector('#testReview', { state: 'detached' });
  assert.equal(await openDialogs(), 0);
  assert.equal(await page.locator('#chainSetup').count(), 0);
});

test('locking closes the Paste keys dialog', async () => {
  await unlock();
  await page.click('[data-act="paste"]');
  await page.fill('dialog[open] textarea', DRAFT);
  await ik('lock:now');
  await page.waitForSelector('#lockVeil');
  assert.equal(await openDialogs(), 0);
  assert.equal(await page.$$eval('textarea', (els, d) => els.filter(e => e.value === d).length, DRAFT), 0);
});

test('locking closes a small prompt dialog that is separate from the main one', async () => {
  await unlock();
  await page.click('[data-view="settings"]');
  await page.click('[data-act="profRename"]');
  await page.waitForSelector('dialog.pass-dialog[open]');
  await ik('lock:now');
  await page.waitForSelector('#lockVeil');
  assert.equal(await openDialogs(), 0);
});

test('the passcode prompt on the lock screen survives a background refresh and still unlocks', async () => {
  await ik('lock:now');
  await page.waitForSelector('#lockVeil');
  await page.waitForTimeout(100);
  await page.click('#lockVeil [data-act="unlock"]');
  await page.fill('#askPass', 'default-pass-1');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' }));
  await page.waitForTimeout(400);
  assert.equal(await page.inputValue('#askPass'), 'default-pass-1');
  await page.press('#askPass', 'Enter');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
});

test('Vault search text does not carry over to another profile', async () => {
  await page.click('#nav [data-view="vault"]');
  await page.fill('#vaultQ', 'FAKE-FILTER');
  const st = await ik('state:get');
  await page.click('#navPalBtn');
  await page.fill('#palQ', 'Groq');
  await page.waitForSelector('#palList [data-id]');
  await ik('profiles:switch', st.profiles.find(p => p.id !== st.profile.id).id);
  await page.waitForSelector('#lockVeil');
  assert.equal(await page.inputValue('#palQ'), '');
  assert.equal(await page.locator('#palList [data-id]').count(), 0);
  assert.equal(await page.locator('#main').textContent(), '');
  await ik('profiles:switch', st.profile.id);
  await page.waitForTimeout(300);
  await ik('auth:passcode', 'default-pass-1'); await ik('lock:unlock');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' }));
  await page.waitForSelector('#vaultQ');
  assert.equal(await page.inputValue('#vaultQ'), '');
});

test('Enter in a dialog field uses the main button, never Cancel, and respects required fields', async () => {
  await page.click('[data-act="add"]');
  await page.fill('#fName', 'FAKE name');
  await page.press('#fName', 'Enter');   // the key itself is still missing
  assert.equal(await page.inputValue('#fName'), 'FAKE name', 'the draft is kept');
  assert.equal(await openDialogs(), 1);
  await page.click('dialog[open] [value="cancel"]');
  await page.click('[data-view="settings"]');
  await page.click('[data-act="profRename"]');
  await page.fill('#askTxt', 'Renamed');
  await page.press('#askTxt', 'Enter');
  await page.waitForFunction(() => window.ik.call('state:get').then(s => s.profiles.some(p => p.name === 'Renamed')));
});
