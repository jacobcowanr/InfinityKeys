// A rented server is stopped when nobody uses it. Requests count whichever InfinityKeys program sent them: the app, `infinitykeys gateway` or an agent.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tempHome, mockServer } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createUse } = await import('../src/core/server-use.js');
const { createGateway } = await import('../src/core/gateway.js');
const { createServerControl } = await import('../src/core/server-control.js');
const url = new URL('../src/core/server-use.js', import.meta.url).href;
let clock; const now = () => clock; const MIN = 60_000;
beforeEach(() => { clock = Date.now(); });

test('a request sent by another program counts as use', () => {
  const app = createUse(), before = app.lastUsed('k');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await new Promise(r => setTimeout(r, 20)); const { createUse } = await import(${JSON.stringify(url)}); createUse().begin('k')();`], { env: process.env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(app.lastUsed('k') > before); assert.ok(app.lastUsed('other') <= before + 5);
});

test('a long answer in another program keeps counting until it ends', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_800_000_000_000 });
  const other = createUse(), app = createUse(); const end = other.begin('long');
  for (let i = 0; i < 40; i++) t.mock.timers.tick(MIN);
  assert.ok(Date.now() - app.lastUsed('long') <= MIN, 'still in use after 40 minutes');
  end(); for (let i = 0; i < 10; i++) t.mock.timers.tick(MIN);
  assert.ok(Date.now() - app.lastUsed('long') >= 9 * MIN, 'and idle again once it has ended');
});

test('a clock that was wrong does not keep a server on for ever', () => {
  const ahead = createUse({ now: () => Date.now() + 1000 * MIN }); ahead.touch('odd');
  const app = createUse({ now }); clock += 30 * MIN; assert.ok(app.lastUsed('odd') <= now()); clock += 20 * MIN;
  assert.ok(now() - app.lastUsed('odd') >= 20 * MIN);
});

test('the app does not stop a server that the command-line gateway is using, and does when it is idle', async t => {
  const up = await mockServer(() => ({ body: { model: 'm', choices: [{ message: { content: 'ok' } }] } }));
  const vault = new Vault().init(); let running = true;
  const account = vault.addKey({ name: 'Thunder', provider: 'thundercompute', secret: 'fake-thunder-account-000' });
  const key = vault.addKey({ name: 'GPU', provider: 'custom', secret: 'fake-gpu-key-00000000', baseUrl: up.url });
  vault.setServer(key.id, { host: 'thunder', accountKeyId: account.id, state: 'running', idleMinutes: 20, message: '', port: 8000, snapshotName: 'snap', snapshotAt: null, uuid: 'abc123', gpuType: 'a6000', numGpus: 1, cpuCores: 4, diskGb: 100 });
  vault.setChain([{ keyId: key.id, model: 'm' }]);
  const host = { list: async () => (running ? [{ uuid: 'abc123', id: '0', status: 'RUNNING', httpPorts: [8000] }] : []), snapshots: async () => [{ name: 'snap', status: 'READY', createdAt: 1 }], remove: async () => { running = false; } };
  const app = createServerControl({ getVault: () => vault, use: createUse({ now }), now, sleep: async () => {}, hostFor: () => host });
  const cli = createGateway({ vault, now }); const port = await cli.start(0); t.after(async () => { await cli.stop(); await up.close(); });
  for (let i = 0; i < 30; i++) {
    clock += MIN;
    const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}` }, body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'x' }] }) });
    assert.equal(r.status, 200); await r.text(); await app.idleTick(); assert.ok(running, `stopped after ${i + 1} minutes of use`);
  }
  for (let i = 0; i < 22 && running; i++) { clock += MIN; await app.idleTick(); }
  assert.equal(running, false, 'stopped once idle');
});
