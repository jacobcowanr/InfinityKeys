// "Continue with ChatGPT" in a real hidden window: a throwaway vault and a stand-in for OpenAI on this computer. No real account.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { fakeOpenAI, serveOpenAI } from '../fixtures/fake-openai.js';
import { mockServer } from '../helpers.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { _electron } = createRequire(import.meta.url)('playwright-core');
const electron = createRequire(import.meta.url)('electron');

const RESPONSES = '/v1/responses', REVOKE = '/api/accounts/oauth/revoke', MODELS = '/v1/models';
let app, page, dir, env, ai, srv, up;
const errors = [], wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, what, ms = 6000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await fn()) return; await wait(40); } assert.fail(what); };
const sse = list => new Response(list.map(x => `data: ${JSON.stringify(x)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
const say = t => ({ type: 'response.output_text.delta', output_index: 0, delta: t }), DONE = { type: 'response.completed', response: { model: 'gpt-b', usage: { input_tokens: 12, output_tokens: 3 } } };
const call = (...a) => page.evaluate(a => window.ik.call(...a), a), state = () => call('agentws:state'), accounts = async () => (await state()).chatgpt.accounts;
const tab = name => page.locator(`[role="tab"][data-tab="${name}"]`).click(), ask = async text => { await page.fill('#wsText', text); await page.press('#wsText', 'Enter'); };
const idle = () => until(async () => await page.locator('#wsSend').count() && !await page.locator('.ws-msg.live').count(), 'the answer finishes'), last = () => page.locator('.ws-msg.assistant').last().innerText();
const connect = '[data-ws="gptConnect"]', shown = sel => page.locator(sel).first().waitFor(), text = sel => page.locator(sel).first().innerText();
const pass = () => call('auth:passcode', 'test-pass-1');
async function unlock(code = true) { if (code) await pass(); await page.locator('#lockVeil [data-act="unlock"]').click(); await page.waitForSelector('#lockVeil', { state: 'detached' }); }
async function launch() {
  app = await _electron.launch({ executablePath: electron, args: [process.env.IK_UI_APP_ROOT || root], env });
  await app.evaluate(({ shell, systemPreferences }) => {
    // Never ask the person at this Mac for a fingerprint: the passcode is used instead.
    systemPreferences.canPromptTouchID = () => false; systemPreferences.promptTouchID = async () => { throw new Error('no Touch ID in tests'); };
    const real = globalThis.fetch; globalThis.outside = []; globalThis.opened = []; shell.openExternal = async url => { globalThis.opened.push(url); };
    globalThis.fetch = (url, o) => { const to = String(url?.url || url); if (/^http:\/\/127\.0\.0\.1[:/]/.test(to)) return real(url, o); globalThis.outside.push(to); return Promise.reject(new Error('outside')); };
  });
  page = await app.firstWindow(); page.setDefaultTimeout(6000); page.on('pageerror', e => errors.push(e.message)); await page.setViewportSize({ width: 1280, height: 840 });
  await shown('#lockVeil [data-act="unlock"]'); await unlock(); await page.locator('#nav [data-view="agents"]').click(); await shown('#wsChat');
}
before(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-gpt-'))); ai = fakeOpenAI(); ai.on[RESPONSES] = () => sse([say('Hel'), say('lo'), DONE]); srv = await serveOpenAI(ai);
  up = await mockServer(() => ({ body: { data: [{ id: 'llama-3.3-70b-versatile' }] } }));
  env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19576', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1', INFINITYKEYS_TEST_OPENAI: srv.url };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  execFileSync(process.execPath, ['--input-type=module', '-e', "import { Vault } from './src/core/vault.js'; import { hashPasscode } from './src/core/remoteui.js'; new Vault().init().updateSettings({ security: { appPass: hashPasscode('test-pass-1') } });"], { env, cwd: root });
  await launch();
});
after(async () => { await app?.close().catch(() => {}); await srv?.close(); await up?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('cancelling, or not approving, adds nothing and leaves both ways to start', async () => {
  await pass();
  await shown(`#wsLog ${connect}`); await shown('#wsLog [data-act="add"]'); assert.match(await text('#wsLog'), /No API key needed/);
  ai.browse = false; await page.locator(`#wsLog ${connect}`).click(); await until(async () => /Finish signing in in your browser/.test(await text('#wsLog')), 'it says where to go on');
  await page.locator('#wsLog [data-ws="gptCancel"]').click(); await shown(`#wsLog ${connect}`); assert.deepEqual(await accounts(), []);
  ai.browse = () => ({ error: 'access_denied' }); await page.locator(`#wsLog ${connect}`).click(); await until(async () => /not approved/.test(await page.locator('body').innerText()), 'the refusal is explained');
  await shown(`#wsLog ${connect}`); await shown('#wsLog [data-act="add"]'); assert.deepEqual(await accounts(), []); ai.browse = undefined;
});

