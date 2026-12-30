// Agent Workspace, in a real hidden window: a throwaway vault, fake keys and one mock provider on this computer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { mockServer } from '../helpers.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { _electron } = createRequire(import.meta.url)('playwright-core');
const electron = createRequire(import.meta.url)('electron');

let app, page, dir, up, project;
const errors = [], wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, what, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await fn()) return; await wait(40); } assert.fail(what); };
const sse = (...parts) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...parts.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`), `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\n`, 'data: [DONE]\n\n'] });
const tool = (name, args) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name, arguments: JSON.stringify(args) } }] } }] })}\n\n`, 'data: [DONE]\n\n'] });
function reply(req, raw) {
  if (req.method === 'GET') return { body: { data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'second-model' }] } };
  const b = JSON.parse(raw), last = b.messages.at(-1), said = String(b.messages.filter(m => m.role === 'user').at(-1)?.content || '');
  if (last.role === 'tool') return sse(`The file says: ${last.content}`);
  if (/slow/.test(said)) return sse(...Array.from({ length: 1500 }, (_, i) => `w${i} `));
  if (/use a tool/.test(said)) return tool('read_file', { path: 'notes.md' });
  if (/local down/.test(said) && b.model === 'local-model') return { status: 500, body: { error: 'x' } };
  if (/fail first/.test(said) && b.model.startsWith('llama')) return { status: 500, body: { error: 'x' } };
  if (/html/.test(said)) return sse('<img src=x onerror="window.pwned=1"> **bold**\n\n```js\nlet a = 1;\n```');
  return sse('Hel', `lo ${b.messages.filter(m => m.role === 'user').length}`);
}
const tab = name => page.locator(`[role="tab"][data-tab="${name}"]`).click();
const ask = async text => { await page.fill('#wsText', text); await page.press('#wsText', 'Enter'); };
const idle = () => until(async () => await page.locator('#wsSend').count() && !await page.locator('.ws-msg.live').count(), 'the answer finishes');
const lastAnswer = () => page.locator('.ws-msg.assistant').last().innerText();
const state = () => page.evaluate(() => window.ik.call('agentws:state'));

before(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ws-'))); project = path.join(dir, 'project'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'notes.md'), 'hello from the file');
  up = await mockServer(reply);
  const env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19573', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1',
    INFINITYKEYS_PICK_FOLDER: project, INFINITYKEYS_PICK_FILES: JSON.stringify([path.join(project, 'notes.md')]) };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  execFileSync(process.execPath, ['--input-type=module', '-e', "import { Vault } from './src/core/vault.js'; new Vault().init();"], { env, cwd: root });
  app = await _electron.launch({ executablePath: electron, args: [process.env.IK_UI_APP_ROOT || root], env });
  // No test may reach a real provider: anything that isn't this computer is refused, and recorded.
  await app.evaluate(() => { const real = globalThis.fetch; globalThis.outside = []; globalThis.fetch = (url, opts) => { const to = String(url?.url || url); if (/^http:\/\/127\.0\.0\.1[:/]/.test(to)) return real(url, opts); globalThis.outside.push(to); return Promise.reject(new Error('refused by the test')); }; });
  // A hidden window on a CI machine draws about once a second, and a click waits for two drawings.
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
  // A small screen clamps the window, which folds the conversation list away. Lay out at the default size.
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.locator('.home-agent [data-workspace="chat"]').click();
});
after(async () => { await app?.close().catch(() => {}); await up?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a new user is led to add a key, then gets an answer with nothing else to set up', async () => {
  assert.equal(await page.locator('h1').innerText(), 'Agent Workspace'); assert.equal(await page.locator('#nav [data-view="agents"]').innerText(), 'Agent Workspace');
  await page.locator('#wsLog [data-act="add"]').waitFor(); assert.equal(await page.locator('#wsText').isDisabled(), true);
  await page.evaluate(async url => {
    const keys = [['Groq main', 'groq', 'llama-3.3-70b-versatile'], ['Router', 'openrouter', 'openrouter/free'], ['Paid', 'openai', 'gpt-4o']];
    // The key check goes to the mock too: without `check` it asks the real provider, which refuses the fake key.
    for (const [name, provider, model] of keys) await window.ik.call('keys:add', { name, provider, model, addToChain: true, secret: `fake-${provider}-0000000000000000`, baseUrl: url, check: { method: 'GET', url: url + '/models', auth: 'bearer' } });
  }, up.url); await page.locator('#nav [data-view="agents"]').click();
  await until(async () => !await page.locator('#wsText').isDisabled(), 'the message box opens once there is a key');
  await ask('What is 2+2?'); await idle();
  assert.match(await lastAnswer(), /Hello 1/); assert.match(await lastAnswer(), /llama-3\.3-70b-versatile/); assert.match(await lastAnswer(), /Groq main/); assert.match(await lastAnswer(), /10 tokens/);
  assert.equal(await page.inputValue('#wsText'), ''); assert.equal(await page.locator('.ws-chat-item').count(), 1);
  assert.doesNotMatch(await page.content(), /ik-[\w-]{20}|fake-groq/);
  assert.deepEqual(await app.evaluate(() => globalThis.outside), [], 'no request leaves this computer');
});

