// Real window, throwaway vault, fake local provider: the Vault's list and details, the response speed test,
// Cloudflare keys, confirming which keys leave the chain, and connecting a workflow tool.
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
const { _electron } = createRequire(import.meta.url)('playwright-core');
const electron = createRequire(import.meta.url)('electron');

async function open(port, seed, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-vault-perf-'));
  const asked = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
      if (req.method === 'GET') { res.setHeader('content-type', 'application/json'); return res.end('{"data":[{"id":"fast-model"}]}'); }
      const b = JSON.parse(body); asked.push(b.model);
      const usage = { prompt_tokens: 20, completion_tokens: 40 };
      if (!b.stream) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ model: b.model, choices: [{ message: { role: 'assistant', content: 'one two three' } }], usage })); }
      res.setHeader('content-type', 'text/event-stream');
      const send = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
      send({ choices: [{ delta: { content: 'one ' } }] });
      setTimeout(() => { send({ choices: [{ delta: { content: 'two' }, finish_reason: 'stop' }] }); send({ choices: [], usage }); res.end('data: [DONE]\n\n'); }, 120);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_USER_DATA: path.join(dir, 'electron'),
    INFINITYKEYS_GATEWAY_PORT: String(port), INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init(), base = 'http://127.0.0.1:${server.address().port}/v1';
      const add = (name, model, state = 'valid') => { const k = v.addKey({ provider: 'custom', name, secret: 'fixture-key-only-' + name, baseUrl: base, check: { method: 'GET', url: base + '/models', auth: 'bearer' } });
        if (model) v.addToChain([k.id], model, 1); v.setStatus(k.id, { state, message: 'fixture', checkedAt: new Date().toISOString() }); return k; };
      ${seed}`], { env, cwd: root });
    app = await _electron.launch({ executablePath: electron, args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow(); page.setDefaultTimeout(15000);
    // The real clipboard belongs to whoever is using this computer.
    await app.evaluate(({ clipboard }) => { let held = ''; clipboard.readText = () => held; clipboard.writeText = t => { held = t; }; clipboard.clear = () => { held = ''; }; });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const until = async (fn, what) => { for (let n = 0; n < 150; n++) { if (await fn()) return; await page.waitForTimeout(100); } assert.fail(what); };
    const resize = async (w, h) => { const win = await app.browserWindow(page); await win.evaluate((x, s) => { x.setMinimumSize(300, 300); x.setContentSize(...s); }, [w, h]); await page.waitForTimeout(250); };
    await run({ page, app, dir, asked, until, resize });
    assert.deepEqual(errors, []);
  } finally {
    await app?.close().catch(() => {}); server.closeAllConnections?.(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
}
const nav = async (page, view) => { if (await page.locator('#navMenuBtn').isVisible()) await page.locator('#navMenuBtn').click(); await page.locator(`#nav [data-view="${view}"]`).click(); };