test('locking while signing in adds no account', async () => {
  await pass();
  ai.browse = false; await page.locator(`#wsLog ${connect}`).click(); await until(async () => (await state()).chatgpt.connecting, 'waiting');
  await call('lock:now'); await until(async () => !await page.locator('#wsLog').count(), 'locked'); await unlock();
  await page.locator('#nav [data-view="agents"]').click(); await shown(`#wsLog ${connect}`); assert.deepEqual((await state()).chatgpt, { accounts: [], connecting: false }); ai.browse = undefined;
});

test('with no key at all: continue with ChatGPT, one welcome, then an answer from the plan', async () => {
  await pass();
  ai.on[MODELS] = async () => { await wait(500); return { json: { models: [{ slug: 'gpt-b', display_name: 'GPT B', visibility: 'list' }, { slug: 'gpt-a', display_name: 'GPT A', visibility: 'list' }] } }; };   // OpenAI is slow, and the app refreshes meanwhile
  await page.locator('#wsPick').click(); await page.locator(`#wsPicker ${connect}`).click(); const hello = page.locator('dialog[open]'); await hello.waitFor();
  assert.match(await hello.innerText(), /You’re using your ChatGPT plan/); assert.match(await hello.innerText(), /manage usage in ChatGPT settings/); assert.equal(await hello.locator('button').count(), 1);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' })); await wait(150);
  await hello.locator('button').click(); await until(async () => !await page.locator('#wsText').isDisabled(), 'ready without a key'); delete ai.on[MODELS];
  await page.keyboard.press('Escape'); assert.match(await text('#wsPick'), /gpt-b/); assert.match(await text('#wsBar'), /Using ChatGPT plan/); assert.doesNotMatch(await text('#wsBar'), /Free models only/);
  await page.locator('#wsBar [data-open]').click(); await until(async () => (await app.evaluate(() => globalThis.opened)).length === 1, 'opens'); assert.deepEqual(await app.evaluate(() => globalThis.opened), ['https://chatgpt.com/settings/usage']);
  await ask('hi'); await idle(); const a = await last(); assert.match(a, /Hello/); assert.match(a, /gpt-b/); assert.match(a, /ChatGPT plan/); assert.match(a, /15 tokens/); assert.doesNotMatch(a, /Free|\$|Price unknown/);
  assert.doesNotMatch(await page.content(), /fake-access|fake-refresh|oaiapp_|urn:uuid/); assert.deepEqual(await app.evaluate(() => globalThis.outside), []);
});

test('after a restart it is still connected, with no second welcome', async () => {
  await pass();
  await app.close(); await launch(); await until(async () => /gpt-b/.test(await text('#wsPick')), 'still picked'); assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.locator('.ws-resume').first().click(); await ask('again'); await idle(); assert.match(await last(), /Hello/);
});

test('Home and Usage know about it', async () => {
  await pass();
  await page.locator('#nav [data-view="home"]').click(); await until(async () => /Ready/.test(await text('#homeAgentStatus')), 'ready with no key and no welcome mat');
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.goto = 'spend'; document.querySelector('#main').append(b); b.click(); });
  await until(async () => /ChatGPT plan/.test(await text('main')), 'the plan is a line of its own'); const row = await page.locator('main tr', { hasText: 'ChatGPT plan' }).first().innerText(); assert.doesNotMatch(row, /\$|unpriced/); assert.doesNotMatch(await text('main'), /chatgpt-plan/);
  await shown('main [data-open="https://chatgpt.com/settings/usage"]'); await page.locator('#nav [data-view="agents"]').click();
});