test('the conversation goes on, and a fallback is named', async () => {
  await ask('again'); await idle(); assert.match(await lastAnswer(), /Hello 2/);
  await ask('fail first'); await idle(); assert.match(await lastAnswer(), /openrouter\/free/); assert.match(await lastAnswer(), /Backup/i);
});

test('streams live and stops on request, keeping what arrived', async () => {
  await ask('slow please'); await until(async () => /w3 /.test(await page.locator('.ws-msg.live').innerText().catch(() => '')), 'text shows while it arrives');
  await page.fill('#wsText', 'my next message'); await page.locator('#wsStop').click(); await idle();
  const a = await lastAnswer(); assert.match(a, /w3 /); assert.match(a, /Stopped/); assert.doesNotMatch(a, /w1499/); assert.equal(await page.inputValue('#wsText'), 'my next message', 'typing is not lost');
});

test('what a model writes is text, never page content', async () => {
  await page.fill('#wsText', ''); await ask('html'); await idle();
  assert.equal(await page.locator('#wsLog img[src="x"]').count(), 0); assert.equal(await page.evaluate(() => window.pwned), undefined); assert.equal(await page.locator('.ws-msg.assistant strong').last().innerText(), 'bold');
});

test('picker: five goals, models from the Universal Key, paid ones closed until allowed', async () => {
  await page.locator('#wsPick').click(); assert.deepEqual((await page.locator('#wsPicker [data-ws="goal"] b').allInnerTexts()), ['Auto', 'Balanced', 'Best', 'Fastest', 'Cheapest']);
  assert.equal(await page.locator('#wsPicker [data-ws="model"][data-model="gpt-4o"]').isDisabled(), true);
  assert.match(await page.locator('#wsPicker [data-model="gpt-4o"] .ws-price').innerText(), /\$[\d.]+ in · \$[\d.]+ out/); assert.match(await page.locator('#wsPicker').innerText(), /per 1 million tokens/);
  await page.locator('#wsPicker [data-ws="more"]').first().click(); await page.locator('#wsPicker [data-ws="model"][data-model="second-model"]').waitFor();
  await page.locator('#wsPicker [data-ws="less"]').click(); await page.locator('#wsPicker [data-ws="goal"][data-mode="fast"]').click(); assert.match(await page.locator('#wsPick').innerText(), /Fastest/);
  await ask('hi'); await idle(); assert.equal((await state()).pick.mode, 'fast');
  await page.locator('#wsPick').click(); await page.keyboard.press('Escape'); assert.equal(await page.locator('#wsPicker').count(), 0); assert.equal(await page.evaluate(() => document.activeElement.id), 'wsPick');
});

test('new chats center the composer, recent conversations reopen, and history keeps a draft', async () => {
  await page.locator('[data-ws="new"]').first().click();
  await page.locator('#wsChat.ws-start #wsRecent .ws-resume').first().waitFor();
  assert.ok(await page.locator('#wsHistory').isHidden());
  await page.fill('#wsText', 'Draft while browsing');
  await page.locator('#wsRecent [data-ws="side"]').press('Enter');
  await page.locator('#wsHistoryClose').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#wsText'), 'Draft while browsing');
  await page.fill('#wsText', '');
  await page.locator('.ws-resume').first().click();
  await page.locator('#wsHistory .ws-chat-item.on').waitFor();
  assert.ok(await page.locator('#wsRecent').isHidden());
});

test('files: a folder is chosen, every read is asked first, and No means no', async () => {
  await page.locator('[data-ws="new"]').first().click(); await page.locator('[data-ws="folder"]').first().click(); await until(async () => /project/.test(await page.locator('#wsBar').innerText()), 'the folder shows');
  const panel = page.locator('#wsProject');
  await panel.waitFor();
  const policy = (await state()).policy;
  assert.match(await panel.innerText(), /Ask every time/);
  await page.fill('#wsText', 'Draft in this project');
  await page.locator('#wsProjectClose').click();
  assert.ok(await panel.isHidden());
  assert.equal(await page.inputValue('#wsText'), 'Draft in this project');
  await page.locator('#wsProjectBtn').press('Enter');
  await panel.waitFor();
  assert.deepEqual((await state()).policy, policy);
  await ask('use a tool'); const card = page.locator('.ws-ask'); await card.waitFor(); assert.match(await card.innerText(), /notes\.md/);
  await page.setViewportSize({ width: 400, height: 700 });
  await panel.waitFor({ state: 'hidden' });
  assert.ok(await card.isVisible());
  await page.locator('#wsProjectBtn').click();
  await panel.waitFor();
  await page.keyboard.press('Escape');
  await card.waitFor();
  await page.setViewportSize({ width: 1280, height: 840 });
  await card.locator('[data-answer="deny"]').click(); await idle(); assert.doesNotMatch(await lastAnswer(), /hello from the file/);
  await ask('use a tool'); await card.waitFor(); await card.locator('[data-answer="once"]').click(); await idle(); assert.match(await lastAnswer(), /hello from the file/); assert.match(await lastAnswer(), /Read 1 file/);
});

