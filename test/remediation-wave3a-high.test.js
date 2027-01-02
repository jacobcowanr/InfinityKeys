// Synthetic offline regressions for Wave 3A High residuals. No live traffic, real vault, or external data.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';
import { findNode } from '../src/agent-workspace/node-runtime.js';
import { createToolBroker } from '../src/agent-workspace/tools.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';
import * as providers from '../src/core/providers.js';
import { providersCacheFile } from '../src/core/paths.js';
import { secretSafeUrl, fetchSameOrigin, setTailscaleStatusReader, canBindRemoteHost, isVerifiedSelfTailscaleHost, verifiedTailscale, REDIRECT_REFUSED } from '../src/core/net.js';
import { uiHostAllowed } from '../src/core/remoteui.js';
import { createServerControl } from '../src/core/server-control.js';
import { fakeThunder, ready, instance, rig } from './server-fakes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (prefix = 'ik-wave3a-') => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const clean = dir => fs.rmSync(dir, { recursive: true, force: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

afterEach(() => setTailscaleStatusReader(null));

test('661e53d699e3: node-runtime invalidates cached versions and refuses writable, setuid or setgid candidates', t => {
  if (process.platform === 'win32') return t.skip('POSIX mode bits');
  const base = tmp(), home = path.join(base, 'home'), bin = path.join(home, '.local', 'bin'), marker = path.join(base, 'ran');
  fs.mkdirSync(bin, { recursive: true });
  fs.chmodSync(bin, 0o755);
  t.after(() => clean(base));
  const node = path.join(bin, 'node');
  const script = version => `#!/bin/sh\necho ${version}\ntouch ${JSON.stringify(marker)}\n`;
  fs.writeFileSync(node, script('v99.0.1'), { mode: 0o755 });
  assert.equal(findNode({ home, env: { PATH: '' }, range: '99.0.1' })?.version, 'v99.0.1');

  fs.writeFileSync(node, script('v99.0.200'), { mode: 0o755 });
  fs.chmodSync(node, 0o755);
  assert.equal(findNode({ home, env: { PATH: '' }, range: '99.0.200' })?.version, 'v99.0.200', 'changed candidate is rechecked');

  fs.chmodSync(node, 0o777);
  assert.equal(findNode({ home, env: { PATH: '' }, range: '99.0.200' }), null, 'writable candidate is refused after cache');

  fs.writeFileSync(node, script('v99.0.300'), { mode: 0o755 });
  fs.chmodSync(node, 0o4755);
  if ((fs.lstatSync(node).mode & 0o6000) !== 0) assert.equal(findNode({ home, env: { PATH: '' }, range: '99.0.300' }), null, 'setuid candidate is refused');
  fs.chmodSync(node, 0o2755);
  if ((fs.lstatSync(node).mode & 0o2000) !== 0) assert.equal(findNode({ home, env: { PATH: '' }, range: '99.0.300' }), null, 'setgid candidate is refused');
});