test('a reached limit points to ChatGPT, and offers no paid models', async () => {
  await pass();
  ai.on[RESPONSES] = () => ({ status: 429, json: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }); await ask('more'); await idle();
  const box = page.locator('.ws-error').last(); assert.match(await box.innerText(), /Usage limit reached/); assert.match(await box.locator('.btn.primary').innerText(), /Manage usage/);
  assert.equal(await box.locator('[data-ws="paid"]').count(), 0); assert.equal((await box.innerText()).match(/Usage limit reached/g).length, 1); ai.on[RESPONSES] = () => sse([say('Hello'), DONE]);
});

test('by keyboard: open the list, connect a second account, choose a model, and land back on the button', async () => {
  await pass();
  await call('keys:add', { name: 'Groq main', provider: 'groq', model: 'llama-3.3-70b-versatile', addToChain: true, secret: 'fake-groq-0000000000000000', baseUrl: up.url, check: { method: 'GET', url: up.url + '/models', auth: 'bearer' } });
  await page.locator('#nav [data-view="agents"]').click(); await until(async () => (await state()).models.length === 1, 'the key is there');
  await page.focus('#wsPick'); await page.keyboard.press('Enter'); await shown('#wsPicker [data-ws="gptModel"]'); assert.deepEqual(await page.locator('#wsPicker [data-ws="gptModel"] b').allInnerTexts(), ['gpt-b', 'gpt-a']);
  await until(() => page.evaluate(() => document.activeElement.getAttribute('aria-pressed') === 'true'), 'the list opens on the model in use');
  const heads = await page.locator('#wsPicker h4').allInnerTexts(); assert.ok(heads.indexOf('Your ChatGPT plan') < heads.indexOf('Models in your Universal Key')); assert.doesNotMatch(await page.locator('#wsPicker [data-ws="gptModel"]').first().innerText(), /Free|\$|Price/);
  await page.keyboard.press('Escape'); await tab('tools'); const panel = page.locator('#wsChatgpt'); await panel.waitFor();
  Object.assign(ai, { subject: 'user-2', email: 'b@example.com' }); ai.on[MODELS] = () => ({ json: { models: [{ slug: 'gpt-c', display_name: 'GPT C', visibility: 'list' }] } });
  await panel.locator(connect).focus(); await page.keyboard.press('Enter'); await shown('dialog[open]'); await page.keyboard.press('Enter');
  await until(async () => (await accounts()).length === 2, 'both are listed'); assert.match(await panel.innerText(), /a@example\.com/); assert.match(await panel.innerText(), /b@example\.com/);
  await tab('chat'); await page.focus('#wsPick'); await page.keyboard.press('Enter'); await until(async () => (await page.locator('#wsPicker [data-ws="gptModel"] b').allInnerTexts()).join() === 'gpt-c', 'the other account has its own list');
  await page.locator('#wsPicker [data-ws="gptModel"]').focus(); await page.keyboard.press('Enter'); assert.equal(await page.evaluate(() => document.activeElement.id), 'wsPick'); assert.match(await text('#wsPick'), /gpt-c/);
});

