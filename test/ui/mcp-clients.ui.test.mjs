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
    await page.locator('#nav [data-view="vault"]').waitFor();
    // Local Models is reachable in Settings, not a duplicate sidebar item.
    const navOrder = await page.locator('#nav button[data-view]').evaluateAll(els => els.map(e => e.dataset.view));
    assert.deepEqual(navOrder, ['home', 'vault', 'agents', 'universal', 'agentkeys', 'leaks', 'activity', 'team']);
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('local-models:list');
      ipcMain.handle('local-models:list', () => ({
        ok: true, data: { models: [{ name: 'fixture/local:latest', capabilities: ['tools'], size: 256 }], truncated: false }
      }));
    });
    const universal = page.locator('#nav [data-view="universal"]');
    await universal.click();
    const localPanel = page.locator('#localModelsPanel');
    assert.equal(await localPanel.evaluate(el => el.open), false);
    assert.equal(await localPanel.locator('article').count(), 0);
    const before = await page.evaluate(async () => (await window.ik.call('state:get')).universals.map(u => u.chain));
    const settings = page.locator('.nav-bottom [data-view="settings"]');
    await settings.click();
    await page.getByRole('button', { name: 'Local Models', exact: true }).click();
    await page.getByRole('heading', { name: 'Universal Key', exact: true }).waitFor();
    assert.equal(await localPanel.evaluate(el => el.open), true);
    await localPanel.getByRole('heading', { name: 'fixture/local:latest', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(async () => (await window.ik.call('state:get')).universals.map(u => u.chain)), before);
    assert.equal(await page.locator('#nav [data-view="universal"]').getAttribute('aria-current'), 'page');
    await settings.click();
    await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
    assert.equal(await settings.getAttribute('aria-current'), 'page');
    const content = page.locator('#main');
    await content.evaluate(el => { el.scrollTop = 460; });
    assert.ok(await content.evaluate(el => el.scrollTop > 100));
    await page.locator('#nav [data-view="vault"]').click();
    assert.equal(await content.evaluate(el => el.scrollTop), 0, 'a different sidebar page starts at the top');
    const freeProviders = page.locator('.vault-tabs [data-goto="providers"]');
    await freeProviders.click();
    await page.getByRole('heading', { name: 'Free Providers', exact: true }).waitFor();
    await content.evaluate(el => { el.scrollTop = 460; });
    assert.ok(await content.evaluate(el => el.scrollTop > 100));
    await freeProviders.press('Enter');
    assert.equal(await content.evaluate(el => el.scrollTop), 0, 'choosing the current catalog tab with the keyboard resets too');

    await page.locator('#nav [data-view="agents"]').click(); await page.locator('[role="tab"][data-tab="tools"]').click();
    await page.locator('#mcpPanel [data-act="mcpPick"]').first().waitFor();
    await page.locator('[role="tab"][data-tab="advanced"]').click();
    const comparison = page.getByRole('region', { name: 'Connect an Agent routes AI requests. MCP adds tools.' });
    await comparison.waitFor();
    assert.match(await comparison.textContent(), /try a configured backup/);
    assert.match(await comparison.textContent(), /does not redirect the client’s AI requests/);
    assert.match(await comparison.textContent(), /Raw secret access is controlled separately/);
    assert.match(await comparison.textContent(), /either connection on its own/);
    await page.locator('[role="tab"][data-tab="tools"]').click();
    assert.equal(await page.getByRole('heading', { name: 'Connect via MCP', exact: true }).count(), 1);
    assert.equal(await page.locator('#mcpPanel .codebox').count(), 0, 'MCP code stays in the popup, not dumped on the page');
    // MCP is under Tools & Permissions, agent connections under Advanced: the same checks run on both.
    const icons = page.locator('.mcp-client-grid img');
    const iconsReady = async () => {   // Electron's production CSP rejects string evaluation in waitForFunction on some runners.
      const deadline = Date.now() + 5000; let loaded = false;
      do { loaded = await icons.evaluateAll(imgs => imgs.length > 0 && imgs.every(img => img.complete && img.naturalWidth > 0)); if (!loaded) await new Promise(resolve => setTimeout(resolve, 50)); } while (!loaded && Date.now() < deadline);
      assert.ok(loaded, 'bundled client logos loaded successfully');
      assert.equal(await page.locator('.mcp-client-grid button[data-client="opencode"] img').getAttribute('src'), 'assets/clients/opencode.png');
    };
    assert.equal(await page.locator('#mcpPanel .mcp-client-grid').count(), 1); await iconsReady();
    await page.locator('[role="tab"][data-tab="advanced"]').click();
    await page.locator('#agentsPanel .mcp-client-grid').waitFor(); await iconsReady();
    assert.equal(await page.locator('#agentsPanel .codebox, #guidedConnect code').count(), 0, 'gateway setup is absent until a selection');
    assert.equal(await page.locator('#agentClientSelect, #mcpClientSelect').count(), 0);
    assert.equal(await page.locator('#agentBase').count(), 0, 'one local address needs no selector');
    assert.equal(await page.locator('#modal .codebox').count(), 0);
    await page.locator('#agentsPanel [data-act="agentPick"][data-client="hermes"]').click();
    const hermes = page.getByRole('dialog', { name: 'Hermes Agent · Agent setup' });
    assert.match(await hermes.locator('.codebox').textContent(), /hermes chat --provider infinitykeys/);
    assert.match(await hermes.locator('.codebox').textContent(), /…/);
    assert.equal(await hermes.getByRole('button', { name: 'Copy setup' }).count(), 1);
    await hermes.getByRole('button', { name: 'Close' }).click();
    await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    for (let i = 0; i < 2; i++) {
      await page.locator('#agentsPanel [data-act="agentPick"][data-client="opencode"]').press('Enter');
      const oc = page.getByRole('dialog', { name: 'OpenCode · Agent setup' });
      assert.match(await oc.locator('.codebox').textContent(), /"baseURL".+127\.0\.0\.1/);
      await oc.getByRole('button', { name: 'Close' }).click();
      await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    }

    await page.locator('[role="tab"][data-tab="tools"]').click();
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
    await page.locator('[role="tab"][data-tab="advanced"]').click();
    const clawAgent = page.locator('#agentsPanel [data-act="agentPick"][data-client="openclaw"]');
    assert.equal(await clawAgent.locator('img').getAttribute('src'), 'assets/clients/openclaw.png');
    await clawAgent.click();
    const claw = page.getByRole('dialog', { name: 'OpenClaw · Agent setup' });
    const provider = JSON.parse(await claw.locator('.codebox').textContent()).models.providers.infinitykeys;
    assert.equal(provider.api, 'openai-completions');
    assert.equal(provider.baseUrl, 'http://127.0.0.1:19296/v1');
    assert.match(provider.apiKey, /…/);
    await claw.getByRole('button', { name: 'Close' }).click();
    await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    await page.locator('[role="tab"][data-tab="tools"]').click();
    await checkPopup('openclaw', /"mcp"/);
    // Codex and Grok Build share the TOML shape; OpenCode and ZCode carry their own keys.
    await checkPopup('codexToml', /\[mcp_servers\.infinitykeys\]/);
    await checkPopup('grokToml', /\[mcp_servers\.infinitykeys\]/);
    await checkPopup('opencode', /"type": "local"/);
    await checkPopup('zcode', /"servers"/);
    // Twenty-two named choices stay in the grid; the generic setup gets its own row.
    const specificMcp = page.locator('#mcpPanel .mcp-client-grid .mcp-client-btn');
    assert.equal(await specificMcp.count(), 22);
    // The ten clients added on 2026-12-26 read Claude Desktop's mcpServers JSON, so each reuses that snippet.
    for (const id of ['cline', 'rooCode', 'continue', 'kiro', 'lmStudio', 'qwenCode', 'copilotCli', 'amazonQ', 'warp', 'jetbrains']) await checkPopup(id, /mcpServers/);
    const mcpNames = await specificMcp.locator('b').allTextContents();
    assert.deepEqual(mcpNames, [...mcpNames].sort((a, b) => a.localeCompare(b, 'en')));
    assert.equal(mcpNames[mcpNames.indexOf('Claude Code') + 1], 'Claude Desktop');
    await page.locator('[role="tab"][data-tab="advanced"]').click();
    await page.locator('#agentsPanel .mcp-client-grid').waitFor();
    const agentNames = await page.locator('#agentsPanel .mcp-client-grid .mcp-client-btn b').allTextContents();
    assert.deepEqual(agentNames, [...agentNames].sort((a, b) => a.localeCompare(b, 'en')));
    assert.ok(!agentNames.includes('Aider'));
    assert.ok(agentNames.includes('Gemini CLI'));
    const agy = page.locator('#agentsPanel [data-client="agy"]');
    assert.equal(await agy.locator('img').getAttribute('src'), 'assets/clients/antigravity.png');
    await agy.click();
    const agyDialog = page.getByRole('dialog', { name: 'Antigravity CLI (agy) · Agent setup' });
    const agyCode = await agyDialog.locator('.codebox').textContent();
    assert.match(agyCode, /modelProvider/);
    assert.match(agyCode, /127\.0\.0\.1:19296\/gemini/);
    assert.match(agyCode, /…/);
    await agyDialog.getByRole('button', { name: 'Close' }).click();
    await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    const any = page.getByRole('button', { name: 'Connect any AI agent', exact: true });
    assert.equal(await any.evaluate(el => el.closest('.mcp-client-grid') === null && el.previousElementSibling.matches('.mcp-client-grid') && el.offsetWidth === el.previousElementSibling.offsetWidth), true);
    await any.press('Enter');
    const anyDialog = page.getByRole('dialog', { name: 'Connect any AI agent · Agent setup' });
    assert.match(await anyDialog.locator('.codebox').textContent(), /127\.0\.0\.1:19296\/v1/);
    await anyDialog.getByRole('button', { name: 'Close' }).click();
    await page.locator('#modal .codebox').waitFor({ state: 'detached' });
    await page.locator('[role="tab"][data-tab="tools"]').click();
    await page.locator('#mcpPanel .mcp-client-grid').waitFor();
    assert.equal(await page.locator('#mcpPanel [data-client="windsurfJson"]').count(), 0);
    const other = page.getByRole('button', { name: 'Connect another MCP client', exact: true });
    assert.match(await other.locator('.mcp-other-description').textContent(), /Windsurf/);
    assert.equal(await other.evaluate(el => el.closest('.mcp-client-grid') === null), true);
    for (const id of ['json', 'cursorJson', 'otherMcp']) await checkPopup(id, /mcpServers/);
    if (process.env.IK_CLIENTS_SHOT) await page.screenshot({ path: process.env.IK_CLIENTS_SHOT });
    // Clients without a native snippet are named honestly, with the gateway fallback.
    await page.locator('#mcpPanel', { hasText: 'OpenMouseBot' }).waitFor();
    await page.locator('#mcpPanel', { hasText: 'OpenWhispr' }).waitFor();
    // Grok chat / Grok Bot connector forms need a public HTTPS MCP URL; the panel says so instead
    // of implying the local stdio server could be pasted there.
    await page.locator('#mcpPanel', { hasText: 'public HTTPS MCP URL' }).waitFor();

    // Activity and security have separate sidebar destinations.
    await page.locator('#nav [data-view="activity"]').click();
    for (const tab of ['spend', 'audit', 'monitor']) {
      await page.locator(`.subtabs [data-goto="${tab}"]`).waitFor();
    }
    await page.locator('.subtabs [data-goto="spend"]').click();
    await page.getByRole('heading', { name: 'Usage', exact: true }).waitFor();
    assert.equal(await page.locator('#nav [data-view="activity"]').getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('.subtabs [data-goto="diagnostics"]').count(), 0);
    const security = page.getByRole('button', { name: 'Security & Diagnostics', exact: true });
    await security.click();
    await page.getByRole('heading', { name: 'Leak Scan', level: 1 }).waitFor();
    await page.getByRole('button', { name: 'Scan now', exact: true }).waitFor();
    assert.equal(await security.getAttribute('aria-current'), 'page');
    await page.getByRole('tab', { name: 'Diagnostics', exact: true }).click();
    await page.getByRole('heading', { name: 'Diagnostics', exact: true }).waitFor();
    assert.equal(await security.getAttribute('aria-current'), 'page');
    await page.locator('#nav [data-view="activity"]').click();
    await page.getByRole('heading', { name: 'Usage', exact: true }).waitFor();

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
