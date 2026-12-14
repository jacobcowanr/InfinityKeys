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

test('clean hidden desktop sends a pinned test and confirms a separate client reply', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-onboarding-'));
  const provider = http.createServer((req, res) => {
    req.resume(); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ model: 'fixture-model', choices: [{ message: { role: 'assistant', content: 'ready' } }], usage: { prompt_tokens: 8, completion_tokens: 1 } })); });
  });
  await new Promise(r => provider.listen(0, '127.0.0.1', r));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19372', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `import {Vault} from './src/core/vault.js'; const v=new Vault().init(); const k=v.addKey({provider:'custom',name:'Fixture',secret:'fixture-key',baseUrl:'http://127.0.0.1:${provider.address().port}/v1'}); v.setStatus(k.id,{state:'valid'});`], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [root], env });
    const page = await app.firstWindow(); page.setDefaultTimeout(10000);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.isVisible())), false);
    await page.locator('#nav [data-view="agents"]').click();
    const added = await page.evaluate(async base => window.ik.call('keys:add', { name: 'Added through onboarding', provider: 'custom', secret: 'fixture-new-key', baseUrl: base, check: { method: 'GET', url: base + '/models', auth: 'bearer' } }), `http://127.0.0.1:${provider.address().port}/v1`);
    const deadline = Date.now() + 10000;
    let checked = false;
    while (Date.now() < deadline) {
      const data = await page.evaluate(() => window.ik.call('state:get'));
      checked = data.keys.some(k => k.id === added.id && k.status?.state === 'valid');
      if (checked) break;
      await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(checked, 'adding a provider automatically checks it');
    const id = added.id;
    await page.locator(`#agentTestKey option[value="${id}"]`).waitFor({ state: 'attached' });
    await page.locator('#agentTestKey').selectOption(id);
    await page.locator('#agentTestModel').fill('fixture-model');
    await page.locator('[data-act="agentTestPrompt"]').click();
    await page.getByRole('status').filter({ hasText: 'Reply: ready' }).waitFor();
    await page.locator('#agentsPanel [data-client="opencode"]').click();
    await page.locator('#agentConnected').waitFor();
    const config = JSON.parse(await page.locator('#modal .codebox').textContent());
    const base = config.provider.infinitykeys.options.baseURL;
    const result = base;
    // Use the fixture vault's generated universal key only inside this isolated test process.
    const key = execFileSync(process.execPath, ['--input-type=module', '-e', `import {Vault} from './src/core/vault.js'; process.stdout.write(new Vault().getSettings().universalKey);`], { env, cwd: root, encoding: 'utf8' });
    const response = await fetch(result + '/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'fixture-model', messages: [{ role: 'user', content: 'fixture' }] }) });
    assert.equal(response.status, 200); await response.text();
    await page.locator('#agentConnected').filter({ hasText: /^Connected$/ }).waitFor();
    await app.close(); app = null;
    app = await _electron.launch({ executablePath: require('electron'), args: [root], env });
    const restartedPage = await app.firstWindow(); restartedPage.setDefaultTimeout(10000);
    await restartedPage.locator('#nav [data-view="agents"]').click();
    const saved = restartedPage.locator('#agentsPanel details').filter({ hasText: 'Saved agent setups' });
    await saved.locator('summary').click();
    await saved.locator('[data-act="agentDisconnect"]').click();
    const revoked = await fetch(result + '/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(revoked.status, 403, 'the saved setup is revoked through the UI after restart');

  } finally { if (app) await app.close(); await new Promise(r => provider.close(r)); }
});