test('the Vault lists keys beside one key\'s details, by mouse, keyboard and in a small window', { timeout: 120000 }, () =>
  open(19561, "add('Beta', 'fast-model'); add('Alpha', 'fast-model'); add('Gamma', '', 'invalid'); add('delta 10', ''); add('Delta 2', '');", async ({ page, until, resize }) => {
    await resize(1280, 840); await nav(page, 'vault');
    const shown = () => page.locator('#vaultDetail h2').textContent(), row = n => page.locator('[data-vault-row]', { hasText: n });
    const pane = page.locator('#vaultDetail');
    assert.ok(await pane.isHidden(), 'the Vault starts as a full-width list');
    assert.equal(await pane.locator('[data-secret]').count(), 0);
    assert.deepEqual(await page.locator('#vaultList .key-name').allTextContents(), ['Alpha', 'Beta', 'Delta 2', 'delta 10', 'Gamma']);
    assert.equal(await page.locator('#vaultSplit [data-route-slot], #vaultSplit [data-goto="universal"], #vaultSplit .vposition').count(), 0);
    assert.equal(await page.locator('main .vh, main .vh-bar, main .cards-vault').count(), 0);
    assert.match(await page.locator('.vcolumns').innerText(), /Check time/);
    const status = page.getByRole('combobox', { name: 'Filter keys' });
    await status.focus();
    await status.selectOption('invalid');
    assert.ok(await status.evaluate(el => el === document.activeElement));
    assert.deepEqual(await page.locator('#vaultList .key-name').allTextContents(), ['Gamma']);
    assert.ok(await pane.isHidden());
    await status.selectOption('retired');
    assert.ok(await page.locator('#vaultEmptyFilter').isVisible());
    await page.locator('#vaultEmptyFilter [data-act="vaultResetStatus"]').click();
    assert.equal(await status.inputValue(), 'all');
    await page.locator('#vaultQ').fill('alpha');
    assert.ok(await pane.isHidden(), 'filtering does not pick a key');
    assert.deepEqual(await page.locator('#vaultList .vrow:visible .key-name').allTextContents(), ['Alpha']);
    await page.locator('#vaultQ').fill('');
    await page.locator('#vaultQ').press('ArrowDown');
    assert.ok(await pane.isHidden(), 'keyboard focus alone does not open a key');
    await page.keyboard.press('Enter');
    await until(async () => /Alpha/.test(await shown()), 'Enter opens the focused key');
    await page.keyboard.press('Escape');
    assert.ok(await pane.isHidden());
    assert.equal(await pane.locator('[data-secret]').count(), 0);
    assert.ok(await row('Alpha').locator('.vrow-open').evaluate(el => el === document.activeElement));
    await row('Alpha').locator('.vrow-open').click();
    await page.locator('[data-act="vaultClose"]').click();
    assert.ok(await pane.isHidden());
    assert.doesNotMatch(await page.locator('#vaultSplit').textContent(), /fixture-key-only/, 'no full key on the page');
    await row('Beta').locator('[data-act="vaultPick"]').click();
    await until(async () => /Beta/.test(await shown()), 'a click picks');
    await page.keyboard.press('ArrowUp');
    await until(async () => /Alpha/.test(await shown()), 'arrow keys pick');
    await page.locator('#vaultQ').fill('gam');
    await until(async () => /Gamma/.test(await shown()), 'search moves to a key it found');
    await page.locator('#vaultQ').fill('');
    await page.locator('#vaultDetail [data-act="edit"]').click(); await page.locator('#modal[open] #fName').waitFor(); await page.keyboard.press('Escape');
    await resize(420, 760); await page.locator('[data-act="vaultBack"]').click();
    assert.ok(!await page.locator('#vaultDetail').isVisible(), 'a small window shows the list on its own');
    await row('Beta').locator('[data-act="vaultPick"]').click();
    await page.locator('[data-act="vaultBack"]').waitFor();
    assert.ok(!await page.locator('#vaultList').isVisible(), 'then shows only the details');
    assert.equal(await page.evaluate(() => document.scrollingElement.scrollTop + document.body.scrollTop), 0, 'the app itself never scrolls');
    assert.ok(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight), 'and has no scrollbar of its own');
    assert.ok((await page.locator('#navMenuBtn').boundingBox()).y >= 0, 'the top bar stays');
    assert.ok(await page.evaluate(() => { const m = document.querySelector('main'); return m.scrollWidth <= m.clientWidth + 1; }), 'no sideways scrolling');
    await page.locator('[data-act="vaultBack"]').click();
    await page.locator('#vaultList').waitFor();
  }));

