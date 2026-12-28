// Real window, throwaway vault: the three universal keys keep separate keys, names and fallback chains.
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

test('each universal key has its own chain, name and secret', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-three-keys-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19289', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    // A vault from before this feature: one universal key, one chain.
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      const ids = ['Alpha', 'Beta', 'Gamma'].map((name, n) => v.addKey({ provider: 'custom', name, secret: 'fixture-key-only-' + n, baseUrl: 'http://127.0.0.1:9/v1' }).id);
      v.setChain([{ keyId: ids[0] }]);
      const d = v.read(); delete d.universals; v.write(d);
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await page.locator('#nav [data-view="universal"]').click();
    const pick = (n) => page.locator(`.uk-pick [data-i="${n}"]`);
    const rows = () => page.locator('.chain-item').evaluateAll(els => els.map(el => el.children[1].firstElementChild.textContent));
    const until = async (fn, what) => { for (let n = 0; n < 100; n++) { if (await fn()) return; await page.waitForTimeout(100); } assert.fail(`timed out: ${what}`); };
    const add = async (...names) => {
      await page.locator('[data-act="chainPick"]').first().click();
      for (const name of names) await page.locator('.pick-key').filter({ hasText: name }).locator('input').check();
      await page.locator('#modal button[value="add"], dialog button[value="add"]').first().click();
      await until(async () => (await rows()).length >= names.length, 'keys added');
    };
    // One key by default; the other two are kept behind an optional button.
    assert.equal(await page.locator('.uk-pick [data-act="ukSlot"]').count(), 1);
    await page.locator('[data-act="ukMore"]').click();
    assert.equal(await page.locator('.uk-pick [data-act="ukSlot"]').count(), 3);
    assert.deepEqual(await rows(), ['Alpha']);
    await pick(1).press('ArrowRight');
    assert.equal(await pick(2).getAttribute('aria-pressed'), 'true');
    assert.ok(await pick(2).evaluate(b => b === document.activeElement));
    await pick(2).press('End');
    assert.equal(await pick(3).getAttribute('aria-pressed'), 'true');
    await pick(3).press('Home');
    assert.deepEqual(await rows(), ['Alpha']);
    await page.locator('[data-target="guardrailsPanel"]').press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'guardrailsPanel');
    await page.locator('[data-target="ukTop"]').press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'ukTop');
    const masks = [await page.locator('#ukey').textContent()];

    await pick(2).click();
    assert.deepEqual(await rows(), []);
    masks.push(await page.locator('#ukey').textContent());
    await add('Beta', 'Gamma');
    assert.deepEqual(await rows(), ['Beta', 'Gamma']);
    await page.locator('.chain-item [data-grip]').first().press('ArrowDown');
    await until(async () => (await rows())[0] === 'Gamma', 'reordered');
    await page.locator('#ukName').fill('Coding'); await page.locator('#ukName').blur();
    await page.locator('.uk-pick').getByRole('button', { name: 'Coding', exact: true }).waitFor();

    await page.locator('[data-act="ukMore"]').click();
    assert.equal(await page.locator('.uk-pick [data-act="ukSlot"]').count(), 1);
    assert.match(await page.locator('[data-act="ukMore"]').textContent(), /1 in use/);
    await page.locator('[data-act="ukMore"]').click();
    await pick(3).click();
    masks.push(await page.locator('#ukey').textContent());
    await add('Gamma');
    assert.deepEqual(await rows(), ['Gamma']);
    assert.equal(await page.locator('#guidedConnect, #agentsPanel').count(), 0);

    // Search filters immediately and opens individual vault tabs with Enter.
    const search = page.getByRole('button', { name: 'Search', exact: true });
    assert.equal(await search.locator('svg').count(), 1);
    await search.click();
    await page.locator('#palQ').pressSequentially('web scrap');
    assert.deepEqual(await page.locator('#palList button').allTextContents(), ['Vault › Web scrapers']);
    await page.locator('#palQ').press('Enter');
    assert.equal(await page.locator('[data-vault-cat="scrapers"]').getAttribute('aria-selected'), 'true');

    await page.locator('#nav [data-view="agents"]').click(); await page.locator('[role="tab"][data-tab="advanced"]').click();
    assert.equal(await page.locator('#guidedConnect [data-i="3"]').getAttribute('aria-pressed'), 'true');
    await page.locator('#agentsPanel [data-act="agentPick"]').first().waitFor();
    await page.locator('[role="tab"][data-tab="tools"]').click(); await page.locator('#mcpPanel [data-act="mcpPick"]').first().waitFor(); await page.locator('[role="tab"][data-tab="advanced"]').click();
    await page.locator('[data-act="checkClient"]').click();
    await until(async () => /gateway accepted the key|gateway|chain/i.test(await page.locator('#connectResult').textContent()) && !/Checking/.test(await page.locator('#connectResult').textContent()), 'connection test');
    assert.doesNotMatch(await page.locator('#connectResult').textContent(), /no chat-capable|rejected/i);

    await page.locator('#nav [data-view="universal"]').click();
    await pick(2).click(); assert.deepEqual(await rows(), ['Gamma', 'Beta']);
    await pick(1).click(); assert.deepEqual(await rows(), ['Alpha']);
    assert.equal(new Set(masks).size, 3);
    // Copying is confined to the dedicated page. Intercept IPC so this test never touches the clipboard.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('universal:copy');
      ipcMain.handle('universal:copy', (_, slot) => {
        globalThis.copySlot = slot;
        return { ok: true, data: true };
      });
    });
    await pick(2).click();
    await page.locator('#nav [data-view="home"]').click();
    assert.equal(await page.locator('main [data-act="ukCopy"]').count(), 0);
    await page.locator('.home-head [data-goto="universal"]').click();
    assert.equal(await app.evaluate(() => globalThis.copySlot), undefined);
    await page.locator('.uk-conn [data-act="ukCopy"]').click();
    await until(() => app.evaluate(() => globalThis.copySlot === 1), 'Home opens slot one for copying');
    await pick(2).click();
    await page.locator('.uk-conn [data-act="ukCopy"]').click();
    await until(() => app.evaluate(() => globalThis.copySlot === 2), 'Universal Key copies the selected slot');
    if (process.env.IK_UI_SHOT) { await pick(2).click(); await page.screenshot({ path: process.env.IK_UI_SHOT }); }
  } finally { try { await app?.close(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); }
});

