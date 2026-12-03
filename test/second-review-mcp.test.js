// Fixes for the second security test (2026-11-27): MCP changes that loosen things need approval. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/mcp/server.js');
let client, vault, home, userHome, outside;
const call = (name, args = {}) => client.callTool({ name, arguments: args });
const text = (r) => r.content[0].text;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  vault = new Vault().init();
  vault.addKey({ name: 'groq', provider: 'groq', secret: 'gsk_fakeMcpApproval00000000000000' });
  vault.updateSettings({ gatewayPort: 1 });   // nobody is there to approve
  userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-userhome-'));
  fs.mkdirSync(path.join(userHome, 'Projects', 'app'), { recursive: true });
  fs.writeFileSync(path.join(userHome, 'Projects', 'app', '.env'), 'X=1\n');
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-outside-'));
  fs.writeFileSync(path.join(outside, 'a.env'), 'CEREBRAS_API_KEY=csk-fakeoutside0000000000000000\n');
  fs.symlinkSync(outside, path.join(userHome, 'Projects', 'link-out'));
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...process.env, HOME: userHome, USERPROFILE: userHome, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' } }));
});
after(async () => { await client?.close(); for (const d of [home, userHome, outside]) fs.rmSync(d, { recursive: true, force: true }); });

test('turning the cache on or keeping more needs approval; turning it off does not', async () => {
  for (const args of [{ enabled: true }, { ttlSeconds: 86400 * 30 }, { maxMb: 2048 }]) {
    const r = await call('configure_cache', args);
    assert.equal(r.isError, true, JSON.stringify(args)); assert.match(text(r), /Not approved/);
  }
  assert.notEqual(vault.getSettings().cache?.enabled, true);
  assert.ok(!(await call('configure_cache', { enabled: false, clear: true })).isError);
});

test('changing a key’s expiry or rotation needs approval', async () => {
  const r = await call('set_key_rotation', { key: 'groq', expiresAt: '2001-01-01' });
  assert.equal(r.isError, true); assert.match(text(r), /Not approved/);
  assert.ok(!vault.getKey('groq').expiresAt);
});

test('scanning folders outside the configured ones needs approval', async () => {
  for (const p of [outside, path.join(userHome, 'Projects', 'link-out'), path.join(userHome, 'Projects', '..'), '/']) {
    const r = await call('scan_for_leaks', { paths: [p] });
    assert.equal(r.isError, true, p); assert.match(text(r), /Not approved/, p);
  }
  assert.ok(!(await call('scan_for_leaks', { paths: [path.join(userHome, 'Projects', 'app')] })).isError);
  assert.ok(!(await call('scan_for_leaks', { paths: ['~/Projects'] })).isError);
});
