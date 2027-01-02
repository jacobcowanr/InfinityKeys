// Use a throwaway vault and Electron profile; the app can be tested in a hidden window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('Settings preserves saved designs, custom colors, keyboard focus and reset across relaunch', { timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-onyx-ui-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_GATEWAY_PORT: '19298', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE;
  delete env.INFINITYKEYS_SMOKE_DIR;
  const launch = () => _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
  let app;
  try {
    app = await launch();
    let page = await app.firstWindow();
    await page.waitForSelector('#main h1');   // the first page load must be over before using it
    await page.evaluate(async () => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'onyx' })));
    await page.locator('.nav-bottom [data-view="settings"]').click();
    assert.equal(await page.locator('.theme-card').count(), 0);
    assert.deepEqual(await page.locator('.app-mode button').allTextContents(), ['Light', 'Dark', 'Steel', 'Follow system']);
    assert.equal(await page.locator('#appSaved').getAttribute('aria-pressed'), 'true');
    await page.locator('#app-theme-steel').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'steel');
    assert.equal(await page.locator('#app-theme-steel').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#buttonColor').inputValue(), '#f0f2f3');
    await page.locator('#buttonColor').fill('#2060d0');
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--on-accent') === '#ffffff');
    await page.locator('#app-theme-dark').press('Space');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.locator('#buttonColor').fill('#ffffff');
    await page.waitForFunction(() => window.IKTheme.current().buttonColor === '#ffffff');
    await page.locator('#linkColor').fill('#000000');
    await page.waitForFunction(() => window.IKTheme.current().linkColor === '#000000');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--on-accent').trim()), '#000000');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--link').startsWith('rgb(0,0,0)')), false);
    await page.locator('#app-radius-round').press('Space');
    await page.waitForFunction(() => window.IKTheme.current().radius === 'round');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'app-radius-round');
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.waitForSelector('#main h1');
    await page.waitForFunction(() => window.IKTheme.current().linkColor === '#000000');
    await page.locator('.nav-bottom [data-view="settings"]').click();
    assert.equal(await page.locator('#buttonColor').inputValue(), '#ffffff');
    await page.locator('#resetAppearance').click();
    await page.waitForFunction(() => window.IKTheme.current().theme === 'system' && !window.IKTheme.current().buttonColor);
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--link')), '');
    assert.equal(await page.locator('#app-theme-system').getAttribute('aria-pressed'), 'true');
    await page.locator('#appAccessible').check();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'colorblind');
    await page.locator('#app-theme-light').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    assert.equal(await page.locator('#appAccessible').isChecked(), false);
    await page.locator('#appSaved').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'onyx');
    assert.equal(await page.evaluate(async () => (await window.ik.call('appearance:get')).theme), 'onyx');
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
