// Real desktop renderer, IPC, temporary vault and two local metadata endpoints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
// path.join, not new URL('../..'): on Windows a trailing backslash escapes the launch argument's closing quote, so Electron never loads the app.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');

test('Smart routing loads models when a provider is picked, grouped by price, newest first', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-route-models-'));
  let app, releaseFirst, firstCount = 0;
  let receivedFirst;
  const firstReceived = new Promise(resolve => { receivedFirst = resolve; });
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push([req.method, req.url, req.headers.authorization]);
    const send = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data }));
    };
    if (req.url === '/first/models') {
      if (++firstCount === 1) {
        releaseFirst = () => {
          releaseFirst = undefined;
          send([{ id: 'stale-first-fixture' }]);
        };
        receivedFirst();
        return;
      }
      return send([{ id: 'first-fixture' }], firstCount > 2 ? 401 : 200);
    }
    if (req.url === '/second/models') return send([
      { id: 'vendor/zero', top_provider: { is_moderated: false }, pricing: { prompt: '0', completion: '0', request: '0' } },
      { id: 'vendor/budget', top_provider: { is_moderated: true }, pricing: { prompt: '0.0000002', completion: '0.0000008' } },
      { id: 'vendor/costly', pricing: { prompt: '0.000003', completion: '0.000015' } },
      { id: 'vendor/unknown:free' }
    ]);
    send([], 404);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19288', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE;
  delete env.INFINITYKEYS_SMOKE_DIR;
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      v.addKey({ provider: 'custom', name: 'First fixture', secret: 'fixture-key-first-only', baseUrl: ${JSON.stringify(url + '/first')} });
      v.addKey({ provider: 'openrouter', name: 'Second fixture', secret: 'fixture-key-second-only' });
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    // Keep the official catalog identity, but send the test request to its local fixture.
    await app.evaluate((_, fixtureUrl) => {
      const original = globalThis.fetch;
      globalThis.fetch = (url, options) => original(
        String(url) === 'https://openrouter.ai/api/v1/models' ? fixtureUrl : url, options
      );
    }, url + '/second/models');
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await page.locator('#nav [data-view="universal"]').click();
    const row = page.locator('#routesPanel .route-row').filter({ has: page.locator('.pill').getByText('ik:cheap', { exact: true }) });
    const provider = row.getByRole('combobox', { name: 'Provider', exact: true });
    const refresh = row.getByRole('button', { name: 'Refresh models' });
    const picker = row.locator('[data-route-picker]');
    const freeOnly = row.getByRole('checkbox', { name: 'Free only' });
    const manual = row.getByRole('textbox', { name: 'Model', exact: true });
    assert.deepEqual(requests, [], 'nothing is fetched until a provider is picked');
    const choose = row.getByRole('button', { name: 'Choose model', exact: true });
    assert.equal(await picker.isVisible(), true);
    assert.equal(await picker.isDisabled(), true);
    assert.deepEqual(await picker.locator('option').allTextContents(), ['Catalog not loaded']);
    await choose.click();
    await row.getByText('Loading models…').waitFor();
    assert.equal(await refresh.isDisabled(), true);
    await firstReceived;
    // Switching provider while the first load is pending: only the second provider's models are shown.
    await provider.selectOption('openrouter');
    await picker.locator('option[value="vendor/zero"]').waitFor({ state: 'attached' });
    releaseFirst();
    await page.waitForFunction(() => document.querySelectorAll('[data-route-picker] option').length > 1);
    assert.deepEqual(await picker.locator('optgroup').evaluateAll(gs => gs.map(g => g.label)),
      ['Free', 'Cheap', 'Full price', 'Price unknown']);
    assert.deepEqual(await picker.locator('option').allTextContents(), [
      'Choose a model…', 'vendor/zero · Top provider: not moderated', 'vendor/budget · $0.20 / $0.80 · Top provider: moderated',
      'vendor/costly · $3.00 / $15.00 · Moderation unknown', 'vendor/unknown:free · Moderation unknown'
    ]);
    await freeOnly.check();
    assert.deepEqual(await picker.locator('option').allTextContents(), ['Choose a model…', 'vendor/zero · Top provider: not moderated']);
    await picker.selectOption('vendor/zero');
    assert.equal(await manual.inputValue(), 'vendor/zero');
    await row.getByRole('button', { name: 'Add', exact: true }).click();
    await row.locator('.tag').getByText('vendor/zero', { exact: true }).first().waitFor();
    const route = await page.evaluate(async () => (await window.ik.call('routes:get')).find(r => r.alias === 'ik:cheap'));
    assert.deepEqual(route.entries, [{ provider: 'openrouter', model: 'vendor/zero' }]);
    await provider.selectOption('custom');
    await picker.locator('option[value="first-fixture"]').waitFor({ state: 'attached' });
    await freeOnly.check();
    assert.deepEqual(await picker.locator('option').allTextContents(), ['No free models reported']);
    await freeOnly.uncheck();
    await refresh.click();
    await row.getByText('Could not refresh models. Showing the previous list.').waitFor();
    await manual.fill('manual-fallback');
    await row.getByRole('button', { name: 'Add', exact: true }).click();
    await row.locator('.tag').getByText('manual-fallback', { exact: true }).first().waitFor();
    assert.deepEqual(requests, [
      ['GET', '/first/models', 'Bearer fixture-key-first-only'],
      ['GET', '/second/models', 'Bearer fixture-key-second-only'],
      ['GET', '/first/models', 'Bearer fixture-key-first-only'],
      ['GET', '/first/models', 'Bearer fixture-key-first-only']
    ]);
    const explicit = page.locator('#routesPanel .route-row').filter({ hasText: 'ik:uncensored' });
    await explicit.getByText('Off until configured').waitFor();
    assert.equal(await explicit.getByRole('heading', { name: 'Uncensored models', exact: true }).count(), 0);
    const saved = explicit.getByRole('combobox', { name: 'Saved key', exact: true });
    await saved.selectOption({ label: 'OpenRouter · Second fixture' });
    const exact = explicit.getByRole('textbox', { name: 'Model', exact: true });
    await exact.fill('fixture/explicit-model');
    await explicit.getByRole('button', { name: 'Add', exact: true }).click();
    await explicit.locator('.tag').getByText('fixture/explicit-model', { exact: true }).first().waitFor();
    const entries = await page.evaluate(async () => (await window.ik.call('routes:get')).find(r => r.alias === 'ik:uncensored').entries);
    assert.equal(entries[0].keyName, 'Second fixture');
    assert.ok(entries[0].keyId);
    await explicit.getByRole('button', { name: 'Disable route' }).click();
    await explicit.getByText('Off until configured').waitFor();
    await page.locator('#additionalGatewayKeys summary').getByText('Additional gateway keys', { exact: true }).click();
    await page.locator('#skLabel').fill('UI client A');
    await page.getByRole('button', { name: 'Create key', exact: true }).click();
    await page.getByText('Copy this key now').waitFor();
    const tokenA = await page.locator('#additionalGatewayKeys .onekey').textContent();
    await page.getByRole('button', { name: "I've saved it" }).click();
    await page.locator('#skLabel').fill('UI client B');
    await page.getByRole('button', { name: 'Create key', exact: true }).click();
    await page.getByText('Copy this key now').waitFor();
    const tokenB = await page.locator('#additionalGatewayKeys .onekey').textContent();
    assert.ok(tokenA.startsWith('ik-') && tokenB.startsWith('ik-') && tokenA !== tokenB);
    await page.locator('#scopedList').getByText('UI client A', { exact: true }).waitFor();
    await page.locator('#scopedList').getByText('UI client B', { exact: true }).waitFor();
  } finally {
    try { await app?.close(); } finally {
      releaseFirst?.();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
