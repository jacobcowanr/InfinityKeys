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

test('Onyx applies from Settings and survives relaunch', { timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-onyx-ui-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_GATEWAY_PORT: '19298', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE;
  delete env.INFINITYKEYS_SMOKE_DIR;
  const launch = () => _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
  let app;
  try {
    app = await launch();
    let page = await app.firstWindow();
    await page.locator('.nav-bottom [data-view="settings"]').click();
    await page.getByRole('radio', { name: 'Onyx theme' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'onyx');
    assert.equal(await page.getByRole('radio', { name: 'Onyx theme' }).getAttribute('aria-checked'), 'true');
    assert.equal(await page.evaluate(async () => (await window.ik.call('appearance:get')).theme), 'onyx');
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'onyx');
    assert.equal(await page.evaluate(async () => (await window.ik.call('appearance:get')).theme), 'onyx');
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
