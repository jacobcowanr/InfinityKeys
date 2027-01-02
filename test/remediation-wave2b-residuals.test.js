// Wave 2B High residual regressions. Synthetic fixtures only. MCP files are out of scope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkClientConnection } from '../src/core/connection-check.js';
import { checkWorkflowConnection } from '../src/core/workflow-connections.js';
import { setTailscaleStatusReader } from '../src/core/net.js';
import { rig, fakeThunder, ready, instance } from './server-fakes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (prefix = 'ik-wave2b-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const clean = d => fs.rmSync(d, { recursive: true, force: true });

test('node discovery does not execute a Node candidate whose parent folder is group-writable', async t => {
  const { findNode } = await import('../src/agent-workspace/node-runtime.js');
  if (process.platform === 'win32') return t.skip('POSIX mode bits');
  const home = tmp('ik-node-parent-');
  t.after(() => clean(home));
  const marker = path.join(home, 'ran');
  const bin = path.join(home, '.local/bin');
  fs.mkdirSync(bin, { recursive: true });
  const decoy = path.join(bin, 'node');
  fs.writeFileSync(decoy, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`, { mode: 0o755 });
  fs.chmodSync(bin, 0o777);
  findNode({ home, env: { PATH: '' }, range: '^999' });
  assert.equal(fs.existsSync(marker), false, 'Node in a group-writable folder must not be executed');
});

test('client and workflow connection checks refuse a cross-origin hop and never send the key onward', async () => {
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  const seen = [];
  const bounce = async (url) => {
    seen.push(String(url));
    return new Response(null, { status: 302, headers: { location: 'https://evil.example/v1/models' } });
  };
  const data = {
    settings: { universalKey: 'ik-fixture-not-a-real-secret', gatewayPort: 8790 },
    keys: [{ id: 'fixture', provider: 'groq', status: { state: 'valid' } }],
    chain: [{ keyId: 'fixture' }]
  };
  assert.deepEqual(await checkClientConnection({ gateway: { port: 19287, running: true }, data, fetchImpl: bounce }), { status: 'unreachable' });
  assert.deepEqual(seen, ['http://127.0.0.1:19287/v1/models']);
  seen.length = 0;
  assert.deepEqual(await checkWorkflowConnection({ baseUrl: 'http://127.0.0.1:8790', key: 'ik-fixture-workflow-0001', fetchImpl: bounce }), { status: 'unreachable' });
  assert.deepEqual(seen, ['http://127.0.0.1:8790/v1/models']);
  setTailscaleStatusReader(null);
});

test('server-control readiness probe refuses an HTTPS-to-HTTP hop', async () => {
  setTailscaleStatusReader(() => ({ ips: [], names: [] }));
  const host = fakeThunder();
  host.instances = [instance()];
  host.snaps = [ready()];
  const r = await rig({ host, linkPatch: { state: 'stopped' } });
  const hops = [];
  const { createServerControl } = await import('../src/core/server-control.js');
  const { createUse } = await import('../src/core/server-use.js');
  const clock = { t: Date.now() };
  const control = createServerControl({
    getVault: () => r.vault, use: createUse({ now: () => clock.t }), now: () => clock.t,
    hostFor: () => host,
    sleep: async (ms) => { clock.t += ms; },
    fetchImpl: async (url) => {
      hops.push(String(url));
      return new Response(null, { status: 302, headers: { location: 'http://abc123-8000.thundercompute.net/v1/models' } });
    }
  });
  await assert.rejects(() => control.start(r.k));
  assert.ok(hops.length > 0);
  assert.ok(hops.every(u => u === 'https://abc123-8000.thundercompute.net/v1/models'), hops.join('\n'));
  setTailscaleStatusReader(null);
});

test('credentialed loopback self-calls use the same-origin fetch guard', () => {
  const files = [
    'src/core/gateway.js',
    'src/cli/infinitykeys.js',
    'src/core/connection-check.js',
    'src/core/workflow-connections.js',
    'src/core/gateway-doctor.js',
    'src/agent/monitor.js'
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /fetchSameOrigin/, rel);
  }
  const gateway = fs.readFileSync(path.join(root, 'src/core/gateway.js'), 'utf8');
  assert.match(gateway, /fetchSameOrigin\(fetch, `http:\/\/127\.0\.0\.1:\$\{server\.address\(\)\.port\}\/infinitykeys\/test-prompt`/);
  assert.match(gateway, /fetchSameOrigin\(fetchImpl, `http:\/\/127\.0\.0\.1:\$\{port\}\/infinitykeys\/approval`/);
  const cli = fs.readFileSync(path.join(root, 'src/cli/infinitykeys.js'), 'utf8');
  assert.doesNotMatch(cli, /redirect:\s*'error'/);
});