test('attachments are listed, can be removed, and go with the message', async () => {
  await page.locator('[data-ws="new"]').first().click(); await page.locator('[data-ws="attach"]').click(); await page.locator('.ws-file').waitFor();
  await page.locator('.ws-file button').click(); assert.equal(await page.locator('.ws-file').count(), 0);
  await page.locator('[data-ws="attach"]').click(); await page.locator('.ws-file').waitFor(); await ask('look'); await idle();
  assert.match(JSON.parse(up.seen.at(-1).body).messages.at(-1).content, /hello from the file/); assert.match(await page.locator('.ws-msg.user').last().innerText(), /notes\.md/);
});

test('history: open, rename and delete a conversation', async () => {
  const n = await page.locator('.ws-chat-item').count(); await page.locator('.ws-chat-item [data-ws="open"]').last().click(); await until(async () => /What is 2\+2/.test(await page.locator('#wsLog').innerText()), 'the old conversation opens');
  await page.locator('[data-ws="rename"]').click(); await page.fill('#askTxt', 'Sums'); await page.locator('.pass-dialog [value="ok"]').click(); await until(async () => /Sums/.test(await page.locator('#wsChats').innerText()), 'renamed');
  await page.locator('[data-ws="remove"]').click(); await page.locator('.pass-dialog [value="ok"]').click(); await until(async () => await page.locator('.ws-chat-item').count() === n - 1, 'deleted');
});

test('Tools & Permissions: safe defaults, MCP is here, and revoking the key stops the agent until it is reconnected', async () => {
  await tab('tools'); assert.deepEqual((await state()).policy, { read: 'ask', write: 'ask', run: 'off', network: 'off' });
  await page.locator('#mcpPanel').waitFor(); assert.equal(await page.locator('#secretMode').count(), 1); assert.equal(await page.locator('#agentServerControl').count(), 1);
  await page.selectOption('#wsPerm_write', 'off'); await until(async () => (await state()).policy.write === 'off', 'saved');
  await page.evaluate(async () => { const k = (await window.ik.call('scoped:list')).find(x => x.client === 'agent-workspace'); await window.ik.call('scoped:revoke', k.id); });
  await tab('chat'); await page.locator('[data-ws="reconnect"]').first().waitFor(); assert.equal(await page.locator('#wsText').isDisabled(), true);
});

test('Advanced: engines, the model catalog with its dates, and every external connection still here', async () => {
  await tab('advanced'); await page.locator('#wsEngines').waitFor(); assert.match(await page.locator('#wsEngines').innerText(), /InfinityKeys/); assert.match(await page.locator('#wsCatalog').innerText(), /Models\.dev/);
  for (const id of ['agentsPanel', 'workflowPanel', 'guidedConnect']) assert.equal(await page.locator('#' + id).count(), 1, id);
});

test('model prices can be searched beside the catalog', async () => {
  const list = page.locator('#wsPriceList'); await until(async () => await list.locator('li').count() > 0, 'models of the keys you have');
  await page.fill('#wsPrices', 'openrouter grok-4.3'); await until(async () => /\$1\.25 in · \$2\.50 out/.test(await list.innerText()), 'the exact list price');
  await page.fill('#wsPrices', 'zzzz'); await until(async () => /No models match/.test(await list.innerText()), 'nothing found');
});

test('a failed catalog refresh says so and keeps the saved copy', async () => {
  assert.equal(await app.evaluate(() => { globalThis.realFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('offline'); }; return String(globalThis.fetch).includes('offline'); }), true);   // nothing leaves this computer
  const count = async () => (await page.evaluate(() => window.ik.call('catalog:status'))).sources.map(x => [x.id, x.models]), was = await count();
  await page.locator('[data-ws="refreshCatalog"]').click(); await until(async () => /Still using the saved copy/.test(await page.locator('#wsCatalog').innerText()), 'the failure shows');
  await app.evaluate(() => { globalThis.fetch = globalThis.realFetch; });
  assert.deepEqual(await count(), was); assert.ok(was.every(([, n]) => n > 0));
});

