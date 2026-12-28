// Real window, throwaway vault: uncensored keys have their own Vault tab.
import { test } from 'node:test';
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

test('uncensored keys have their own section, and the checkbox moves a key into it', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-uncensored-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19291', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      ['Alpha', 'Beta-Heretic', 'Gamma'].forEach((name, n) => v.addKey({ provider: 'custom', name, secret: 'fixture-key-only-' + n, baseUrl: 'http://127.0.0.1:9/v1' }));
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    // The app opens on Home; this test works in the Vault.
    await page.locator('#nav [data-view="vault"]').click();
    const section = (id) => page.locator(`[data-vault-group="${id}"]`);
    const names = (id) => section(id).locator('[data-vault-row]:not([hidden])').evaluateAll(els => els.map(el => el.querySelector('.key-name').textContent));
    const until = async (want, id) => { for (let n = 0; n < 100; n++) { if (JSON.stringify(await names(id)) === JSON.stringify(want)) return; await page.waitForTimeout(100); } assert.deepEqual(await names(id), want); };
    const edit = async (id, name) => { await section(id).locator('[data-vault-row]', { hasText: name }).locator('[data-act="vaultPick"]').click(); await page.locator('#vaultDetail [data-act="edit"]').click(); };
    const tab = (id) => page.locator(`[data-vault-cat="${id}"]`).click();

    await tab('uncensored');
    await section('uncensored').getByRole('heading', { name: 'Uncensored keys' }).waitFor();
    await until(['Beta-Heretic'], 'uncensored');
    await tab('regular');
    await until(['Alpha', 'Gamma'], 'regular');

    await edit('regular', 'Gamma');
    await page.locator('#fUncensored').check();
    await page.locator('#fSave').click();
    await until(['Alpha'], 'regular');
    await tab('uncensored');
    await until(['Beta-Heretic', 'Gamma'], 'uncensored');

    // A key named as uncensored cannot be unticked; a ticked one can.
    await edit('uncensored', 'Beta');
    assert.equal(await page.locator('#fUncensored').isChecked(), true);
    assert.equal(await page.locator('#fUncensored').isDisabled(), true);
    await page.keyboard.press('Escape');

    // Search filters the active tab, and the query carries over when switching tabs.
    await page.locator('#vaultQ').fill('alpha');
    await section('uncensored').waitFor({ state: 'hidden' });
    await tab('regular');
    await section('regular').waitFor({ state: 'visible' });
    await page.locator('#vaultQ').fill('zzzz');
    await page.locator('#vaultEmptyFilter').waitFor({ state: 'visible' });
    await section('regular').waitFor({ state: 'hidden' });
    await page.locator('#vaultQ').fill('');
    await tab('uncensored');
    await until(['Beta-Heretic', 'Gamma'], 'uncensored');

    await edit('uncensored', 'Gamma');
    await page.locator('#fUncensored').uncheck();
    await page.locator('#fSave').click();
    await tab('regular');
    await until(['Alpha', 'Gamma'], 'regular');
  } finally {
    await app?.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
