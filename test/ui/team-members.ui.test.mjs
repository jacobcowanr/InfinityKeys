// Real window, throwaway vault, fake local provider: connecting agents in Team Members, their limits and revoking them.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-team-'));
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


test('an agent is connected, limited, used and revoked in Team Members, and people keep working as before', { timeout: 120000 }, () =>
  open(19566, "add('Alpha', 'fast-model'); add('Beta', 'fast-model'); v.createScopedKey({ label: 'Old script' });", async ({ page, app, asked, until }) => {
    await nav(page, 'team'); await page.locator('#mbTool').waitFor();
    const held = () => app.evaluate(({ clipboard }) => clipboard.readText());
    const send = key => fetch('http://127.0.0.1:19566/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }) });
    assert.equal(await page.locator('#mbTool option').count(), 11);
    assert.match(await page.locator('.member-note').textContent(), /MCP tools/);
    // Keys made by hand are members too.
    const old = page.locator('.member-card', { hasText: 'Old script' }); await old.waitFor(); assert.match(await old.textContent(), /Waiting for the first request/);

    await page.selectOption('#mbTool', 'crewai'); assert.match(await page.locator('#mbNeeds').textContent(), /Python 3\.10 to 3\.13/);
    await page.fill('#mbName', 'Research crew'); await page.locator('[data-act="memberConnect"]').click();
    const card = page.locator('.member-card', { hasText: 'Research crew' }), act = a => card.locator(`[data-act="${a}"]`);
    await act('wfCopy').waitFor(); assert.match(await card.locator('.wf-said').textContent(), /accepts this key/);
    assert.match(await card.textContent(), /CrewAI · Agent framework/); assert.match(await card.textContent(), /Alpha/, 'the key it can use now');
    await act('wfCopy').click(); await act('wfReplace').waitFor();
    const key = /INFINITYKEYS_CREWAI_KEY=(ik-\S+)/.exec(await held())[1];
    assert.ok(!(await page.content()).includes(key), 'the key never reaches the page');
    assert.deepEqual(asked, [], 'connecting and checking sends nothing to a provider');

    await page.fill('#mbName', 'half typed');
    assert.equal((await send(key)).status, 200); await act('wfCheck').click();
    await until(async () => (await card.getAttribute('data-state')) === 'used', 'the use is shown');
    assert.match(await card.locator('.member-facts').textContent(), /Requests this month\s*1.*typical/s);
    assert.equal(await page.inputValue('#mbName'), 'half typed', 'reloading the list keeps the form');

    // Limits: cancel changes nothing, save applies to the next request.
    const dialog = page.locator('dialog.limits-dialog[open]');
    await act('memberLimits').click(); await dialog.locator('#mlModels').fill('other-model'); await dialog.locator('[value="cancel"]').click(); await dialog.waitFor({ state: 'detached' });
    assert.equal((await send(key)).status, 200);
    await act('memberLimits').click(); assert.equal(await dialog.locator('#mlModels').inputValue(), ''); await dialog.locator('#mlModels').fill('other-model'); await dialog.locator('[value="ok"]').click();
    await until(async () => /No saved key fits these limits/.test(await card.textContent()), 'the card shows that nothing fits');
    assert.ok((await send(key)).status >= 400); await act('wfCheck').click();
    await until(async () => (await card.getAttribute('data-state')) === 'failing', 'the refusal is shown'); assert.match(await card.locator('.wf-state').textContent(), /limits/);

    await act('wfRevoke').click(); await page.locator('dialog.pass-dialog[open] button').last().click();
    await until(async () => !(await page.locator('#memberRevoked').isHidden()), 'it moves to the revoked keys');
    assert.equal(await page.locator('#memberAgents .member-card', { hasText: 'Research crew' }).count(), 0); assert.equal((await send(key)).status, 401);
    assert.equal(await page.locator('#memberRevoked .member-card button').count(), 0, 'nothing to press on a revoked key');

    // People: created, limited and revoked the way they were before.
    await page.fill('#tmName', 'Sam'); await page.locator('[data-act="teamCreate"]').click(); await page.locator('[data-act="mintDone"]').click();
    const row = page.locator('#teamList tr', { hasText: 'Sam' }); await row.waitFor(); await row.locator('[data-act="memberLimits"]').click();
    await dialog.locator('#mlBudget').fill('5'); await dialog.locator('[value="ok"]').click(); await until(async () => /\$5\.00/.test(await row.textContent()), 'the new budget shows');
    await row.locator('[data-act="revokeMember"]').click(); await page.locator('dialog.pass-dialog[open] button').last().click(); await until(async () => /revoked/.test(await row.textContent()), 'revoked');

    // Researched platforms are only information.
    await page.locator('#memberPlatforms > summary').click(); assert.equal(await page.locator('#memberPlatforms li').count(), 11);
    assert.equal(await page.locator('#memberPlatforms button').count(), 0); assert.match(await page.locator('#memberPlatforms').textContent(), /None is supported or endorsed/);
    assert.ok(asked.length <= 3);
  }));