test('Vault lists shared credentials once and leaves all routing on Universal Key', { timeout: 120000 }, () =>
  open(19569, `const shared = add('Shared', 'first'), other = add('Other', '');
    v.addToChain([other.id, shared.id], 'second', 2);`, async ({ page, resize, asked }) => {
    await resize(1280, 850); await nav(page, 'vault');
    const rows = page.locator('#vaultList .vrow-open');
    assert.equal(await rows.count(), 2);
    await rows.filter({ hasText: 'Shared' }).click();
    assert.deepEqual(await rows.locator('.key-name').allTextContents(), ['Other', 'Shared']);
    assert.doesNotMatch(await page.locator('#vaultSplit').innerText(), /Universal key|Fallback order|Configure routing/i);
    const chains = () => page.evaluate(async () => (await window.ik.call('state:get')).universals.map(u => u.chain.map(c => c.name)));
    const before = await chains();
    assert.deepEqual(before.slice(0, 2), [['Shared'], ['Other', 'Shared']]);
    await nav(page, 'universal');
    await page.locator('#ukGuided').waitFor();
    await page.locator('[data-act="ukMore"]').click();
    await page.locator('.uk-slots [data-i="2"]').click();
    assert.deepEqual(await page.locator('.chain-item .chain-name').allTextContents(), before[1]);
    assert.deepEqual(await chains(), before);
    assert.equal(await page.locator('[data-act="ukSlot"][aria-pressed="true"]').getAttribute('data-i'), '2');
    await nav(page, 'vault');
    assert.ok(await page.locator('#vaultDetail').isHidden());
    assert.deepEqual(asked, [], 'inspecting routes does not send model requests');
  }));

test('a response speed test sends nothing until it is confirmed, then shows what it measured', { timeout: 120000 }, () =>
  open(19562, "add('Alpha', 'fast-model');", async ({ page, asked, until, resize }) => {
    await resize(1280, 900); await nav(page, 'vault');
    await page.locator('.vrow-open', { hasText: 'Alpha' }).click();
    const fig = id => page.locator(`[data-rp="${id}"] b`).textContent();
    await page.locator('[data-act="rpTest"]:not(:disabled)').waitFor();
    assert.equal(await fig('ttft'), '–', 'nothing measured is never a number');
    await page.locator('[data-act="rpTest"]').click();
    const review = page.locator('#testReview'); await review.waitFor();
    assert.match(await review.textContent(), /fast-model/); assert.match(await review.textContent(), /price of this model is unknown/);
    assert.doesNotMatch(await review.textContent(), /fixture-key-only/);
    assert.equal(await page.evaluate(() => document.activeElement.value), 'cancel');
    await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
    assert.deepEqual(asked, [], 'cancelling sends nothing');
    await page.locator('[data-act="rpTest"]:not(:disabled)').click(); await review.locator('[value="send"]').click();
    await until(async () => /Test finished/.test(await page.locator('.rp-status').textContent()), 'the test finishes');
    assert.ok(asked.length > 1 && asked.every(m => m === 'fast-model'));
    assert.match(await fig('ttft'), /ms|s/); assert.match(await fig('total'), /ms|s/); assert.equal(await fig('reliability'), '100%');
    const sent = asked.length; await nav(page, 'home'); await nav(page, 'vault'); await page.waitForTimeout(300);
    assert.equal(asked.length, sent, 'looking again measures nothing');
  }));

test('a Cloudflare API token can be added on its own, checked nowhere without its account, and never chained', { timeout: 120000 }, () =>
  open(19563, "add('Alpha', 'fast-model');", async ({ page, until }) => {
    await nav(page, 'vault'); await page.locator('main [data-act="add"]').first().click();
    await page.locator('[data-provider-search-toggle="fProvider"]').click(); await page.locator('#fProviderSearch').fill('cloudflare');
    const options = page.locator('#fProviderResults [data-provider-search-option]:not([hidden])');
    assert.deepEqual((await options.evaluateAll(els => els.map(e => e.dataset.providerValue))).sort(), ['cloudflare', 'cloudflare-api']);
    await page.locator('#fProviderResults [data-provider-value="cloudflare-api"]').click();
    assert.equal(await page.locator('#fChain').count(), 0, 'the Vault never adds a route');
    assert.equal(await page.locator('#fBaseWrap').isVisible(), false);
    await page.locator('#fName').fill('My Cloudflare'); await page.locator('#fSecret').fill(`cfat_${'x'.repeat(40)}`);
    await page.locator('#modal button[value="save"], #modal button.primary').last().click();
    const key = () => page.evaluate(async () => (await window.ik.call('state:get')).keys.find(k => k.provider === 'cloudflare-api'));
    await until(async () => /Account ID/.test((await key())?.status?.message || ''), 'saved and explained');
    const saved = await key(), chain = await page.evaluate(async () => (await window.ik.call('state:get')).chain);
    assert.equal(saved.status.state, 'unchecked'); assert.ok(!chain.some(c => c.keyId === saved.id));
  }));

