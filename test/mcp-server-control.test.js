// MCP server control from an agent: list always works; start/stop only with the switch on.
// The hosts are faked through INFINITYKEYS_MOCK_HOSTS, so no real Thunder/RunPod call is made.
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
const mockHostPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock-gpu-hosts.mjs');
let client, Vault, vault, home;
const text = r => r.content[0].text;
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const J = async (name, args) => JSON.parse(text(await call(name, args)));

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  const { cleanServerLink } = await import('../src/core/server-link.js');
  vault = new Vault().init();
  const account = vault.addKey({ name: 'Thunder account', provider: 'thundercompute', secret: 'thunder-fake-account-token-000' });
  const model = vault.addKey({ name: 'Heretic box', provider: 'custom', secret: 'fixture-custom-model-key-000', baseUrl: 'http://127.0.0.1:9/v1' });
  const link = cleanServerLink({ host: 'thunder', accountKeyId: account.id, snapshotName: 'fake-box', port: 9,
    gpuType: 'A100', numGpus: 1, cpuCores: 8, diskGb: 80, idleMinutes: 0 }, { key: vault.getKey(model.id), keys: vault.read().keys });
  vault.setServer(model.id, link);
  vault.patchServer(model.id, { state: 'stopped' });
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_MOCK_HOSTS: mockHostPath } }));
});

after(async () => { await client?.close(); fs.rmSync(home, { recursive: true, force: true }); });

test('list_servers works with the switch off (read-only)', async () => {
  const list = await J('list_servers');
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Heretic box');
  assert.equal(list[0].host, 'thunder');
  assert.equal(list[0].state, 'stopped');
});

test('start and stop are refused while the switch is off', async () => {
  const r = await call('server_start', { key: 'Heretic box' });
  assert.match(text(r), /off\. Turn on "Let agents start and stop linked servers"/);
  assert.equal((await J('list_servers'))[0].state, 'stopped');
  const s = await call('server_stop', { key: 'Heretic box' });
  assert.match(text(s), /off\. Turn on "Let agents start and stop linked servers"/);
});

test('with the switch on, start runs to running and stop runs to stopped, and both land in the audit', async () => {
  vault.updateSettings({ agentServerControl: true });
  const started = await J('server_start', { key: 'Heretic box' });
  assert.ok(['starting', 'running'].includes(started.state), `start reported ${started.state}: ${started.message}`);
  for (let n = 0; n < 40 && (await J('list_servers'))[0].state === 'starting'; n++) await new Promise(r => setTimeout(r, 100));
  const up = (await J('list_servers'))[0];
  assert.equal(up.state, 'running', JSON.stringify(up));
  const stopped = await J('server_stop', { key: 'Heretic box' });
  assert.ok(['stopping', 'stopped'].includes(stopped.state), `stop reported ${stopped.state}: ${stopped.message}`);
  for (let n = 0; n < 40 && (await J('list_servers'))[0].state === 'stopping'; n++) await new Promise(r => setTimeout(r, 100));
  assert.equal((await J('list_servers'))[0].state, 'stopped');
  const audit = await J('search_audit', { event: 'server_control' });
  assert.deepEqual(audit.map(a => a.action), ['stop', 'start'], 'both calls are audited, newest first');
});

test('an unknown or unlinked key is refused without touching the gate', async () => {
  const r = await call('server_start', { key: 'Nope' });
  assert.match(text(r), /is linked to a server/);
});