test('switching back reloads the models; signing one out leaves the other; a signed-out one can be removed', async () => {
  await pass();
  delete ai.on[MODELS]; await tab('tools'); const row = m => page.locator('#wsChatgpt .ws-perm', { hasText: m });
  await row('a@example.com').locator('[data-ws="gptUse"]').click(); await until(async () => (await accounts()).find(a => a.active).email === 'a@example.com', 'switched');
  await tab('chat'); await until(async () => /gpt-b/.test(await text('#wsPick')), 'the pick is a model this account has');
  await tab('tools'); ai.forget(); ai.on[REVOKE] = () => ({ status: 500 }); await row('b@example.com').locator('[data-ws="gptOut"]').click();
  await until(async () => /OpenAI didn’t confirm it/.test(await page.locator('body').innerText()), 'an unconfirmed sign-out says so'); delete ai.on[REVOKE];
  assert.deepEqual((await accounts()).map(a => a.state), ['connected', 'out']); await row('b@example.com').locator('[data-ws="gptRemove"]').click(); await until(async () => (await accounts()).length === 1, 'gone from the list');
  await tab('chat'); await ask('still here?'); await idle(); assert.match(await last(), /Hello/);
});

test('signing out the account in use never moves the chat to a key', async () => {
  await pass();
  await tab('tools'); await page.locator('#wsChatgpt [data-ws="gptOut"]').click(); await until(async () => (await accounts())[0].state === 'out', 'signed out'); await tab('chat');
  await until(async () => await page.locator('#wsText').isDisabled(), 'the message box waits'); assert.match(await text('#wsLog'), /Sign in to ChatGPT again/); assert.equal(await page.locator(`#wsLog ${connect}`).last().evaluate(b => getComputedStyle(b).backgroundImage), 'none', 'black or white, never the app’s own colour'); assert.match(await text('#wsPick'), /gpt-b/); assert.equal(up.seen.filter(s => s.method === 'POST').length, 0);
  Object.assign(ai, { subject: 'user-1', email: 'a@example.com' }); await page.locator(`#wsLog ${connect}`).last().click(); await until(async () => !await page.locator('#wsText').isDisabled(), 'back'); assert.equal(await page.locator('dialog[open]').count(), 0, 'no second welcome'); await page.keyboard.press('Escape');
});

test('signing in from the chat switches it to a ChatGPT model; from Tools & Permissions it changes nothing', async () => {
  await pass(); const out = async () => { await tab('tools'); await page.locator('#wsChatgpt [data-ws="gptOut"]').click(); await until(async () => (await accounts())[0].state === 'out', 'signed out'); };
  const auto = async () => { await tab('chat'); await page.locator('#wsPick').click(); await page.locator('#wsPicker [data-mode="auto"]').click(); assert.match(await text('#wsPick'), /Auto/); };
  await out(); await auto(); await tab('tools'); await page.locator(`#wsChatgpt .ws-perm ${connect}`).click(); await until(async () => (await accounts())[0].state === 'connected', 'connected'); await wait(300);
  await tab('chat'); assert.match(await text('#wsPick'), /Auto/, 'managing accounts is not choosing a model');
  await out(); await auto(); await page.locator('#wsPick').click(); await page.locator(`#wsPicker ${connect}`).click(); await until(async () => /gpt-b/.test(await text('#wsPick')), 'the chat uses the plan they just signed in to');
  await page.keyboard.press('Escape'); const before = up.seen.length; await ask('straight away'); await idle(); assert.match(await last(), /ChatGPT plan/); assert.equal(up.seen.length, before, 'no key was asked');
});

