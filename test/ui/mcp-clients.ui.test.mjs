// Real window, throwaway vault: model gateways and MCP both show code only in a client-specific dialog.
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

test('Agent setup and MCP show client-specific snippets only in dialogs', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-mcp-clients-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19296', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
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
    // Sidebar places Agents & MCP right under Universal Key and merges Usage + Activity towards the bottom.
    const navOrder = await page.locator('#nav button[data-view]').evaluateAll(els => els.map(e => e.dataset.view));
    assert.equal(navOrder.indexOf('agents'), navOrder.indexOf('universal') + 1);
    assert.ok(!navOrder.includes('spend'), 'Usage is merged into Activity, not a separate sidebar item');
    assert.ok(navOrder.indexOf('activity') > navOrder.indexOf('providers'));

    await page.locator('#nav [data-view="agents"]').click();
    await page.locator('#mcpClientSelect').waitFor();
    assert.equal(await page.locator('#mcpPanel .codebox').count(), 0, 'MCP code stays in the popup, not dumped on the page');
    assert.equal(await page.locator('#agentsPanel .codebox, #guidedConnect code').count(), 0, 'gateway setup is absent until a selection');
    assert.equal(await page.locator('#agentClientSelect').inputValue(), '');
    assert.equal(await page.locator('#mcpClientSelect').inputValue(), '');
    assert.equal(await page.locator('#modal .codebox').count(), 0);
    await page.locator('#agentsPanel [data-act="agentPick"][data-client="hermes"]').click();
    const hermes = page.getByRole('dialog', { name: 'Hermes Agent · Agent setup' });
    assert.match(await hermes.locator('.codebox').textContent(), /hermes chat.+127\.0\.0\.1:19296\/v1/);
    assert.match(await hermes.locator('.codebox').textContent(), /…/);
    assert.equal(await hermes.getByRole('button', { name: 'Copy setup' }).count(), 1);
    await hermes.getByRole('button', { name: 'Close' }).click();
    await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    for (let i = 0; i < 2; i++) {
      await page.selectOption('#agentClientSelect', 'opencode');
      const oc = page.getByRole('dialog', { name: 'OpenCode · Agent setup' });
      assert.match(await oc.locator('.codebox').textContent(), /"baseURL".+127\.0\.0\.1/);
      await oc.getByRole('button', { name: 'Close' }).click();
      await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    }

    for (const label of ['Codex CLI', 'OpenCode', 'Gemini CLI', 'Grok Build', 'DeepSeek Harness', 'Antigravity', 'ZCode']) {
      await page.locator('#mcpPanel .mcp-client-btn', { hasText: label }).first().waitFor();
    }
    const checkPopup = async (id, pattern) => {
      await page.locator(`#mcpPanel [data-act="mcpPick"][data-client="${id}"]`).click();
      await page.locator('#modal .codebox').waitFor({ state: 'visible' });
      assert.match(await page.locator('#modal .codebox').textContent(), pattern);
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    };
    // Codex and Grok Build share the TOML shape; OpenCode and ZCode carry their own keys.
    await checkPopup('codexToml', /\[mcp_servers\.infinitykeys\]/);
    await checkPopup('grokToml', /\[mcp_servers\.infinitykeys\]/);
    await checkPopup('opencode', /"type": "local"/);
    await checkPopup('zcode', /"servers"/);
    // Selecting from the dropdown also opens the MCP popup.
    await page.selectOption('#mcpClientSelect', 'json');
    await page.locator('#modal .codebox').waitFor({ state: 'visible' });
    assert.match(await page.locator('#modal .codebox').textContent(), /mcpServers/);
    await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
    // Clients without a native snippet are named honestly, with the gateway fallback.
    await page.locator('#mcpPanel', { hasText: 'OpenMouseBot' }).waitFor();
    await page.locator('#mcpPanel', { hasText: 'OpenWhispr' }).waitFor();
    // Grok chat / Grok Bot connector forms need a public HTTPS MCP URL; the panel says so instead
    // of implying the local stdio server could be pasted there.
    await page.locator('#mcpPanel', { hasText: 'public HTTPS MCP URL' }).waitFor();

    // Activity houses Usage, Keys Audit, Agent Monitor and Diagnostics under one sidebar tab.
    await page.locator('#nav [data-view="activity"]').click();
    for (const tab of ['spend', 'audit', 'monitor', 'diagnostics']) {
      await page.locator(`.subtabs [data-goto="${tab}"]`).waitFor();
    }
    await page.locator('.subtabs [data-goto="spend"]').click();
    await page.getByRole('heading', { name: 'Usage', exact: true }).waitFor();
    assert.equal(await page.locator('#nav [data-view="activity"]').getAttribute('aria-current'), 'page');

    // Until a newer version is confirmed, the sidebar offers a neutral manual check.
    const updates = page.locator('.nav-bottom #navUpdateBtn');
    await updates.waitFor({ state: 'visible' });
    assert.equal(await updates.getAttribute('aria-label'), 'Check for updates');
    assert.equal(await updates.evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.doesNotMatch(await updates.getAttribute('class'), /upd-(?:glow|avail)/);
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
