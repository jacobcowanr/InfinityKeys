// Real window, throwaway vault, made-up history: what changing provider cost, in Usage and in the audit trail.
import { test } from 'node:test';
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

test('Usage shows what provider switches cost, and the audit trail marks each one', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-switch-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_USER_DATA: path.join(dir, 'electron'),
    INFINITYKEYS_GATEWAY_PORT: '19587', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    // Last month has no switches. Today has three, one of which has no known cost.
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js'; import { recordUsage } from './src/core/usage.js'; import { appendAudit } from './src/core/audit.js';
      new Vault().init();
      const base = { event: 'request', keyId: 'k', keyName: 'Backup', provider: 'deepseek', model: 'ds-b', agent: 'master', agentLabel: 'Universal key', ok: true, status: 200, tokensIn: 85000, tokensOut: 10, cost: 0.3, priced: true };
      const from = { switchFrom: { provider: 'openai', key: 'Main', model: 'gpt-a' } };
      for (const e of [{}, { switched: 'failover', rebuiltTokens: 80000, rebuildCost: 0.27, ...from }, { switched: 'route', rebuiltTokens: 40000, rebuildCost: 0.14, ...from }, { switched: 'route', rebuiltTokens: null, rebuildCost: null, ...from }]) { recordUsage({ ...base, ...e }); appendAudit({ ...base, ...e }); }`], { env, cwd: root });
    app = await _electron.launch({ executablePath: electron, args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow(); page.setDefaultTimeout(15000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width: 1280, height: 840 });
    const tab = name => page.locator(`[role="tab"][data-goto="${name}"]`).click();
    await page.locator('#nav [data-view="activity"]').click(); await tab('spend');
    const panel = page.locator('#switchPanel'); await panel.waitFor();
    const text = await panel.innerText();
    for (const part of ['Provider switches', '3', '120,000', '$0.41', '1 with unknown cost']) assert.ok(text.includes(part), `${part} in ${text}`);
    if (process.env.IK_UI_SHOT) { await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(process.env.IK_UI_SHOT, 'usage.png') }); }

    await tab('audit');
    const tags = page.locator('#auditList [data-switched]'); await tags.first().waitFor();
    assert.deepEqual((await tags.allInnerTexts()).map(s => s.trim()), ['switched', 'switched +$0.14', 'switched +$0.27'], 'newest first; no made-up $0');
    assert.match(await tags.first().getAttribute('title'), /OpenAI.*gpt-a|openai.*gpt-a/);
    if (process.env.IK_UI_SHOT) await page.screenshot({ path: path.join(process.env.IK_UI_SHOT, 'audit.png') });

    fs.rmSync(path.join(dir, 'vault', 'usage.json')); await tab('spend');
    await panel.getByText('No provider switches in this period.').waitFor();
    assert.deepEqual(errors, []);
  } finally { await app?.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); }
});
