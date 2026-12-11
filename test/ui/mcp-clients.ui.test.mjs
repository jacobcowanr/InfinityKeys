// Real window, throwaway vault: Agents & MCP → Connect an agent offers a copy-ready
// MCP snippet for each named client, in that client's own config format.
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

test('Connect an agent offers MCP snippets for Codex, OpenCode, Gemini, Grok Build, DSH, Antigravity and ZCode', { timeout: 120000 }, async () => {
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
    await page.locator('#nav [data-view="agents"]').click();
    await page.locator('#mcpPanel .codebox').first().waitFor();

    for (const label of ['Codex CLI', 'OpenCode', 'Gemini CLI', 'Grok Build', 'DeepSeek Harness', 'Antigravity', 'ZCode']) {
      await page.locator('#mcpPanel label', { hasText: label }).first().waitFor();
    }
    // Codex and Grok Build share the TOML shape; OpenCode and ZCode carry their own keys.
    assert.ok(await page.locator('#mcpPanel .codebox', { hasText: '[mcp_servers.infinitykeys]' }).count() >= 2);
    assert.ok(await page.locator('#mcpPanel .codebox', { hasText: '"type": "local"' }).count() >= 1);
    assert.ok(await page.locator('#mcpPanel .codebox', { hasText: '"servers"' }).count() >= 1);
    // Clients without a native snippet are named honestly, with the gateway fallback.
    await page.locator('#mcpPanel', { hasText: 'OpenMouseBot' }).waitFor();
    await page.locator('#mcpPanel', { hasText: 'OpenWhispr' }).waitFor();
    // Grok chat / Grok Bot connector forms need a public HTTPS MCP URL; the panel says so instead
    // of implying the local stdio server could be pasted there.
    await page.locator('#mcpPanel', { hasText: 'public HTTPS MCP URL' }).waitFor();
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
