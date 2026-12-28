// Add key, in a real hidden window with a throwaway vault: a key the app does not recognise needs a provider picked
// by hand (it is sent there to be checked), and the form shows the address requests go to.
// Only "custom" keys with no address are ever saved here, so nothing leaves this computer.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { _electron } = createRequire(import.meta.url)('playwright-core');
const electron = createRequire(import.meta.url)('electron');

const UNKNOWN = 'sk-' + 'FAKEunknown0'.repeat(3), GROQ = 'gsk_' + 'FAKEgroq0000'.repeat(4), OPENAI = 'sk-proj-' + 'FAKEopenai00'.repeat(4);
let app, page, dir;
const errors = [];
const keys = () => page.evaluate(async () => (await window.ik.call('state:get')).keys.map(k => ({ id: k.id, name: k.name, provider: k.provider })));
const provider = () => page.inputValue('#fProvider');
const until = async (fn, what) => { for (let n = 0; n < 100; n++) { if (await fn()) return; await page.waitForTimeout(50); } assert.fail(what); };
const openAdd = async () => { await page.locator('main [data-act="add"]').first().click(); await page.waitForSelector('#fSecret', { state: 'visible' }); };
const paste = async (secret, expected) => { await page.fill('#fSecret', secret); await until(async () => await provider() === expected, `provider becomes "${expected}", got "${await provider()}"`); };

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-add-key-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_USER_DATA: path.join(dir, 'electron'),
    INFINITYKEYS_GATEWAY_PORT: '19571', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  // A used chat provider tops the list, so a silent default would be this one.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { Vault } from './src/core/vault.js';
    new Vault().init().addKey({ provider: 'cerebras', name: 'Seed', secret: 'csk-${'fake'.repeat(10)}' });`], { env, cwd: root });
  app = await _electron.launch({ executablePath: electron, args: [process.env.IK_UI_APP_ROOT || root], env });
  page = await app.firstWindow(); page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  await page.locator('#nav [data-view="vault"]').click();
});
after(async () => { await app?.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(async () => { await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel')); await openAdd(); });

test('no provider is assumed, and an unrecognised key cannot be saved until one is picked', async () => {
  assert.equal(await provider(), '', 'nothing is preselected');
  assert.equal(await page.isVisible('#fProviderNote'), false, 'no warning before a key is pasted');
  await page.fill('#fSecret', UNKNOWN);
  await page.locator('#fProviderNote').waitFor({ state: 'visible' });
  assert.match(await page.textContent('#fProviderNote'), /not recognized/i);
  const before = await keys();
  await page.click('#fSave');
  assert.equal(await page.isVisible('#fSecret'), true, 'the form stays open');
  await page.focus('#fName'); await page.keyboard.press('Enter');
  assert.equal(await page.isVisible('#fSecret'), true, 'Enter does not get around it');
  assert.deepEqual(await keys(), before, 'nothing was saved');

  await page.selectOption('#fProvider', 'custom');
  await page.locator('#fProviderNote').waitFor({ state: 'hidden' });
  await page.fill('#fName', 'Picked by hand');
  await page.click('#fSave');
  await until(async () => (await keys()).some(k => k.name === 'Picked by hand' && k.provider === 'custom'), 'saved under the provider that was picked');
});

test('replacing a recognised key with an unrecognised one drops the detected provider and name', async () => {
  await paste(GROQ, 'groq');
  assert.match(await page.inputValue('#fName'), /groq/i);
  await paste(UNKNOWN, '');
  assert.equal(await page.inputValue('#fName'), '', 'a name the app filled in goes with it');
  await page.locator('#fProviderNote').waitFor({ state: 'visible' });
  await paste(OPENAI, 'openai');
  assert.match(await page.inputValue('#fName'), /openai/i);
  assert.equal(await page.isVisible('#fProviderNote'), false);
});

test('a name you typed and a provider you picked are kept', async () => {
  await page.fill('#fName', 'My own name');
  await paste(GROQ, 'groq');
  await paste(UNKNOWN, '');
  assert.equal(await page.inputValue('#fName'), 'My own name');
  await page.locator('[data-provider-search-toggle="fProvider"]').click();
  await page.fill('#fProviderSearch', 'o');
  assert.equal(await page.locator('#fProviderResults [data-provider-value=""]').count(), 0, 'the empty choice is not a search result');
  await page.fill('#fProviderSearch', 'deepseek');
  await page.locator('#fProviderResults [data-provider-value="deepseek"]').click();
  await page.fill('#fSecret', UNKNOWN + 'x');
  await page.waitForTimeout(300);
  assert.equal(await provider(), 'deepseek');
  assert.equal(await page.isVisible('#fProviderNote'), false);
});

test('a token needs no provider: it is stored and never sent', async () => {
  await page.fill('#fSecret', 'MY_DEPLOY_TOKEN=fakefakefakefakefakefake0001');
  await page.locator('#fAsKey').waitFor();
  assert.equal(await page.isVisible('#fProviderNote'), false);
  assert.equal(await page.evaluate(() => document.querySelector('#fProvider').checkValidity()), true);
  await page.check('#fAsKey');
  await page.locator('#fProviderNote').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => document.querySelector('#fProvider').checkValidity()), false, 'saved as a key, it would be checked');
  await page.uncheck('#fAsKey');
  await page.click('#fSave');
  await page.locator('#toast').filter({ hasText: 'Saved under Tokens' }).waitFor({ state: 'visible' });
  assert.ok(!(await keys()).some(k => k.name === 'MY_DEPLOY_TOKEN'), 'a token, not a key');
});

test('the address requests go to is shown for the provider, and never replaces one you typed', async () => {
  const url = page.locator('#fUrl');
  assert.equal(await url.isVisible(), false);
  await paste(GROQ, 'groq');
  assert.match(await url.textContent(), /https:\/\/api\.groq\.com\/openai\/v1/);
  assert.equal(await url.isVisible(), true);
  assert.equal(await page.inputValue('#fBase'), '', 'shown, not filled in as an override');
  await paste(OPENAI, 'openai');
  assert.match(await url.textContent(), /https:\/\/api\.openai\.com\/v1/);
  await paste(UNKNOWN, '');
  assert.equal(await url.isVisible(), false);

  await page.selectOption('#fProvider', 'custom');
  await page.fill('#fBase', 'http://127.0.0.1:1/v1');
  assert.equal(await url.isVisible(), false, 'the field itself shows it');
  await page.selectOption('#fProvider', 'groq');
  assert.equal(await page.inputValue('#fBase'), 'http://127.0.0.1:1/v1');
  assert.equal(await page.isVisible('#fBase'), true);
  assert.equal(await url.isVisible(), false, 'your address wins, so the default is not claimed');
  await page.fill('#fBase', '');
  assert.match(await url.textContent(), /api\.groq\.com/);
  assert.equal(await url.isVisible(), true, 'clearing yours brings the default back');
});

test('a different detected provider cannot replace a manual choice, model, name or endpoint', async () => {
  await page.selectOption('#fProvider', 'custom');
  await page.fill('#fBase', 'http://127.0.0.1:1/v1');
  await page.selectOption('#fProvider', 'groq');
  await page.fill('#fModel', 'demo-model');
  await page.fill('#fName', 'My key');
  await page.fill('#fSecret', OPENAI);
  await page.locator('#fDetection').waitFor();
  assert.match(await page.innerText('#fDetection'), /OpenAI.*Groq/i);
  assert.equal(await provider(), 'groq');
  assert.equal(await page.inputValue('#fName'), 'My key');
  assert.equal(await page.inputValue('#fModel'), 'demo-model');
  assert.equal(await page.inputValue('#fBase'), 'http://127.0.0.1:1/v1');
});

test('a key marked management-only shows no request address', async () => {
  await paste(GROQ, 'groq');
  await page.locator('#fUrl').waitFor({ state: 'visible' });
  await page.evaluate(() => { document.querySelector('#fMgmt').closest('details').open = true; });
  await page.check('#fMgmt');
  assert.equal(await page.isVisible('#fUrl'), false);
});

test('editing a saved key shows its address and keeps its provider when an unrecognised secret is pasted', async () => {
  await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
  const seed = (await keys()).find(k => k.name === 'Seed');
  await page.evaluate(id => { const b = document.createElement('button'); b.dataset.act = 'edit'; b.dataset.id = id; document.body.append(b); b.click(); b.remove(); }, seed.id);
  await page.waitForSelector('#fSecret', { state: 'visible' });
  assert.equal(await provider(), 'cerebras');
  assert.match(await page.textContent('#fUrl'), /api\.cerebras\.ai\/v1/);
  await page.fill('#fSecret', UNKNOWN);
  await page.waitForTimeout(300);
  assert.equal(await provider(), 'cerebras');
  assert.equal(await page.isVisible('#fProviderNote'), false);
});

test('the main process refuses a key with no provider', async () => {
  const r = await page.evaluate(secret => window.ik.call('keys:add', { name: 'No provider', provider: '', secret }).then(() => 'saved', e => e.message), UNKNOWN);
  assert.match(r, /provider/i);
  assert.ok(!(await keys()).some(k => k.name === 'No provider'));
});

test('nothing threw in the page', () => assert.deepEqual(errors, []));
