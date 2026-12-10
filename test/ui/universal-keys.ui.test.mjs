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
    assert.equal(await page.locator('.uk-pick [data-act="ukSlot"]').count(), 3);
    assert.deepEqual(await rows(), ['Alpha']);
    const masks = [await page.locator('#ukey').textContent()];

    await pick(2).click();
    assert.deepEqual(await rows(), []);
    masks.push(await page.locator('#ukey').textContent());
    await add('Beta', 'Gamma');
    assert.deepEqual(await rows(), ['Beta', 'Gamma']);
    await page.locator('[data-act="down"]').first().click();
    await until(async () => (await rows())[0] === 'Gamma', 'reordered');
    await page.locator('#ukName').fill('Coding'); await page.locator('#ukName').blur();
    await page.locator('.uk-pick').getByRole('button', { name: 'Coding', exact: true }).waitFor();

    await pick(3).click();
    masks.push(await page.locator('#ukey').textContent());
    await add('Gamma');
    assert.deepEqual(await rows(), ['Gamma']);
    await page.locator('[data-act="checkClient"]').click();
    await until(async () => /gateway accepted the key|gateway|chain/i.test(await page.locator('#connectResult').textContent()) && !/Checking/.test(await page.locator('#connectResult').textContent()), 'connection test');
    assert.doesNotMatch(await page.locator('#connectResult').textContent(), /no chat-capable|rejected/i);

    await pick(2).click(); assert.deepEqual(await rows(), ['Gamma', 'Beta']);
    await pick(1).click(); assert.deepEqual(await rows(), ['Alpha']);
    assert.equal(new Set(masks).size, 3);
    if (process.env.IK_UI_SHOT) { await pick(2).click(); await page.screenshot({ path: process.env.IK_UI_SHOT }); }
  } finally { try { await app?.close(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); }
});
