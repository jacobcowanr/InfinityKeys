// Real window, throwaway vault: providers are split into Model providers and API providers,
// on the Providers page and in the Add-key dropdown, so an account/API provider (Vast.ai)
// is never mistaken for a model endpoint.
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

test('provider sections separate model providers from API providers', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-prov-sections-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19295', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      v.addKey({ provider: 'custom', name: 'Alpha', secret: 'fixture-key-only-0', baseUrl: 'http://127.0.0.1:9/v1' });
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    const inSection = (label, text) => page.evaluate(([label, text]) => {
      const h = [...document.querySelectorAll('h2')].find(x => x.textContent.trim() === label);
      let el = h?.nextElementSibling; let found = false;
      while (el && el.tagName !== 'H2') { if (el.textContent.includes(text)) found = true; el = el.nextElementSibling; }
      return found;
    }, [label, text]);
    const until = async (fn, what) => { for (let n = 0; n < 100; n++) { if (await fn()) return; await page.waitForTimeout(100); } assert.fail(`timed out: ${what}`); };

    await page.locator('#nav [data-view="providers"]').click();
    await page.getByRole('heading', { name: 'Model providers' }).waitFor();
    assert.equal(await inSection('Model providers', 'Groq'), true);

    // Most API providers are paid, so they appear once Free only is off.
    await page.locator('#provFree').uncheck();
    await page.getByRole('heading', { name: 'API providers' }).waitFor();
    await until(() => inSection('API providers', 'Vast.ai'), 'Vast.ai listed under API providers');
    assert.equal(await inSection('Model providers', 'Vast.ai'), false);
    assert.equal(await inSection('API providers', 'Groq'), false);

    // The Add-key dropdown groups the same way.
    await page.locator('#nav [data-view="vault"]').click();
    await page.locator('[data-act="add"]').first().click();
    await page.locator('#fProvider').waitFor();
    const groups = await page.locator('#fProvider').evaluate(sel => [...sel.querySelectorAll('optgroup')].map(g => g.label));
    assert.deepEqual(groups, ['Model providers', 'API providers']);
    const vastGroup = await page.locator('#fProvider').evaluate(sel => sel.querySelector('option[value="vast"]')?.parentElement?.label);
    const groqGroup = await page.locator('#fProvider').evaluate(sel => sel.querySelector('option[value="groq"]')?.parentElement?.label);
    assert.equal(vastGroup, 'API providers');
    assert.equal(groqGroup, 'Model providers');
    await page.keyboard.press('Escape');
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