test('Home opens the correct workspace tab and keeps a draft', async () => {
  await tab('chat');
  await page.evaluate(() => window.ik.call('agentws:reconnect'));
  await page.locator('#nav [data-view="agents"]').click();
  await page.fill('#wsText', 'Local draft');
  await page.locator('#nav [data-view="home"]').click();
  await page.locator('[data-workspace="advanced"]').click();
  await page.waitForSelector('#wsCatalog');
  await page.locator('#nav [data-view="home"]').click();
  await page.locator('.home-agent [data-workspace="chat"]').click();
  assert.equal(await page.inputValue('#wsText'), 'Local draft');
  await page.fill('#wsText', '');
});

test('no window size scrolls sideways or gets a second scrollbar, and the newest message stays in view', async () => {
  await page.evaluate(() => window.ik.call('agentws:reconnect')); await page.locator('#nav [data-view="agents"]').click(); await tab('chat'); await until(async () => !await page.locator('#wsText').isDisabled(), 'reconnected');
  for (const w of [1280, 700, 400]) { await page.setViewportSize({ width: w, height: 800 }); for (const t of ['chat', 'tools', 'advanced']) { await tab(t); await wait(150); assert.ok(await page.evaluate(() => { const m = document.querySelector('main'); return m.scrollWidth - m.clientWidth; }) <= 0, `${t} at ${w}`); assert.ok(await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight) <= 0, `${t} at ${w}: the page itself scrolls`); } }
});

test('Local / Uncensored: its own list in the picker, answers from it, and a failure never reaches another key', async () => {
  await page.setViewportSize({ width: 1280, height: 840 }); await tab('chat'); await page.locator('[data-ws="new"]').first().click();
  await page.locator('#wsPick').click(); assert.equal(await page.locator('#wsLocal').count(), 0, 'not shown until there is a local model'); await page.keyboard.press('Escape');
  await page.evaluate(async url => {
    await window.ik.call('keys:add', { name: 'My local', provider: 'custom', addToChain: false, secret: 'fake-local-0000000000000000', baseUrl: `${url}/v1`, check: { method: 'GET', url: url + '/models', auth: 'bearer' } });
    const { keys } = await window.ik.call('state:get'), k = keys.find(x => x.name === 'My local');
    await window.ik.call('routes:set', { alias: 'ik:uncensored', entries: [{ provider: 'custom', model: 'local-model', keyId: k.id }] });
  }, up.url);
  await page.locator('#nav [data-view="home"]').click(); await page.locator('#nav [data-view="agents"]').click();
  await page.locator('#wsPick').click(); await page.locator('#wsLocal').waitFor();
  assert.deepEqual((await page.locator('#wsLocal .ws-opt b').allInnerTexts()), ['Local / Uncensored', 'local-model']);
  await page.locator('#wsLocal .ws-opt').first().click(); assert.match(await page.locator('#wsPick').innerText(), /Local \/ Uncensored/);
  up.seen.length = 0; await ask('hello there'); await idle(); assert.match(await lastAnswer(), /My local/); assert.match(await lastAnswer(), /Free/);
  up.seen.length = 0; await ask('local down'); await idle(); assert.equal(await page.locator('.ws-msg.assistant').last().locator('.ws-error, [role="alert"], .warnline').count() > 0, true);
  assert.deepEqual([...new Set(up.seen.filter(r => r.method === 'POST').map(r => JSON.parse(r.body).model))], ['local-model']);
  assert.deepEqual(await app.evaluate(() => globalThis.outside.filter(u => /chat|messages|responses/.test(u))), []);
  await page.locator('#wsPick').click(); await page.locator('[data-ws="goal"][data-mode="auto"]').click();
});

test('locking stops the answer, empties the page and closes every door until it is unlocked', async () => {
  await page.setViewportSize({ width: 1280, height: 800 }); await wait(200); await tab('chat'); await page.locator('[data-ws="new"]').first().click(); await ask('slow secret plan'); await until(async () => /w3 /.test(await page.locator('.ws-msg.live').innerText().catch(() => '')), 'it is answering');
  await page.evaluate(() => window.ik.call('lock:now')); await until(async () => !await page.locator('#wsLog').count(), 'the page is gone');
  assert.doesNotMatch(await page.evaluate(() => document.body.innerHTML), /secret plan|w3 /);
  for (const c of [['agentws:state'], ['agentws:chats'], ['agentws:send', { text: 'x' }], ['agentws:policy', { read: 'allow' }], ['agentws:folder', null], ['catalog:refresh']]) await assert.rejects(page.evaluate(c => window.ik.call(...c), c), undefined, c[0]);
  const n = up.seen.length; await wait(300); assert.equal(up.seen.length, n, 'nothing more is asked of a provider');
  assert.deepEqual(errors, []);
});
