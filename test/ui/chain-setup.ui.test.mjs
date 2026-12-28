// Real hidden window, throwaway vault, fake local providers: "Test my keys" quizzes each ticked key, ranks every
// category from what it measured, and saving sets the chain and (when asked) smart routing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');

const RIGHT = ['391', '3', 'tenalp', '42', '7', 'no', 'Wednesday', '3.2'];
const lines = a => a.map((x, i) => `${i + 1}: ${x}`).join('\n');

// Linux and Windows CI draw a hidden window slowly, so each click takes seconds there: the limit is generous,
// and the progress lines show how far a run got if it is ever hit.
test('the fallback setup tests keys in the app and orders them by category', { timeout: 300000 }, async () => {
  const started = Date.now(), reached = step => console.log(`  chain setup: ${step} at ${Math.round((Date.now() - started) / 1000)} s`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-chain-setup-'));
  const asked = [];
  const provider = http.createServer((req, res) => {
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET') return res.end(JSON.stringify({ data: [] }));
      const { model } = JSON.parse(body); asked.push(model);
      const reply = (ms, content) => setTimeout(() => res.end(JSON.stringify({ model, choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 200, completion_tokens: 50 } })), ms);
      if (model === 'quick-model') return reply(0, lines(['1', '2', ...RIGHT.slice(2)]));
      if (model === 'smart-model') return reply(900, lines(RIGHT));
      if (model === 'silent-model') return;   // never answers
      res.statusCode = 402; res.end(JSON.stringify({ error: { message: 'insufficient credits' } }));
    });
  });
  await new Promise(r => provider.listen(0, '127.0.0.1', r));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19391', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init(); const base = 'http://127.0.0.1:${provider.address().port}/v1';
      for (const [name, model] of [['Broke', 'broke-model'], ['Quick', 'quick-model'], ['Smart Heretic', 'smart-model'], ['Skipped', 'skipped-model'], ['Silent', 'silent-model']]) {
        const k = v.addKey({ provider: 'custom', name, secret: 'fixture-key-only-' + model, baseUrl: base, check: { method: 'GET', url: base + '/models', auth: 'bearer' } });
        v.addToChain([k.id], model);
      }
      v.updateSettings({ pricingOverrides: { 'quick-model': { in: 5, out: 20 }, 'smart-model': { in: 0.1, out: 0.4 } } });
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow(); page.setDefaultTimeout(10000);
    await page.locator('#nav [data-view="universal"]').click();
    await page.locator('.uk-chain-head [data-act="chainSetup"]').click();
    const row = name => page.locator('#chainSetup .setup-row', { hasText: name });
    const names = () => page.locator('#chainSetup .setup-row b').allTextContents();
    const mode = id => page.locator(`#chainSetup [data-mode="${id}"]`);
    await row('Quick').waitFor();
    reached('setup open');
    assert.deepEqual(asked, [], 'opening the setup sends nothing');
    await mode('fast').click();
    assert.match(await page.locator('.setup-reason').textContent(), /No results/);
    await mode('freeOnly').click();
    assert.equal(await page.locator('.setup-row').count(), 0, 'no paid or unpriced models offered');
    assert.ok(await page.locator('button[value="use"]').isDisabled());
    assert.ok(await page.locator('[data-act="chainSetupTest"]').isDisabled());
    await mode('easy').click();
    assert.deepEqual(asked, [], 'priorities run no requests');

    await row('Skipped').locator('input').uncheck();
    const testButton = page.locator('[data-act="chainSetupTest"]');
    await testButton.click();
    const review = page.locator('#testReview');
    await review.waitFor();
    assert.equal(await review.locator('li').count(), 4);
    assert.match(await review.textContent(), /Unchecked/);
    assert.match(await review.textContent(), /Charges possible/);
    assert.doesNotMatch(await review.textContent(), /Skipped|fixture-key-only/);
    assert.equal(await page.evaluate(() => document.activeElement.value), 'cancel');
    await page.keyboard.press('Escape');
    await review.waitFor({ state: 'detached' });
    assert.deepEqual(asked, [], 'cancel never contacts the quiz provider');
    await testButton.click();
    const began = Date.now();
    await review.locator('[value="send"]').click();
    await page.getByRole('button', { name: 'Test again' }).waitFor({ timeout: 40000 });
    const took = Date.now() - began;
    reached('keys tested');
    assert.ok(took > 28000 && took < 40000, `the whole run is cut off at about 30 seconds (took ${took} ms)`);
    assert.match(await row('Silent').textContent(), /Test failed: No reply in time/);
    assert.equal(await row('Silent').locator('input').isChecked(), true, 'a key that was only silent once stays, behind the ones that answered');
    assert.match(await page.locator('#chainSetupDrop').textContent(), /2 keys will leave the chain/);
    assert.deepEqual(asked.sort(), ['broke-model', 'quick-model', 'silent-model', 'smart-model'], 'one request per ticked key, none to the unticked one');
    assert.match(await row('Quick').textContent(), /6 of 8 right/); assert.match(await row('Smart').textContent(), /8 of 8 right/);
    assert.match(await row('Broke').textContent(), /Test failed: This provider key is out of credits/);
    assert.equal(await row('Skipped').locator('input').isChecked(), false, 'a key left out stays out');
    assert.match(await row('Quick').textContent(), /Fastest/); assert.match(await row('Smart').textContent(), /Top scoreLowest estimateUncensored/);
    assert.equal((await page.evaluate(async () => (await window.ik.call('state:get')).chain)).length, 5, 'testing only previews a proposal');
    await mode('best').click();
    if (process.env.IK_SHOT_DIR) for (const [w, h] of [[1280, 840], [460, 840]]) {
      const win = await app.browserWindow(page); await win.evaluate((x, s) => x.setContentSize(...s), [w, h]); await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(process.env.IK_SHOT_DIR, `setup-${w}.png`) });
      assert.ok(await page.evaluate(() => { const m = document.querySelector('#modal'); return m.scrollWidth <= m.clientWidth + 1; }), `no sideways scrolling at ${w}`);
    }

    await mode('fast').click(); assert.deepEqual((await names()).slice(0, 2), ['Quick', 'Smart Heretic']);
    assert.equal(await row('Skipped').locator('input').isChecked(), false, 'changing priorities honors exclusions');
    await mode('cheap').click(); assert.deepEqual((await names()).slice(0, 2), ['Smart Heretic', 'Quick']);
    await mode('uncensored').click(); assert.equal((await names())[0], 'Smart Heretic');
    assert.ok(await mode('sale').isDisabled(), 'nothing here is on sale');
    await mode('best').click(); assert.deepEqual((await names()).slice(0, 2), ['Smart Heretic', 'Quick']);
    await row('Skipped').locator('input').uncheck();
    assert.equal(await row('Broke').locator('input').isChecked(), false);
    await page.locator('#chainSetupRoutes').check();
    await page.getByRole('button', { name: 'Save chain · 3 keys' }).click();
    await page.locator('dialog.pass-dialog[open] button').last().click();   // names the keys that leave
    await page.locator('#modal').waitFor({ state: 'hidden' });
    reached('chain saved');
    for (let n = 0; n < 100 && await page.locator('.chain-item').count() !== 3; n++) await page.waitForTimeout(50);
    const saved = await page.evaluate(async () => ({ chain: (await window.ik.call('state:get')).chain, routes: await window.ik.call('routes:get') }));
    assert.deepEqual(saved.chain.map(c => [c.name, c.model]), [['Smart Heretic', 'smart-model'], ['Quick', 'quick-model'], ['Silent', 'silent-model']], 'the order and the chosen models are kept');
    const route = a => saved.routes.find(r => r.alias === a).entries.map(e => e.model);
    assert.deepEqual(route('ik:fast'), ['quick-model', 'smart-model']); assert.deepEqual(route('ik:best'), ['smart-model', 'quick-model']);
    assert.deepEqual(route('ik:free'), [], 'no free key was tested, so ik:free is left alone');

    await page.locator('.uk-chain-head [data-act="chainSetup"]').click();
    await mode('fast').click();
    assert.equal((await names())[0], 'Quick', 'reuses this session’s results');
    await page.keyboard.press('Escape');
    assert.equal(asked.length, 4);
    const setFree = () => page.evaluate(() => window.ik.call('settings:update', { pricingOverrides: { 'smart-model': { in: 0, out: 0 } } }));
    await setFree();
    await page.locator('.uk-chain-head [data-act="chainSetup"]').click();
    await mode('freeOnly').click();
    assert.deepEqual(await names(), [], 'a conflicting positive measured price is excluded');
    await page.keyboard.press('Escape');
    await page.reload(); // clear the in-session measurements
    reached('window reloaded');
    await page.locator('main h1').waitFor();
    if (await page.locator('#navMenuBtn').isVisible()) await page.locator('#navMenuBtn').click();
    await page.locator('#nav [data-view="universal"]').click();
    await page.locator('.uk-chain-head [data-act="chainSetup"]').click();
    await mode('freeOnly').click();
    assert.deepEqual(await names(), ['Smart Heretic']);
    assert.match(await page.locator('#chainSetupDrop').textContent(), /2 keys will leave/);
    await testButton.click();
    await review.waitFor();
    assert.equal(await review.locator('li').count(), 1);
    assert.doesNotMatch(await review.textContent(), /Quick/);
    await page.keyboard.press('Escape');
    await review.waitFor({ state: 'detached' });
    const paid = await page.evaluate(async () => (await window.ik.call('state:get')).chain.find(k => k.name === 'Quick').keyId);
    assert.ok(paid);
    await assert.rejects(page.evaluate(keyId => window.ik.call('chain:order', { keyIds: [keyId], freeOnly: true }), paid), /Prices changed/);
    await page.locator('#modal button[value="use"]').click();
    await page.locator('dialog.pass-dialog[open] button').last().click();   // names the keys that leave
    // Not waitForFunction: it takes an async check's promise for a yes and doesn't wait.
    for (let n = 0; n < 200 && await page.evaluate(async () => (await window.ik.call('state:get')).chain.length) !== 1; n++) await page.waitForTimeout(50);
    assert.deepEqual(await page.evaluate(async () => (await window.ik.call('state:get')).chain.map(k => k.model)), ['smart-model']);
    assert.equal(asked.length, 4, 'review, re-ranking, cancellation and saving do not run a test');
    reached('done');
  } finally {
    try { await app?.close(); } catch {}
    provider.closeAllConnections?.(); provider.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
