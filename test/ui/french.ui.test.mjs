// What only shows once the French is on screen: words joined by the page, one key against many, numbers and spacing.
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
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19351', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.selectOption('#lockLanguage', 'fr-CA');
  await page.evaluate(() => window.ik.call('auth:passcode', 'default-pass-1'));
  await page.click('#lockVeil [data-act="unlock"]');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
});
after(async () => { try { await app?.close(); } catch {} fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });
const go = view => page.click(`button[data-view="${view}"]`);

test('one key is « Valide », and the search box is a phrase and not two words side by side', async () => {
  await go('vault');
  await page.waitForSelector('#vaultList');
  const badges = await page.locator('#vaultList .badge').allInnerTexts();
  assert.ok(badges.some(b => /Valide$/.test(b.trim())), badges.join('|'));
  assert.ok(!badges.some(b => /Valides|Non vérifiées|Non valides/.test(b)), badges.join('|'));
  assert.equal(await page.getAttribute('#vaultQ', 'placeholder'), 'Rechercher\u00a0: clés ordinaires…');
});

test('prices use the French decimal comma', async () => {
  await go('universal');
  await page.locator('[data-act="chainSetup"]').first().click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByText('par million de jetons').first().waitFor();
  const text = await dialog.innerText();
  assert.doesNotMatch(text, /\d\.\d+\s*\$/);
  assert.match(text, /\d,\d+\s*\$/);
  await page.keyboard.press('Escape');
});

test('a count of one is singular in the Home key summary', async () => {
  await go('home');
  const main = page.locator('#main');
  await main.getByText('Attention requise').first().waitFor();
  const text = (await main.innerText()).replace(/\s+/g, ' ');
  assert.match(text, /\b1 Non vérifiée(?!s)/);
  assert.match(text, /\b1 Non valide(?!s)/);
  assert.match(text, /\b4 Valides/);
});