test('model picker keyboard selection replaces and persists a filled chain model', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-model-picker-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19297', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  const oldModel = 'fixture-old-model';
  const replacementA = 'fixture-replacement-a';
  const replacementB = 'fixture-replacement-b';
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      const id = v.addKey({ provider: 'custom', name: 'Alpha', secret: 'fixture-key-only-model-picker', baseUrl: 'http://127.0.0.1:9/v1' }).id;
      v.setChain([{ keyId: id, model: '${oldModel}' }]);
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('models:list');
      ipcMain.handle('models:list', async () => ({
        ok: true,
        data: [
          { id: 'fixture-old-model', priceClass: 'unknown', moderation: 'unknown' },
          { id: 'fixture-replacement-a', priceClass: 'unknown', moderation: 'unknown' },
          { id: 'fixture-replacement-b', priceClass: 'unknown', moderation: 'unknown' },
          { id: 'fixture-unrelated-model', priceClass: 'unknown', moderation: 'unknown' }
        ]
      }));
    });
    const chainModel = page.locator('.chain-item [data-model]').first();
    const openPicker = async () => {
      await page.locator('[data-act="models"]').first().click();
      await page.locator('#chainModelChoice').waitFor();
    };

    await page.locator('#nav [data-view="universal"]').click();
    await chainModel.waitFor();
    assert.equal(await chainModel.inputValue(), oldModel);
    await openPicker();
    assert.equal(await page.inputValue('#chainModelChoice'), oldModel);

    // Filtering away the current model selects the first visible match; arrows then move only through matches.
    await page.locator('#chainModelSearch').fill('fixture-replacement');
    assert.equal(await page.inputValue('#chainModelChoice'), replacementA);
    await page.locator('#chainModelSearch').press('ArrowDown');
    assert.equal(await page.inputValue('#chainModelChoice'), replacementB);
    await page.locator('#chainModelSearch').press('Enter');
    await page.locator('#modal').waitFor({ state: 'hidden' });
    await page.waitForFunction(expected => document.querySelector('.chain-item [data-model]')?.value === expected, replacementB);

    await page.locator('#nav [data-view="vault"]').click();
    await page.locator('#nav [data-view="universal"]').click();
    await chainModel.waitFor();
    assert.equal(await chainModel.inputValue(), replacementB, 'model survives a tab switch');
    await page.reload();
    await page.locator('#nav [data-view="universal"]').click();
    await chainModel.waitFor();
    assert.equal(await chainModel.inputValue(), replacementB, 'model persists in the vault across reload');

    // A still-visible selection is kept, and the select itself supports ArrowUp + Enter.
    await openPicker();
    await page.locator('#chainModelSearch').fill('fixture-replacement');
    assert.equal(await page.inputValue('#chainModelChoice'), replacementB);
    await page.locator('#chainModelChoice').focus();
    await page.locator('#chainModelChoice').press('ArrowUp');
    assert.equal(await page.inputValue('#chainModelChoice'), replacementA);
    await page.locator('#chainModelChoice').press('Enter');
    await page.locator('#modal').waitFor({ state: 'hidden' });
    await page.waitForFunction(expected => document.querySelector('.chain-item [data-model]')?.value === expected, replacementA);

    // The existing click paths still work, including clearing back to the provider default.
    await openPicker();
    await page.locator(`#chainModelChoice option[value="${replacementB}"]`).dblclick();
    await page.locator('#modal').waitFor({ state: 'hidden' });
    await page.waitForFunction(expected => document.querySelector('.chain-item [data-model]')?.value === expected, replacementB);
    await openPicker();
    await page.selectOption('#chainModelChoice', '');
    await page.locator('[data-act="chainModelSave"]').click();
    await page.locator('#modal').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelector('.chain-item [data-model]')?.value === '');
  } finally { try { await app?.close(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); }
});
