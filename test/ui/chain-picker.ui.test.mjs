// Real window, throwaway vault: the universal key's name field sits in the picker row,
// and "Add from saved keys" can be searched by name, provider or notes.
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

test('universal key name lives in the picker row, and the chain picker searches', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-chain-picker-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19294', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      v.addKey({ provider: 'custom', name: 'AlphaKey', secret: 'fixture-key-only-0', baseUrl: 'http://127.0.0.1:9/v1' });
      v.addKey({ provider: 'custom', name: 'BetaKey', secret: 'fixture-key-only-1', baseUrl: 'http://127.0.0.1:9/v1', notes: 'coding helper' });
      v.addKey({ provider: 'custom', name: 'GammaKey', secret: 'fixture-key-only-2', baseUrl: 'http://127.0.0.1:9/v1' });
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await page.locator('#nav [data-view="universal"]').click();
    const until = async (fn, what) => { for (let n = 0; n < 100; n++) { if (await fn()) return; await page.waitForTimeout(100); } assert.fail(`timed out: ${what}`); };
    const rows = () => page.locator('.chain-item').evaluateAll(els => els.map(el => el.children[1].firstElementChild.textContent));
    const visiblePicks = () => page.locator('.pick-key:visible').evaluateAll(els => els.map(el => el.querySelector('input').closest('label').textContent.trim().split('\n')[0]));

    // The name field is in the picker row now, and renaming updates the slot button.
    assert.equal(await page.locator('.uk-pick #ukName').count(), 1);
    await page.locator('.uk-pick #ukName').fill('Main driver');
    await page.locator('.uk-pick #ukName').blur();
    await page.locator('.uk-pick').getByRole('button', { name: 'Main driver', exact: true }).waitFor();

    await page.locator('[data-act="chainPick"]').first().click();
    await page.locator('#chainPickQ').waitFor();
    assert.equal(await page.locator('.pick-key:visible').count(), 3);

    await page.locator('#chainPickQ').fill('bet');
    await until(async () => (await page.locator('.pick-key:visible').count()) === 1, 'search narrows to BetaKey');
    assert.match(await page.locator('.pick-key:visible').first().textContent(), /BetaKey/);

    await page.locator('#chainPickQ').fill('coding');
    await until(async () => (await page.locator('.pick-key:visible').count()) === 1, 'notes search finds BetaKey');
    assert.match(await page.locator('.pick-key:visible').first().textContent(), /BetaKey/);

    await page.locator('#chainPickQ').fill('zzzz');
    await until(async () => (await page.locator('.pick-key:visible').count()) === 0, 'no matches hide every row');
    await page.locator('#chainPickNone').waitFor({ state: 'visible' });

    await page.locator('#chainPickQ').fill('');
    await until(async () => (await page.locator('.pick-key:visible').count()) === 3, 'clearing restores every row');
    await page.locator('.pick-key').filter({ hasText: 'BetaKey' }).locator('input').check();
    await page.locator('#modal button[value="add"], dialog button[value="add"]').first().click();
    await until(async () => (await rows()).length === 1, 'BetaKey added to the chain');
    assert.deepEqual(await rows(), ['BetaKey']);

    // "Set it up for me" keeps today's order, adds the rest after it, and saves only when asked.
    const setup = page.locator('#chainSetup .setup-row');
    const names = () => setup.locator('b').allTextContents();
    await page.locator('.uk-chain-head [data-act="chainSetup"]').click();
    await setup.first().waitFor();
    assert.deepEqual(await names(), ['BetaKey', 'AlphaKey', 'GammaKey']);
    await page.locator('#modal button[value="cancel"]').click();
    assert.deepEqual(await rows(), ['BetaKey'], 'Cancel changes nothing');
    await page.locator('.uk-chain-head [data-act="chainSetup"]').click();
    await setup.first().waitFor();
    // Drag the last key by its handle onto the top half of the middle one: it lands between the two.
    await setup.nth(2).locator('[data-grip]').dragTo(setup.nth(1), { targetPosition: { x: 200, y: 4 } });
    assert.deepEqual(await names(), ['BetaKey', 'GammaKey', 'AlphaKey']);
    await setup.filter({ hasText: 'BetaKey' }).locator('input').uncheck();
    assert.match(await page.locator('#chainSetupDrop').textContent(), /1 key will leave the chain/);
    await page.getByRole('button', { name: 'Save chain · 2 keys' }).click();
    assert.match(await page.locator('dialog.pass-dialog[open]').textContent(), /BetaKey/);
    await page.locator('dialog.pass-dialog[open] button').last().click();   // names the keys that leave
    await until(async () => (await rows()).length === 2, 'the new order is saved');
    assert.deepEqual(await rows(), ['GammaKey', 'AlphaKey']);

    // The saved chain reorders the same way, by dragging or with the arrow keys on the handle.
    const item = page.locator('.chain-item');
    await item.nth(0).locator('[data-grip]').dragTo(item.nth(1), { targetPosition: { x: 200, y: (await item.nth(1).boundingBox()).height - 4 } });
    await until(async () => (await rows())[0] === 'AlphaKey', 'dropping on the bottom half puts it after');
    await item.nth(0).locator('[data-grip]').press('ArrowDown');
    await until(async () => (await rows())[0] === 'GammaKey', 'the down arrow moves it down');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.chain-item')?.querySelector('.chain-name').textContent), 'AlphaKey', 'the handle keeps the focus');
    if (process.env.IK_SHOT_DIR) await page.screenshot({ path: path.join(process.env.IK_SHOT_DIR, 'chain.png') });
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
