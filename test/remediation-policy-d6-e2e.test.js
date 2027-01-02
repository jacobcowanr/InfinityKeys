// Synthetic offline regressions for Wave 5A Decision #6 end-to-end completion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';
import { Vault } from '../src/core/vault.js';
import { importFindings } from '../src/core/leakscan.js';
import { importExport } from '../src/core/exporter.js';
import { discoverCheck } from '../src/core/discover.js';
import { modelPriceNow, listModels } from '../src/core/models.js';
import { localContext } from '../src/core/local-chat.js';
import { runMonitor } from '../src/agent/monitor.js';
import * as remoteui from '../src/core/remoteui.js';
import { createGateway } from '../src/core/gateway.js';
import { fakeThunder, ready, instance, rig } from './server-fakes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(root, 'src/cli/infinitykeys.js');
const NEEDS_CONFIRM = 'Not checked: confirm this key’s destination before sending the credential.';

async function withTempHome(fn) {
  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  const home = tempHome();
  try { return await fn(home); }
  finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('wave 5a: leakscan, remote UI paste and export import mark inferred keys unconfirmed', async () => {
  await withTempHome(async () => {
    const v = new Vault().init();
    const finding = { id: 1, provider: 'groq', file: '/tmp/synthetic/.env', line: 1, value: 'gsk_fakeLeakImport00000000000000000', hash: 'h1' };
    const r = importFindings(v, [finding], [1]);
    assert.equal(r.added.length, 1);
    assert.equal(r.added[0].destinationConfirmed, false);
    assert.equal(r.added[0].destinationSource, 'inferred');
    const leaked = v.read().keys.find(k => k.name.startsWith('groq'));
    assert.equal(leaked.destinationConfirmed, false);
    assert.equal(leaked.destinationSource, 'inferred');

    const payload = { keys: [
      { name: 'custom-missing', provider: 'custom', value: 'fake-custom-export-0000001' },
      { name: 'custom-false', provider: 'custom', value: 'fake-custom-export-0000002', destinationConfirmed: false, destinationSource: 'user' },
      { name: 'groq-false', provider: 'groq', value: 'gsk_fakeExportGroq000000000000000001', destinationConfirmed: false },
      { name: 'groq-legacy', provider: 'groq', value: 'gsk_fakeExportGroq000000000000000002' }
    ] };
    const imported = importExport(v, payload);
    assert.equal(imported.added, 4);
    const byName = Object.fromEntries(v.read().keys.map(k => [k.name, k]));
    assert.equal(byName['custom-missing'].destinationConfirmed, false);
    assert.equal(byName['custom-missing'].destinationSource, 'inferred');
    assert.equal(byName['custom-false'].destinationConfirmed, false);
    assert.equal(byName['custom-false'].destinationSource, 'inferred');
    assert.equal(byName['groq-false'].destinationConfirmed, false);
    assert.equal(byName['groq-false'].destinationSource, 'inferred');
    assert.notEqual(byName['groq-legacy'].destinationConfirmed, false, 'bundled legacy export stays compatible');
  });

  await withTempHome(async () => {
    const v = new Vault().init();
    const pass = 'correct-horse-9';
    v.updateSettings({ network: { enabled: true, remoteUi: true, hosts: [], accessKey: 'ik-FAKEnetworkKEY00000000000000000000009', uiPass: remoteui.hashPasscode(pass) } });
    let port = 0, checkCalls = 0;
    const ui = remoteui.createRemoteUI({ vault: v, gatewayInfo: () => ({ port, hosts: ['127.0.0.1'] }),
      checkFetch: async () => { checkCalls++; return new Response('{}', { status: 200 }); } });
    const gw = createGateway({ vault: v, ui });
    port = await gw.start(0);
    try {
      const base = `http://127.0.0.1:${port}`;
      const post = (p, body, cookie = '') => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-IK-UI': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
      const login = await post('/ui/api/login', { passcode: pass });
      assert.equal(login.status, 200);
      const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
      const sc = await (await post('/ui/api/paste/scan', { text: 'MISTRAL_API_KEY=fakeMistralKey000000000000000000001' }, cookie)).json();
      const candidate = sc.candidates.find(c => !c.skipped);
      assert.equal(candidate.providerInferred, true);
      const cm = await post('/ui/api/paste/commit', { scanId: sc.scanId, ids: [candidate.id] }, cookie);
      assert.equal(cm.status, 200);
      assert.equal((await cm.json()).added, 1);
      const saved = v.read().keys.find(k => k.name === candidate.name);
      assert.ok(saved);
      assert.equal(saved.destinationConfirmed, false);
      assert.equal(saved.destinationSource, 'inferred');
      await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(checkCalls, 0, 'inferred remote paste is not probed');
    } finally { await gw.stop(); }
  });
});

test('wave 5a: CLI add saves omitted provider as unconfirmed and explicit bundled provider as confirmed', async () => {
  await withTempHome(async home => {
    const env = { ...process.env, HOME: home, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' };
    const run = (secret, args) => spawnSync(process.execPath, [cliPath, 'add', ...args], { encoding: 'utf8', env: { ...env, INFINITYKEYS_SECRET: secret } });
    const inferred = run('fakeCliInferredSecret0000000001', ['--name', 'cli-inferred']);
    assert.equal(inferred.status, 0, inferred.stderr);
    assert.match(inferred.stdout, /Destination unconfirmed/);
    assert.ok(!inferred.stdout.includes('fakeCliInferredSecret'));
    const bundled = run('gsk_fakeCliBundledSecret0000000002', ['--name', 'cli-bundled', '--provider', 'groq']);
    assert.equal(bundled.status, 0, bundled.stderr);
    assert.ok(!bundled.stdout.includes('Destination unconfirmed'));
    const byName = Object.fromEntries(new Vault().read().keys.map(k => [k.name, k]));
    assert.equal(byName['cli-inferred'].provider, 'custom');
    assert.equal(byName['cli-inferred'].destinationConfirmed, false);
    assert.equal(byName['cli-inferred'].destinationSource, 'inferred');
    assert.equal(byName['cli-bundled'].provider, 'groq');
    assert.equal(byName['cli-bundled'].destinationConfirmed, true);
    assert.equal(byName['cli-bundled'].destinationSource, 'bundled');
  });
});

test('wave 5a: discovery, models, local context, server wait and monitor send zero requests when unconfirmed', async () => {
  await withTempHome(async () => {
    let calls = 0;
    const fetchImpl = async () => { calls++; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
    const custom = { provider: 'custom', baseUrl: 'https://models.example/v1', secret: 'fake-unconfirmed-secret-0001', destinationConfirmed: false };
    assert.equal(await discoverCheck(custom, { fetchImpl, buildRequest: (c, s) => ({ url: c.url, init: { headers: { Authorization: `Bearer ${s}` } } }), classify: () => 'valid' }), null);
    assert.equal(calls, 0, 'discoverCheck sends nothing');

    const openrouter = { provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', secret: 'fake-unconfirmed-secret-0002', destinationConfirmed: false };
    assert.equal(await modelPriceNow(openrouter, 'some/model', { fetchImpl }), null);
    await assert.rejects(() => listModels(openrouter, { fetchImpl }), e => e.message === NEEDS_CONFIRM);
    assert.equal(calls, 0, 'modelPriceNow/listModels send nothing');

    assert.equal(await localContext({ key: custom, model: 'some-model' }, fetchImpl), 0);
    assert.equal(calls, 0, 'localContext sends nothing');

    const v = new Vault().init();
    const mon = v.addKey({ name: 'monitor-key', provider: 'groq', secret: 'gsk_fakeMonitorUnconfirmed000000001', destinationConfirmed: false, destinationSource: 'inferred' });
    const report = await runMonitor({ vault: v, choice: { agent: `key:${mon.id}` }, fetchImpl });
    assert.equal(report.ok, false);
    assert.equal(report.output, 'Not run: confirm this key’s destination before sending the credential.');
    assert.equal(calls, 0, 'monitor sends nothing');
  });

  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  let home;
  try {
    const host = fakeThunder();
    host.instances = [instance()]; host.snaps = [ready()];
    const r = await rig({ host, linkPatch: { state: 'stopped' } });
    home = process.env.INFINITYKEYS_HOME;
    r.vault.updateKey(r.k, { destinationConfirmed: false, destinationSource: 'inferred' });
    await assert.rejects(() => r.control.start(r.k), e => e.message.includes('confirm this key’s destination'));
    assert.equal(r.models.calls.length, 0, 'waitForModel sends nothing');
  } finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
    if (home) fs.rmSync(home, { recursive: true, force: true });
  }
});

test('wave 5a: main and renderer wire all confirmation paths and destination URL display', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
  assert.match(main, /confirmFeedDestination, isBundledTrustedProvider \} from '\.\.\/core\/providers\.js'/);
  const importCommit = main.slice(main.indexOf("handle('import:commit'"), main.indexOf("handle('keys:add'"));
  assert.match(importCommit, /const changedToBundled = !!it\.provider && it\.provider !== c\.provider && isBundledTrustedProvider\(it\.provider\)/);
  assert.match(importCommit, /const explicitlyConfirmed = it\.destinationConfirmed === true && isBundledTrustedProvider\(provider\)/);
  assert.match(importCommit, /destinationConfirmed, destinationSource/);
  const keysAdd = main.slice(main.indexOf("handle('keys:add'"), main.indexOf("handle('keys:update'"));
  assert.match(keysAdd, /if \(input\.destinationConfirmed === undefined\) \{/);
  assert.match(keysAdd, /input\.destinationConfirmed = isBundledTrustedProvider\(input\.provider\)/);
  assert.match(keysAdd, /input\.destinationSource = input\.destinationConfirmed \? 'bundled' : 'user'/);
  const clip = main.slice(main.indexOf("handle('clipwatch:save'"), main.indexOf("handle('clipwatch:dismiss'"));
  assert.match(clip, /destinationConfirmed: false, destinationSource: 'inferred'/);

  const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /function keyDestinationUrl\(k\) \{/);
  assert.match(app, /return k\.check\?\.url \|\| k\.baseUrl \|\| p\?\.check\?\.url \|\| p\?\.openaiBaseUrl \|\| p\?\.anthropicBaseUrl \|\| p\?\.gemini \|\| '';/);
  assert.match(app, /function destinationWarning\(k\) \{/);
  assert.match(app, /const destination = keyDestinationUrl\(k\) \|\| provName\(k\.provider\);/);
  assert.match(app, /esc\(destination\)/);
  assert.match(app, /data-act="confirmKeyDest" data-id="\$\{esc\(k\.id\)\}"/);
  assert.match(app, /Confirm this destination before InfinityKeys checks or routes this key\./);
  assert.match(app, /\$\{destinationWarning\(k\)\}/);
  assert.match(app, /case 'confirmKeyDest': await safely\(\(\) => call\('keys:confirmDestination', b\.dataset\.id\), tr\('Key destination confirmed'\)\); return refresh\(\);/);
});