test('nothing is cut off in any language, theme or size', async () => {
  await pass();
  const cut = () => page.evaluate(() => { const m = document.querySelector('#main'), bad = [...document.querySelectorAll('#wsBar *, #wsPicker *, #wsChatgpt *, .ws-empty *, .ws-error *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && !e.closest('svg') && !e.closest('.sr-only') && (r.right > innerWidth + 1 || r.left < -1 || (getComputedStyle(e).overflowX === 'hidden' && getComputedStyle(e).textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 1)); }); return [...bad.map(e => e.className + ' ' + e.textContent.slice(0, 40)), ...(m.scrollWidth > m.clientWidth + 1 ? ['page scrolls sideways'] : [])]; });
  for (const locale of ['en', 'fr-CA', 'es']) {
    await page.setViewportSize({ width: 1280, height: 840 }); await page.evaluate(() => document.querySelector('[data-view="settings"]').click()); await shown('#desktopLanguage'); await page.selectOption('#desktopLanguage', locale); await page.locator('#nav [data-view="agents"]').click(); await tab('chat'); await shown('#wsChat');
    for (const theme of ['light', 'dark']) for (const [w, h] of [[1280, 840], [400, 600]]) {
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme); await page.setViewportSize({ width: w, height: h }); await tab('chat'); await wait(120); assert.deepEqual(await cut(), [], `${locale} ${theme} ${w} chat`);
      await page.locator('#wsPick').click(); await shown('#wsPicker [data-ws="gptModel"]'); assert.deepEqual(await cut(), [], `${locale} ${theme} ${w} picker`); await page.keyboard.press('Escape');
      await tab('tools'); await shown('#wsChatgpt'); assert.deepEqual(await cut(), [], `${locale} ${theme} ${w} tools`);
      if (locale !== 'en') assert.doesNotMatch(await text('#wsChatgpt'), /Sign out|Your ChatGPT plan|Use the models/);
    }
  }
  await page.setViewportSize({ width: 1280, height: 840 }); await page.evaluate(() => document.querySelector('[data-view="settings"]').click()); await shown('#desktopLanguage'); await page.selectOption('#desktopLanguage', 'en'); await page.locator('#nav [data-view="agents"]').click(); await tab('chat'); await shown('#wsChat');
});

test('the button can be read, and stands out, in every theme', async () => {
  await pass();
  const boot = fs.readFileSync(path.join(root, 'src/renderer/theme-boot.js'), 'utf8'), themes = [...boot.match(/THEMES = \[(.*?)\]/)[1].matchAll(/'([\w-]+)'/g)].map(m => m[1]).filter(t => t !== 'system'); assert.ok(themes.length > 10);
  await tab('tools'); await shown('#wsChatgpt');
  const bad = await page.evaluate(async themes => {
    const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; }, ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
    const h = document.documentElement, was = h.dataset.theme, out = [], b = document.createElement('button'); b.className = 'btn ws-gpt'; b.style.transition = 'none'; b.textContent = 'x'; document.querySelector('#wsChatgpt').append(b);
    for (const t of themes) { h.dataset.theme = t; await new Promise(r => setTimeout(r, 30)); const s = getComputedStyle(b), page = getComputedStyle(document.body).getPropertyValue('--hi').trim(), probe = document.createElement('i'); probe.style.color = page; document.body.append(probe); const ink = getComputedStyle(probe).color; probe.remove();
      if (ratio(s.color, s.backgroundColor) < 4.5 || s.backgroundImage !== 'none') out.push(`${t}: text`); if (ratio(s.backgroundColor, ink) > 4) out.push(`${t}: fades into the page`); }   // the button matches the page's own ink: dark on light pages, light on dark ones
    b.remove(); h.dataset.theme = was; return out;
  }, themes);
  assert.deepEqual(bad, []); await tab('chat');
});

test('switching profile while signing in adds no account to either', async () => {
  await pass();
  await tab('tools'); await shown('#wsChatgpt'); ai.browse = false; const was = await accounts(); await page.locator(`#wsChatgpt ${connect}`).click(); await until(async () => (await state()).chatgpt.connecting, 'waiting');
  await call('profiles:create', { name: 'Other' }); const list = await call('profiles:list'), other = list.profiles.find(p => p.name === 'Other').id, mine = list.profiles.find(p => p.name !== 'Other').id;
  await call('profiles:switch', other); await unlock(false); assert.deepEqual((await state()).chatgpt, { accounts: [], connecting: false });
  await call('profiles:switch', mine); await unlock(); assert.deepEqual(await accounts(), was); ai.browse = undefined;
});

test('Remove all tells OpenAI and leaves no account', async () => {
  await pass();
  ai.forget(); await assert.rejects(call('data:removeAll', { confirm: 'nope' })); assert.equal(ai.count(REVOKE), 0, 'a mistyped phrase signs nobody out');
  await call('data:removeAll', { confirm: 'REMOVE ALL', keepSafetyCopy: false }); assert.equal(ai.count(REVOKE), 1); assert.deepEqual(await accounts(), []); assert.deepEqual(errors, []);
});
