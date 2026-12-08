// A second install ("InfinityKeys (Testing)") must be fully separate: own data folder, Keychain item, port, MCP env.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('Keychain service name can be overridden, and defaults to the main app\'s', () => {
  const src = read('src/core/crypto.js');
  assert.match(src, /const SERVICE = process\.env\.INFINITYKEYS_KEYCHAIN_SERVICE \|\| 'InfinityKeys Vault'/);
});

test('MCP launch config carries the instance pointers, so agents open the same vault as the app that wrote it', async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ik-inst-'));
  process.env.INFINITYKEYS_HOME = dir; process.env.INFINITYKEYS_KEYSTORE = 'file';
  process.env.INFINITYKEYS_KEYCHAIN_SERVICE = 'InfinityKeys Vault (Testing)';
  const { mcpLaunch } = await import('../src/agent/monitor.js');
  const l = mcpLaunch();
  assert.equal(l.env.INFINITYKEYS_HOME, dir);
  assert.equal(l.env.INFINITYKEYS_KEYCHAIN_SERVICE, 'InfinityKeys Vault (Testing)');
  delete process.env.INFINITYKEYS_KEYCHAIN_SERVICE; delete process.env.INFINITYKEYS_HOME;
  assert.ok(!('INFINITYKEYS_KEYCHAIN_SERVICE' in mcpLaunch().env), 'the main app adds nothing extra');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('first-run gateway port can come from INFINITYKEYS_GATEWAY_PORT', async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ik-inst-'));
  process.env.INFINITYKEYS_HOME = dir; process.env.INFINITYKEYS_KEYSTORE = 'file'; process.env.INFINITYKEYS_GATEWAY_PORT = '18790';
  const { Vault } = await import('../src/core/vault.js');
  assert.equal(new Vault().init().getSettings().gatewayPort, 18790);
  delete process.env.INFINITYKEYS_GATEWAY_PORT;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a second install can keep its own Electron user-data folder (own single-instance lock)', () => {
  const main = read('src/main/main.js');
  const set = main.search(/const userDataDir = userDataOverride\(process\.env\);\r?\nif \(userDataDir\) app\.setPath\('userData', userDataDir\);/);
  assert.ok(set > 0, 'main.js sets userData from userDataOverride (INFINITYKEYS_USER_DATA, created if missing)');
  assert.ok(set < main.indexOf('app.requestSingleInstanceLock()'), 'before taking the single-instance lock');
});
