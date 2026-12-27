// Launch a fresh desktop profile with fake data and a disposable file keystore.
// The file picker is stubbed; the renderer, IPC and persisted vault are real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
// path.join, not new URL('../..'): on Windows a trailing backslash escapes the launch argument's closing quote, so Electron never loads the app.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');

test('a clean desktop restores from the empty vault and reads its keys after restart', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-recovery-'));
  const oldHome = path.join(dir, 'source');
  const file = path.join(dir, 'only-file-from-old-device.ikbackup');
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'new-vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19287', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE;
  delete env.INFINITYKEYS_SMOKE_DIR;
  const passphrase = 'fixture backup words for restore';
  let app;
  const launch = () => _electron.launch({ executablePath: require('electron'), args: [root], env, timeout: 60000 });
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      import { writeBackup } from './src/core/backup.js';
      const v = new Vault().init();
      const k = v.addKey({ name: 'Recovered fixture', provider: 'groq', secret: 'gsk_fixture_for_recovery_12345' });
      v.setChain([{ keyId: k.id, model: 'fixture-model' }]);
      v.updateSettings({ security: { autoLockMin: 2, windowsHello: true, touchId: true }, network: { enabled: true } });
      writeBackup(v, ${JSON.stringify(file)}, ${JSON.stringify(passphrase)});
    `], { cwd: root, env: { ...env, INFINITYKEYS_HOME: oldHome } });
    fs.rmSync(oldHome, { recursive: true, force: true });
    app = await launch();
    await app.evaluate(({ dialog }, backupPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backupPath] });
    }, file);
    let page = await app.firstWindow();
    await page.waitForSelector('#main h1');   // the first page load must be over before reading from it
    assert.equal(await page.evaluate(async () => (await navigator.permissions.query({ name: 'geolocation' })).state), 'denied');
    await page.locator('#nav [data-view="agents"]').click(); await page.locator('[role="tab"][data-tab="advanced"]').click();
    await page.locator('#agentsPanel [data-act="agentPick"][data-client="opencode"]').waitFor();
    assert.equal(await page.locator('#agentsPanel .codebox, #guidedConnect code').count(), 0);
    await page.locator('#agentsPanel [data-act="agentPick"][data-client="opencode"]').click();
    const setup = page.getByRole('dialog', { name: 'OpenCode · Agent setup' });
    assert.match(await setup.locator('.codebox').textContent(), /http:\/\/127\.0\.0\.1:19287\/v1/);
    await setup.getByRole('button', { name: 'Close' }).click();
    await setup.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Test local connection' }).click();
    await page.locator('#connectResult').filter({ hasText: /no chat-capable keys/ }).waitFor();
    await page.locator('#nav [data-view="vault"]').click();
    await page.locator('[data-act="backupOpen"]').click();
    assert.equal(await page.locator('#bkMode').inputValue(), 'recover');
    await page.locator('#bkPass').fill('wrong backup passphrase');
    await page.locator('[data-act="backupRestore"]').click();
    await page.locator('#toast').filter({ hasText: /Wrong passphrase/ }).waitFor();
    assert.equal(await page.evaluate(async () => (await window.ik.call('state:get')).keys.length), 0);
    await page.locator('#bkPass').fill(passphrase);
    await page.locator('[data-act="backupRestore"]').click();
    // The restored key's own row; its name also appears in a collapsed reminder, which is not what proves the restore.
    await page.locator('.key-name', { hasText: /Recovered fixture/ }).first().waitFor();
    const restored = await page.evaluate(() => window.ik.call('state:get'));
    assert.equal(restored.chain[0].model, 'fixture-model');
    assert.equal(restored.settings.security.autoLockMin, 0);
    assert.equal(restored.settings.security.windowsHello, undefined);
    assert.equal(restored.network.enabled, false);
    await page.locator('#nav [data-view="agents"]').click(); await page.locator('[role="tab"][data-tab="advanced"]').click();
    await page.getByRole('button', { name: 'Test local connection' }).click();
    await page.locator('#connectResult').filter({ hasText: /no fallback target is marked healthy/ }).waitFor();
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.locator('#nav [data-view="vault"]').click();
    // The restored key's own row; its name also appears in a collapsed reminder, which is not what proves the restore.
    await page.locator('.key-name', { hasText: /Recovered fixture/ }).first().waitFor();
  } finally {
    try { await app?.close(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