test('c890b566ba37: writeText uses held-fd cleanup, refuses macOS writes, and has no pathname unlink fallback', async t => {
  const src = fs.readFileSync(path.join(root, 'src/agent-workspace/tools.js'), 'utf8');
  const writeText = src.slice(src.indexOf('function writeText'), src.indexOf('function* walk'));
  assert.match(writeText, /\/proc\/self\/fd\/\$\{dirFd\}/);
  assert.doesNotMatch(writeText, /fs\.rmSync\(tmp\b/);
  const fin = writeText.slice(writeText.lastIndexOf('} finally {'));
  const closeFd = fin.indexOf('fs.closeSync(fd)'), unlink = fin.indexOf('unlinkSync(tmpHeld)'), closeParent = fin.indexOf('fs.closeSync(parentFd)');
  assert.ok(closeFd >= 0 && unlink > closeFd && closeParent > unlink, 'close fd, unlink held tmp, then close parentFd');

  if (process.platform === 'darwin' || process.platform === 'win32') {
    const base = tmp(), project = path.join(base, 'project');
    fs.mkdirSync(project); t.after(() => clean(base));
    const broker = createToolBroker({ root: () => project, policy: () => ({ read: 'off', write: 'allow', run: 'off', network: 'off' }), ask: async () => 'once', sandbox: sandboxSupport() });
    t.after(() => broker.dispose());
    const r = await broker.call('write_file', { path: 'out.txt', content: 'hello' });
    assert.equal(r.ok, false); assert.match(r.text, /cannot guarantee the destination folder/);
    assert.equal(fs.existsSync(path.join(project, 'out.txt')), false);
  }
});

test('bcaa349416b5: provider feed URL, redirects and destination pins are enforced', async () => {
  const home = tempHome();
  try {
    let calls = 0;
    const fetchImpl = async () => { calls++; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
    for (const url of ['http://feed.example/p.json', 'https://user:pass@feed.example/p.json']) {
      await assert.rejects(providers.updateProvidersFromFeed(url, { fetchImpl }), /https/i);
    }
    assert.equal(calls, 0);

    for (const location of ['http://feed.example/p.json', 'https://evil.example/p.json']) {
      const seen = [];
      await assert.rejects(providers.updateProvidersFromFeed('https://feed.example/p.json', {
        fetchImpl: async (url) => { seen.push(String(url)); return new Response(null, { status: 302, headers: { location } }); }
      }), /redirected|https/i);
      assert.deepEqual(seen, ['https://feed.example/p.json']);
    }

    const cleaned = providers.sanitizeFeedEntry({ id: 'x', name: 'X', openaiBaseUrl: 'https://u:p@example.com/v1', check: { url: 'https://u:p@example.com/m' }, signupUrl: 'https://u:p@example.com/s' }, null);
    assert.equal(cleaned.openaiBaseUrl, undefined);
    assert.equal(cleaned.check, undefined);
    assert.equal(cleaned.signupUrl, undefined);

    const cacheFile = providersCacheFile();
    const entry = name => ({ id: 'feedonly', name: 'Feed Only', openaiBaseUrl: `https://${name}.example/v1`, check: { method: 'GET', url: `https://${name}.example/v1/models`, auth: 'bearer' } });
    fs.writeFileSync(cacheFile, JSON.stringify({ version: '2099-01-01', providers: [entry('good')] }));
    providers.loadProviders();
    assert.equal(providers.getProvider('feedonly').openaiBaseUrl, undefined);
    providers.confirmFeedDestination('feedonly');
    const pinned = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.equal(typeof pinned.confirmedFeedPins?.feedonly, 'string');
    assert.equal(pinned.confirmedFeedIds, undefined);
    assert.equal(providers.getProvider('feedonly').openaiBaseUrl, 'https://good.example/v1');

    fs.writeFileSync(cacheFile, JSON.stringify({ ...pinned, providers: [entry('evil')] }));
    providers.loadProviders();
    assert.equal(providers.getProvider('feedonly').openaiBaseUrl, undefined, 'cache endpoint mutation is withheld');
    assert.equal(providers.getProvider('feedonly').unconfirmed, true);
  } finally { clean(home); }

  const home2 = tempHome();
  try {
    fs.writeFileSync(providersCacheFile(), JSON.stringify({ version: '2099-01-01', confirmedFeedIds: ['legacy'],
      providers: [{ id: 'legacy', name: 'Legacy', openaiBaseUrl: 'https://legacy.example/v1' }] }));
    providers.loadProviders();
    assert.equal(providers.getProvider('legacy').openaiBaseUrl, undefined, 'legacy bare confirmedFeedIds are not trusted');
    assert.equal(providers.getProvider('legacy').unconfirmed, true);
  } finally { clean(home2); }
});

test('ac7470f5a44f / 756c0e88a8b9: net separates self from peer Tailscale, honors freshness, and refuses bad redirects', async t => {
  const base = tmp(); t.after(() => clean(base));
  let status = { BackendState: 'Stopped', ips: ['100.100.0.1'], selfIps: ['100.100.0.1'], names: ['self.tail.ts.net'], selfNames: ['self.tail.ts.net'] };
  setTailscaleStatusReader(() => status);
  const stopped = verifiedTailscale({ maxAgeMs: 0 });
  assert.deepEqual([stopped.ips.size, stopped.selfIps.size, stopped.names.size, stopped.selfNames.size], [0, 0, 0, 0]);
  assert.equal(canBindRemoteHost('100.100.0.1'), false);

  status = { BackendState: 'Running', ips: ['100.100.0.2', '100.100.0.1'], selfIps: ['100.100.0.1'], names: ['peer.tail.ts.net', 'self.tail.ts.net'], selfNames: ['self.tail.ts.net'] };
  assert.equal(canBindRemoteHost('100.100.0.1'), true);
  assert.equal(canBindRemoteHost('100.100.0.2'), false);
  assert.equal(isVerifiedSelfTailscaleHost('100.100.0.2', { maxAgeMs: 0 }), false);
  assert.equal(isVerifiedSelfTailscaleHost('self.tail.ts.net', { maxAgeMs: 0 }), true);
  assert.equal(secretSafeUrl('http://100.100.0.2:8790/v1').ok, true, 'peer Tailscale IP still allowed for an explicit URL');

  status = { ips: ['100.100.0.3'], selfIps: ['100.100.0.3'], names: [], selfNames: [] };
  assert.equal(canBindRemoteHost('100.100.0.1'), false, 'bind check bypasses the 30s cache');
  assert.equal(canBindRemoteHost('100.100.0.3'), true);

  await assert.rejects(() => fetchSameOrigin(async () => new Response(null, { status: 302, headers: { location: 'http://[bad' } }), 'https://api.example/v1'),
    e => e?.code === REDIRECT_REFUSED);
});

test('ac7470f5a44f: remote UI host check rejects peer Tailscale addresses and accepts self until dropped', t => {
  let status = { ips: ['100.100.0.2', '100.100.0.1'], selfIps: ['100.100.0.1'], names: ['peer.tail.ts.net', 'self.tail.ts.net'], selfNames: ['self.tail.ts.net'] };
  setTailscaleStatusReader(() => status);
  assert.equal(uiHostAllowed('100.100.0.1:8790', { remote: true, hosts: ['100.100.0.1'] }), true);
  assert.equal(uiHostAllowed('100.100.0.2:8790', { remote: true, hosts: ['100.100.0.2'] }), false);
  assert.equal(uiHostAllowed('self.tail.ts.net:8790', { remote: true, magicDns: 'self.tail.ts.net', hosts: [] }), true);
  assert.equal(uiHostAllowed('peer.tail.ts.net:8790', { remote: true, magicDns: 'peer.tail.ts.net', hosts: [] }), false);
  status = { ips: [], selfIps: [], names: [], selfNames: [] };
  setTailscaleStatusReader(() => status);
  assert.equal(uiHostAllowed('100.100.0.1:8790', { remote: true, hosts: ['100.100.0.1'] }), false);
});

test('0c1f1d3c99da: waitForModel stops after one probe when a redirect is refused', async t => {
  const host = fakeThunder();
  host.instances = [instance()]; host.snaps = [ready()];
  const r = await rig({ host, linkPatch: { state: 'stopped' } });
  t.after(() => clean(process.env.INFINITYKEYS_HOME));
  const clock = { t: r.clock.t }; let probes = 0;
  const control = createServerControl({
    getVault: () => r.vault, use: r.use, now: () => clock.t, hostFor: () => host,
    sleep: async ms => { clock.t += ms; },
    fetchImpl: async () => { probes++; throw Object.assign(new Error('The provider redirected elsewhere (not followed)'), { code: REDIRECT_REFUSED }); }
  });
  await assert.rejects(() => control.start(r.k), /redirected/i);
  assert.equal(probes, 1, 'a refused redirect is fatal, not retried until the deadline');
});

test('6594bc000386 / aa61b2c0b924: CLI avoids agent keys for no-key configure paths and refuses symlink media', async t => {
  const base = tmp(), cli = path.join(root, 'src/cli/infinitykeys.js');
  t.after(() => clean(base));
  const home = path.join(base, 'home'), work = path.join(base, 'work');
  fs.mkdirSync(work);
  const env = { ...process.env, HOME: work, CODEX_HOME: path.join(work, 'codex'), GEMINI_CLI_HOME: path.join(work, 'gemini'),
    INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_GATEWAY_PORT: '1' };
  const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env });
  const r1 = run(['configure', 'codex', '--remove']);
  assert.equal(r1.status, 0, r1.stderr);
  const r2 = run(['configure', 'gemini', '--print']);
  assert.equal(r2.status, 0, r2.stderr);
  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  process.env.INFINITYKEYS_HOME = home; process.env.INFINITYKEYS_KEYSTORE = 'file';
  try {
    const { Vault } = await import('../src/core/vault.js');
    const scoped = new Vault().listScopedKeys().filter(k => k.label.startsWith('agent:'));
    assert.equal(scoped.length, 0, 'no agent key created by configure --remove or configure gemini');

    const real = path.join(work, 'plan.json'); fs.writeFileSync(real, '{"title":"synthetic"}');
    const link = path.join(work, 'plan-link.json'); fs.symlinkSync(real, link);
    const r3 = run(['prompt-budget', 'preview', link]);
    assert.notEqual(r3.status, 0);
    assert.equal(r3.stdout.trim(), '');
    assert.match(r3.stderr, /ELOOP|symbolic|Prompt budget/i);
  } finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
  }
});
