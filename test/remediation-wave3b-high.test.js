// Synthetic regressions for Wave 3B High residual edge cases. No live traffic or real vault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';
import * as providers from '../src/core/providers.js';
import { providersCacheFile } from '../src/core/paths.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (prefix = 'ik-wave3b-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const clean = dir => fs.rmSync(dir, { recursive: true, force: true });

test('bcaa349416b5: pending feed pins gate confirmation and duplicate cache ids use the last entry', () => {
  const home = tempHome();
  try {
    const cacheFile = providersCacheFile();
    const entry = { id: 'feedone', name: 'Feed One', openaiBaseUrl: 'https://api.example/v1', check: { method: 'GET', url: 'https://check.example/v1/models', auth: 'bearer' } };
    fs.writeFileSync(cacheFile, JSON.stringify({ version: '2099-01-01', providers: [entry] }));
    providers.loadProviders();
    const pending = providers.pendingFeedDestinations();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].openaiBaseUrl, 'https://api.example/v1');
    assert.equal(pending[0].checkUrl, 'https://check.example/v1/models');
    const pin = providers.destinationPin(providers.sanitizeFeedEntry(entry, null));
    assert.equal(pending[0].pin, pin);

    assert.throws(() => providers.confirmFeedDestination('feedone', '0'.repeat(64)), /destination changed before confirmation/);
    assert.equal(providers.getProvider('feedone').openaiBaseUrl, undefined);
    assert.equal(providers.getProvider('feedone').unconfirmed, true);

    providers.confirmFeedDestination('feedone', pin);
    assert.equal(providers.getProvider('feedone').openaiBaseUrl, 'https://api.example/v1');
    assert.equal(providers.getProvider('feedone').unconfirmed, undefined);
  } finally { clean(home); }

  const home2 = tempHome();
  try {
    const cacheFile = providersCacheFile();
    const first = { id: 'dupe', name: 'First', openaiBaseUrl: 'https://first.example/v1' };
    const second = { id: 'dupe', name: 'Second', openaiBaseUrl: 'https://second.example/v1' };
    fs.writeFileSync(cacheFile, JSON.stringify({ version: '2099-01-02', providers: [first, second] }));
    providers.loadProviders();
    const pending = providers.pendingFeedDestinations();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].name, 'Second');
    assert.equal(pending[0].openaiBaseUrl, 'https://second.example/v1');
    const expected = providers.destinationPin(providers.sanitizeFeedEntry(second, null));
    assert.equal(pending[0].pin, expected);

    providers.confirmFeedDestination('dupe', expected);
    const got = providers.getProvider('dupe');
    assert.equal(got.name, 'Second');
    assert.equal(got.openaiBaseUrl, 'https://second.example/v1');
    assert.equal(got.unconfirmed, undefined);
  } finally { clean(home2); }
});

test('6594bc000386: failed CLI launches do not mint unused agent scoped keys', async t => {
  const base = tmp(), cli = path.join(root, 'src/cli/infinitykeys.js');
  t.after(() => clean(base));
  const home = path.join(base, 'home'), work = path.join(base, 'work');
  fs.mkdirSync(work);
  const env = { ...process.env, HOME: work, GEMINI_CLI_HOME: path.join(work, 'gemini'), CODEX_HOME: path.join(work, 'codex'),
    INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_GATEWAY_PORT: '1' };
  const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env });

  const gemini = run(['run', 'gemini']);
  assert.notEqual(gemini.status, 0);
  assert.match(gemini.stderr, /Gemini CLI uses a custom address/);
  const codex = run(['run', 'codex']);
  assert.notEqual(codex.status, 0);
  assert.match(codex.stderr, /gateway isn't answering/);

  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  process.env.INFINITYKEYS_HOME = home; process.env.INFINITYKEYS_KEYSTORE = 'file';
  try {
    const { Vault } = await import('../src/core/vault.js');
    assert.equal(new Vault().listScopedKeys().filter(k => k.label.startsWith('agent:')).length, 0);
  } finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
  }
});

test('bcaa349416b5 / ac7470f5a44f: main forwards provider pins and delegates MagicDNS to verifiedTailscale', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
  assert.match(main, /import \{[^}]*verifiedTailscale[^}]*\} from '\.\.\/core\/net\.js'/);
  assert.match(main, /handle\('providers:confirm', async input => \{[\s\S]*?typeof input === 'string'[\s\S]*?input\?\.id[\s\S]*?input\.pin[\s\S]*?confirmFeedDestination\(String\(id \|\| ''\), pin \? String\(pin\) : undefined\)/);
  assert.doesNotMatch(main, /let magicDnsCache/);

  const fn = main.slice(main.indexOf('function tailscaleMagicDns'), main.indexOf('function baseUrls'));
  assert.match(fn, /verifiedTailscale\(\{ maxAgeMs: 30_000 \}\)/);
  assert.match(fn, /const v = verifiedTailscale/);
  assert.match(fn, /return \[\.\.\.v\.selfNames\]\[0\] \|\| '';/);
  assert.doesNotMatch(fn, /execFileSync|magicDnsCache|status --json/);
});

test('bcaa349416b5: renderer shows both feed destinations and sends the confirmation pin', () => {
  const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /\[p\.openaiBaseUrl, p\.checkUrl\]\.filter\(\(u, i, arr\) => u && arr\.indexOf\(u\) === i\)\.join\(' · '\)/);
  assert.match(app, /data-act="confirmFeed"[^>]*data-pin="\$\{esc\(p\.pin \|\| ''\)\}"/);
  const confirm = app.slice(app.indexOf("case 'confirmFeed':"), app.indexOf("case 'monitorRun':"));
  assert.match(confirm, /safely\(\(\) => call\('providers:confirm', \{ id: b\.dataset\.id, pin: b\.dataset\.pin \|\| '' \}\)\)/);
});
