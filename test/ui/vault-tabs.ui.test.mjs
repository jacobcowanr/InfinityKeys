// Real window, throwaway vault: the Vault's category tabs file keys by kind
// (regular, uncensored, web scrapers, tokens, secrets, ssh), with counts.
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

test('vault category tabs filter and count keys by kind, and a tag can refile a key', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-vault-tabs-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19293', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      const seeds = [
        { name: 'Alpha', provider: 'custom' },
        { name: 'Beta-Heretic', provider: 'custom' },
        { name: 'TavilySearch', provider: 'tavily' },
        { name: 'GITHUB_TOKEN', provider: 'custom' },
        { name: 'deploy_SECRET', provider: 'custom' },
        { name: 'ssh-deploy', provider: 'custom' },
        { name: 'Gamma', provider: 'custom' },
      ];
      seeds.forEach((s, n) => v.addKey({ ...s, secret: 'fixture-key-only-' + n, baseUrl: 'http://127.0.0.1:9/v1' }));
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    // A small screen (CI's) clamps the window; the layout checked here is the one at the default size.
    await page.setViewportSize({ width: 1280, height: 840 });
    // The app opens on Home; this test works in the Vault.
    await page.locator('#nav [data-view="vault"]').click();
    const section = (id) => page.locator(`[data-vault-group="${id}"]`);
    const names = (id) => section(id).locator('[data-vault-row]:not([hidden])').evaluateAll(els => els.map(el => el.querySelector('.key-name').textContent));
    const until = async (want, id) => { for (let n = 0; n < 100; n++) { if (JSON.stringify(await names(id)) === JSON.stringify(want)) return; await page.waitForTimeout(100); } assert.deepEqual(await names(id), want); };
    // A row opens the key's details, which hold its buttons.
    const edit = async (id, name) => { await section(id).locator('[data-vault-row]', { hasText: name }).locator('[data-act="vaultPick"]').click(); await page.locator('#vaultDetail [data-act="edit"]').click(); };
    const tab = (id) => page.locator(`[data-vault-cat="${id}"], .subtabs [data-goto="${id}"]`).first();
    const countOf = (id) => tab(id).locator('.pill').textContent();

    await section('regular').getByRole('heading', { name: 'API keys' }).waitFor();
    await until(['Alpha', 'Gamma'], 'regular');
    for (const [id, want] of [['regular', '2'], ['uncensored', '1'], ['scrapers', '1'], ['tokens', '1'], ['secrets', '1'], ['ssh', '1']]) {
      if (id === 'tokens') { assert.equal(await tab(id).locator('.pill').count(), 0, 'Tokens has no number'); continue; }
      assert.equal(await countOf(id), want, id);
    }
    // The category tabs live in the header, above the search box.
    const tabBox = await tab('ssh').boundingBox();
    const searchBox = await page.locator('#vaultQ').boundingBox();
    assert.ok(tabBox && searchBox && tabBox.y < searchBox.y, 'category tabs sit above the search box');
    const tabLabels = await page.locator('.subtabs button [data-i18n]').allTextContents();
    assert.deepEqual(tabLabels, ['API keys', 'Uncensored keys', 'Web scrapers', 'Tokens', 'SSH', 'Secrets', 'Free Providers']);
    assert.equal(await page.locator('.vault-tabs button svg').count(), 7);
    assert.equal(await page.locator('.subtabs .pill').count(), 5, 'each populated category tab except Tokens carries a count');
    await page.locator('#nav [data-view="leaks"]').click();
    await page.getByRole('heading', { name: 'Leak Scan', level: 1 }).waitFor();
    assert.equal(await page.locator('#nav [data-view="leaks"]').getAttribute('aria-current'), 'page');
    await page.locator('.diagnostics-tabs [data-goto="diagnostics"]').click();
    await page.locator('.diagnostics-tabs [data-goto="diagnostics"]').waitFor();
    await page.locator('#nav [data-view="vault"]').click();
    for (const b of await page.locator('.subtabs button[data-empty="1"]').all()) assert.fail(`tab "${await b.textContent()}" is marked empty though every seeded category has a key`);
    // The strip wraps and never overflows the default 1280x840 window.
    assert.ok(await page.evaluate(() => {
      const s = document.querySelector('.subtabs');
      const boxes = [...s.querySelectorAll('button')].map(b => b.getBoundingClientRect());
      return s.scrollWidth <= s.clientWidth && boxes.every(b => b.right <= window.innerWidth + 1 &&
        Math.abs(b.width - boxes[0].width) < 1 && Math.abs(b.height - boxes[0].height) < 1);
    }), 'tabs have equal dimensions and fit inside the window');
    await tab('providers').click();
    await page.locator('#provQ').waitFor();
    assert.equal(await tab('providers').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#nav [data-view="providers"]').count(), 0);
    assert.equal(await page.locator('#nav [data-view="vault"]').getAttribute('aria-current'), 'page');
    await page.locator('#nav [data-view="vault"]').click();
    await until(['Alpha', 'Gamma'], 'regular');

    await tab('scrapers').click();
    await until(['TavilySearch'], 'scrapers');
    await section('scrapers').getByRole('heading', { name: 'Web scrapers' }).waitFor();

    // Tokens leaves the Keys list for the Tokens page (which also surfaces stray token keys);
    // A category tab afterwards brings you back filtered.
    await tab('tokens').click();
    await page.locator('#oauthPanel').waitFor();
    assert.equal(await tab('providers').getAttribute('aria-selected'), 'false');
    assert.equal(await tab('tokens').getAttribute('aria-selected'), 'true');

    // Tokens added on this page are stored apart from keys; the tab itself shows no number.
    await page.locator('[data-act="oauthAdd"]').click();
    await page.locator('#oName').fill('Demo login');
    await page.locator('#of_accessToken').fill('fake-access-token-for-ui-test-0001');
    await page.locator('#modal .foot [value="save"]').click();
    await page.locator('#oauthPanel .cloud-item', { hasText: 'Demo login' }).waitFor();
    page.once('dialog', d => d.accept());
    await page.locator('#oauthPanel .cloud-item', { hasText: 'Demo login' }).locator('[data-act="oauthDelete"]').click();
    await page.locator('#oauthPanel .cloud-item', { hasText: 'Demo login' }).waitFor({ state: 'detached' });

    await tab('secrets').click();
    await until(['deploy_SECRET'], 'secrets');

    await tab('ssh').click();
    await until(['ssh-deploy'], 'ssh');

    await tab('uncensored').click();
    await until(['Beta-Heretic'], 'uncensored');

    await tab('regular').click();
    await until(['Alpha', 'Gamma'], 'regular');

    // Tagging a regular key with ssh refiles it under SSH.
    await edit('regular', 'Gamma');
    await page.locator('#fTags').fill('ssh');
    await page.locator('#fSave').click();
    await tab('ssh').click();
    await until(['Gamma', 'ssh-deploy'], 'ssh');
    assert.equal(await countOf('regular'), '1');
    await tab('regular').click();
    await until(['Alpha'], 'regular');

    // The Edit form files a key by hand: Category beats the name heuristics.
    const window = await app.browserWindow(page);
    await window.evaluate(win => win.setContentSize(1024, 600));
    await edit('regular', 'Alpha');
    await page.locator('#modal summary[data-i18n="Advanced"]').click();
    const actionsVisible = await page.locator('#modal .foot button').evaluateAll(buttons => buttons.every(button => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight && [top + 2, bottom - 2].every(y =>
        button.contains(document.elementFromPoint((left + right) / 2, y)));
    }));
    assert.ok(actionsVisible, 'Save and Cancel stay visible with Advanced open in a short window');
    assert.deepEqual(await page.locator('#fCategory option').evaluateAll(o => o.map(x => x.value)),
      ['', 'providers', 'regular', 'uncensored', 'scrapers', 'secrets', 'ssh'], 'Automatic plus the fileable categories');
    await page.selectOption('#fCategory', 'uncensored');
    await page.locator('#fSave').click();
    await tab('uncensored').click();
    await until(['Alpha', 'Beta-Heretic'], 'uncensored');

    // The Add form offers the same picker, and a hand-picked category files the new key.
    await page.locator('.head-actions [data-act="add"]').click();
    assert.deepEqual(await page.locator('#fCategory option').evaluateAll(o => o.map(x => x.value)),
      ['', 'providers', 'regular', 'uncensored', 'scrapers', 'secrets', 'ssh']);
    // Providers already in the vault top the provider list (A→Z among themselves): the seeds use
    // custom and tavily, so they lead the API-providers group before every unused provider.
    const apiOpts = await page.locator('#fProvider').first().evaluate(sel =>
      [...sel.querySelectorAll('optgroup[label="API providers"] option')].map(o => o.value));
    assert.deepEqual(apiOpts.slice(0, 2), ['custom', 'tavily']);
    assert.ok(apiOpts.indexOf('custom') < apiOpts.indexOf('typesafe'), 'a used provider precedes an unused one');
    await page.fill('#fSecret', 'fixture-key-only-8');
    await page.selectOption('#fProvider', 'custom');   // not a recognised shape, so it needs a provider
    await page.fill('#fName', 'HandFiled');
    await page.click('#fMore > summary');   // the filing fields are under More options when adding
    await page.selectOption('#fCategory', 'secrets');
    await page.locator('#fSave').click();
    await tab('secrets').click();
    await until(['deploy_SECRET', 'HandFiled'], 'secrets');

    await edit('secrets', 'HandFiled');
    const providerBeforeFiling = await page.locator('#fProvider').inputValue();
    await page.selectOption('#fCategory', 'providers');
    await page.locator('#fSave').click();
    await tab('providers').click();
    await until(['HandFiled'], 'providers');
    assert.equal(await section('providers').locator('[data-vault-row]').count(), 1);
    await section('providers').locator('[data-act="edit"]').click();
    assert.equal(await page.locator('#fCategory').inputValue(), 'providers');
    assert.equal(await page.locator('#fProvider').inputValue(), providerBeforeFiling);
  } finally {
    await app?.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