test('keys that would leave the chain are named and agreed to first', { timeout: 120000 }, () =>
  open(19564, "add('Alpha', 'fast-model'); add('Broken', 'fast-model', 'invalid');", async ({ page, asked, until }) => {
    await nav(page, 'universal');
    const chain = () => page.evaluate(async () => (await window.ik.call('state:get')).chain.map(k => k.name));
    await page.locator('.uk-leaving').waitFor();
    assert.match(await page.locator('.uk-leaving').textContent(), /Broken.*rejected this key/s);
    await page.locator('[data-act="ukSaveDraft"]').click();
    const ask = page.locator('dialog.pass-dialog[open]'); await ask.waitFor(); assert.match(await ask.textContent(), /Broken/);
    await ask.locator('[value="cancel"]').click(); await ask.waitFor({ state: 'detached' });
    assert.deepEqual(await chain(), ['Alpha', 'Broken'], 'saying no changes nothing');
    await page.locator('[data-act="ukSaveDraft"]').click(); await ask.locator('button.danger, button.primary').last().click();
    await until(async () => (await chain()).length === 1, 'saved after saying yes');
    await until(() => page.locator('[data-act="ukSaveDraft"]').isDisabled(), 'nothing left to save');
    assert.deepEqual(asked, []);
  }));

test('a workflow tool gets its own key: masked on the page, copied once, revoked on lock when unused', { timeout: 120000 }, () =>
  open(19565, "add('Alpha', 'fast-model');", async ({ page, app, dir, asked, until }) => {
    await nav(page, 'agents'); await page.locator('[role="tab"][data-tab="advanced"]').click();
    const card = page.locator('[data-workflow="n8n"]'), act = a => card.locator(`[data-act="${a}"]`);
    const held = () => app.evaluate(({ clipboard }) => clipboard.readText());
    const active = () => page.evaluate(async () => (await window.ik.call('scoped:list')).filter(k => !k.revokedAt).length);
    await act('wfConnect').click(); await act('wfCopy').waitFor();
    assert.match(await card.locator('.wf-said').textContent(), /accepts this key/); assert.equal(await active(), 1);
    await act('wfCopy').click(); await act('wfReplace').waitFor();
    const key = await held(); assert.match(key, /^ik-/);
    assert.ok(!(await page.content()).includes(key), 'the key never reaches the page');
    assert.match(await card.textContent(), /Waiting for the first request/);
    const r = await fetch('http://127.0.0.1:19565/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }) });
    assert.equal(r.status, 200); assert.equal(asked.length, 1);
    await act('wfCheck').click(); await until(async () => /A request used this key/.test(await card.textContent()), 'the use is shown');
    await act('wfRevoke').click(); await page.locator('dialog.pass-dialog[open] button').last().click(); await act('wfConnect').waitFor();
    assert.equal((await fetch('http://127.0.0.1:19565/v1/models', { headers: { authorization: `Bearer ${key}` } })).status, 401);
    await act('wfConnect').click(); await act('wfCopy').waitFor();
    await page.evaluate(() => window.ik.call('lock:now')); await page.locator('[data-act="wfCopy"]').waitFor({ state: 'detached' });
    const log = fs.readdirSync(path.join(dir, 'vault')).filter(f => f.startsWith('audit')).map(f => fs.readFileSync(path.join(dir, 'vault', f), 'utf8')).join('');
    assert.equal(log.match(/"scoped_key_revoked"/g)?.length, 2, 'the unused key was revoked by the lock'); assert.ok(!log.includes(key));
  }));
