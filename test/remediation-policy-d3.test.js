// Synthetic offline regressions for Wave 4B Decision #3: legacy Universal Key agent config migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';
import { Vault } from '../src/core/vault.js';
import { createGateway } from '../src/core/gateway.js';
import { gatewayDoctor } from '../src/core/gateway-doctor.js';
import { configPath, inventoryLegacyAgentConfigs, universalKeyMigrationNotice, UNIVERSAL_KEY_AGENT_RETIREMENT_DATE } from '../src/core/agent-setup.js';

const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/cli/infinitykeys.js');

test('decision 3a: legacy config inventory reports universal, scoped and missing configs with no leaks or writes', t => {
  assert.equal(UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, '2027-03-31');
  assert.match(universalKeyMigrationNotice({ tool: 'claude' }), /infinitykeys configure claude/);
  assert.match(universalKeyMigrationNotice({ tool: 'claude' }), /infinitykeys run claude/);
  assert.match(universalKeyMigrationNotice(), /2027-03-31/);
  assert.match(universalKeyMigrationNotice(), /revocable scoped agent key/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-d3-inventory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const universalKey = 'ik-testUniversalKeyD3_0000000000000000';
  const scopedKey = 'ik-testScopedKeyD3_00000000000000000';
  const env = {
    HOME: root,
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
    CODEX_HOME: path.join(root, 'codex'),
    XDG_CONFIG_HOME: path.join(root, 'xdg'),
    HERMES_HOME: path.join(root, 'hermes'),
    DSH_HOME: path.join(root, 'dsh')
  };
  const files = {
    claude: configPath('claude', env),
    codex: configPath('codex', env),
    opencode: configPath('opencode', env),
    hermes: configPath('hermes', env),
    hermesEnv: path.join(env.HERMES_HOME, '.env'),
    dsh: configPath('dsh', env)
  };
  for (const f of [files.claude, files.codex, files.opencode, files.hermes, files.hermesEnv]) fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(files.claude, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8790/anthropic', ANTHROPIC_AUTH_TOKEN: universalKey } }));
  fs.writeFileSync(files.codex, `base_url = "http://127.0.0.1:8790/v1"\nexperimental_bearer_token = "${scopedKey}"\n`);
  fs.writeFileSync(files.opencode, JSON.stringify({ provider: { infinitykeys: { options: { baseURL: 'http://127.0.0.1:8790/v1', apiKey: scopedKey } } } }));
  fs.writeFileSync(files.hermes, 'model:\n  provider: infinitykeys\n');
  fs.writeFileSync(files.hermesEnv, `HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY=${universalKey}\n`);
  const before = Object.fromEntries(Object.entries(files).map(([name, file]) => [name, fs.existsSync(file) ? fs.readFileSync(file) : null]));

  const got = inventoryLegacyAgentConfigs({ universalKey, env });
  assert.deepEqual(got.map(x => x.tool), ['claude', 'codex', 'opencode', 'hermes', 'dsh']);
  const by = Object.fromEntries(got.map(x => [x.tool, x]));
  assert.equal(by.claude.status, 'uses_universal_key');
  assert.equal(by.codex.status, 'uses_scoped_key');
  assert.equal(by.opencode.status, 'uses_scoped_key');
  assert.equal(by.hermes.status, 'uses_universal_key', 'Hermes sibling .env is checked');
  assert.equal(by.dsh.status, 'not_configured');
  assert.deepEqual(Object.keys(by.claude), ['tool', 'name', 'file', 'status', 'retirementDate', 'migrateCommand']);
  assert.equal(by.claude.name, 'Claude Code');
  assert.equal(by.claude.file, files.claude);
  assert.equal(by.claude.retirementDate, '2027-03-31');
  assert.equal(by.claude.migrateCommand, 'infinitykeys configure claude');
  assert.equal(by.hermes.file, files.hermes);
  assert.equal(by.dsh.file, files.dsh);

  const serialized = JSON.stringify(got);
  assert.ok(!serialized.includes(universalKey), 'universal key is never returned');
  assert.ok(!serialized.includes(scopedKey), 'scoped key content is never returned');
  for (const [name, file] of Object.entries(files)) {
    const after = fs.existsSync(file) ? fs.readFileSync(file) : null;
    assert.deepEqual(after, before[name], `${name} is unchanged`);
  }

  const unreadable = inventoryLegacyAgentConfigs({ universalKey, env, exists: () => true, readFile: () => { throw new Error('denied'); } });
  assert.deepEqual(unreadable.map(x => x.status), ['unreadable', 'unreadable', 'unreadable', 'unreadable', 'unreadable']);

  assert.deepEqual(inventoryLegacyAgentConfigs({ universalKey }), []);
  assert.deepEqual(inventoryLegacyAgentConfigs({ universalKey, env: null }), []);
  assert.deepEqual(inventoryLegacyAgentConfigs({}), []);
  let reads = 0;
  const noHome = inventoryLegacyAgentConfigs({ universalKey, env: {}, exists: () => { reads++; return true; }, readFile: () => { reads++; return universalKey; } });
  assert.deepEqual(noHome.map(x => x.status), ['not_configured', 'not_configured', 'not_configured', 'not_configured', 'not_configured']);
  assert.equal(reads, 0, 'an env without HOME or tool dirs never reads the real user home');
});

test('decision 3b: gateway serves universal-key requests with deprecation headers and tracks legacy clients', async t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const v = new Vault().init();
  const universal = v.getSettings().universalKey;
  const scoped = v.createScopedKey({ label: 'agent:test' }).key;
  const key = v.addKey({ name: 'chat', provider: 'custom', secret: 'fake-d3-chat-000000000', baseUrl: 'https://api.example.test/v1' });
  v.setChain([{ keyId: key.id, model: 'test-model' }]);
  let failNext = false;
  const fetchImpl = async (url, init) => {
    if (failNext) { failNext = false; return new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401, headers: { 'content-type': 'application/json' } }); }
    let parsed = {};
    try { parsed = JSON.parse(String(init?.body || '{}')); } catch {}
    if (parsed.stream) return new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
      { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const gw = createGateway({ vault: v, fetchImpl });
  const base = `http://127.0.0.1:${await gw.start(0)}`;
  try {
    const first = await fetch(`${base}/v1/models`, { headers: { Authorization: `Bearer ${universal}`, 'User-Agent': 'codex-cli/0.1' } });
    assert.equal(first.status, 200, 'legacy universal key request still succeeds');
    assert.equal(first.headers.get('deprecation'), 'true');
    assert.match(first.headers.get('x-infinitykeys-warning') || '', /2027-03-31/);
    assert.match(first.headers.get('x-infinitykeys-warning') || '', /scoped agent key/);

    const usage = gw.legacyUniversalUsage();
    assert.equal(usage.retirementDate, '2027-03-31');
    assert.match(usage.warning, /2027-03-31/);
    assert.equal(usage.affectedIntegrations.length, 1);
    assert.equal(usage.affectedIntegrations[0].label, 'codex-cli/0.1');
    assert.equal(usage.affectedIntegrations[0].count, 1);
    assert.ok(usage.affectedIntegrations[0].firstSeenAt);
    assert.ok(usage.affectedIntegrations[0].lastSeenAt);

    const statsRes = await fetch(`${base}/infinitykeys/stats`, { headers: { Authorization: `Bearer ${universal}` } });
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.headers.get('deprecation'), null, 'stats itself is excluded from legacy tracking');
    const stats = await statsRes.json();
    assert.equal(stats.legacyUniversal.retirementDate, '2027-03-31');
    assert.equal(stats.legacyUniversal.affectedCount, 1);
    assert.deepEqual(stats.legacyUniversal.affectedIntegrations.map(x => x.label), ['codex-cli/0.1']);

    const scopedRes = await fetch(`${base}/v1/models`, { headers: { Authorization: `Bearer ${scoped}`, 'x-infinitykeys-agent': 'claude' } });
    assert.equal(scopedRes.status, 200);
    assert.equal(scopedRes.headers.get('deprecation'), null, 'scoped agent keys are not legacy');
    const monitorRes = await fetch(`${base}/v1/models`, { headers: { Authorization: `Bearer ${universal}`, 'x-infinitykeys-agent': 'monitor' } });
    assert.equal(monitorRes.status, 200);
    assert.equal(monitorRes.headers.get('deprecation'), null, 'monitor self-calls are not legacy');
    const health = await fetch(`${base}/health`, { headers: { Authorization: `Bearer ${universal}` } });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('deprecation'), null, '/health is excluded');

    const again = await fetch(`${base}/v1/models`, { headers: { Authorization: `Bearer ${universal}`, 'User-Agent': 'codex-cli/0.1' } });
    assert.equal(again.status, 200);
    const updated = gw.legacyUniversalUsage();
    assert.equal(updated.affectedIntegrations.length, 1, 'scoped, monitor and health requests were not counted');
    assert.equal(updated.affectedIntegrations[0].count, 2);

    const streamed = await fetch(`${base}/v1/chat/completions`, { method: 'POST',
      headers: { Authorization: `Bearer ${universal}`, 'User-Agent': 'codex-cli/0.1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto', stream: true, messages: [{ role: 'user', content: 'hi' }] }) });
    assert.equal(streamed.status, 200);
    assert.equal(streamed.headers.get('deprecation'), 'true');
    assert.match(streamed.headers.get('content-type') || '', /event-stream/);
    assert.match(await streamed.text(), /\[DONE\]/);

    failNext = true;
    const failed = await fetch(`${base}/v1/chat/completions`, { method: 'POST',
      headers: { Authorization: `Bearer ${universal}`, 'User-Agent': 'codex-cli/0.1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }) });
    assert.equal(failed.status, 401);
    assert.equal(failed.headers.get('deprecation'), 'true', 'error paths keep the deprecation header without header errors');
    assert.equal(gw.legacyUniversalUsage().affectedIntegrations[0].count, 4);
  } finally { await gw.stop(); }
});

test('decision 3c: gatewayDoctor returns a secret-free, label-free legacy migration summary', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-d3-doctor-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const universalKey = 'ik-testDoctorUniversalKey_0000000000';
  const env = {
    HOME: root,
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
    CODEX_HOME: path.join(root, 'codex'),
    XDG_CONFIG_HOME: path.join(root, 'xdg'),
    HERMES_HOME: path.join(root, 'hermes'),
    DSH_HOME: path.join(root, 'dsh')
  };
  const claudeFile = configPath('claude', env);
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(claudeFile, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8790/anthropic', ANTHROPIC_AUTH_TOKEN: universalKey } }));
  const snapshot = { settings: { gatewayPort: 8877, universalKey }, keys: [], chain: [] };
  const result = await gatewayDoctor({ read: () => snapshot }, {
    fetchImpl: async () => { throw new Error('private error'); },
    configEnv: env,
    legacyUsage: { affectedIntegrations: [{ label: 'claude-code', count: 2 }, { label: 'private-client-label', count: 4 }, { label: 'codex', count: 1 }] }
  });
  assert.equal(result.legacyUniversal.retirementDate, '2027-03-31');
  assert.equal(result.legacyUniversal.affectedCount, 2);
  assert.deepEqual(result.legacyUniversal.affectedTools, ['claude', 'codex']);
  assert.match(result.legacyUniversal.warning, /2027-03-31/);
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(universalKey), 'no credential');
  assert.ok(!serialized.includes('private-client-label'), 'no raw client labels');
  assert.ok(!serialized.includes(root), 'no file paths');
  assert.ok(!serialized.includes('8877'));
  assert.ok(!serialized.includes('openai'));

  const withoutEnv = await gatewayDoctor({ read: () => ({ settings: { gatewayPort: 0, universalKey }, keys: [], chain: [] }) },
    { fetchImpl: async () => { throw new Error('x'); } });
  assert.deepEqual(withoutEnv.legacyUniversal.affectedTools, []);
  assert.equal(withoutEnv.legacyUniversal.affectedCount, 0);
  assert.equal(withoutEnv.legacyUniversal.warning, '');
});

test('decision 3d: CLI migration-status prints JSON without secrets and leaves the config bytes identical', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-d3-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = {
    ...process.env,
    HOME: path.join(root, 'home'),
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
    CODEX_HOME: path.join(root, 'codex'),
    XDG_CONFIG_HOME: path.join(root, 'xdg'),
    HERMES_HOME: path.join(root, 'hermes'),
    DSH_HOME: path.join(root, 'dsh'),
    INFINITYKEYS_HOME: path.join(root, 'ik'),
    INFINITYKEYS_KEYSTORE: 'file'
  };
  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  process.env.INFINITYKEYS_HOME = env.INFINITYKEYS_HOME;
  process.env.INFINITYKEYS_KEYSTORE = 'file';
  let universal;
  try { universal = new Vault().init().getSettings().universalKey; }
  finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
  }
  const claudeFile = configPath('claude', env);
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(claudeFile, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8790/anthropic', ANTHROPIC_AUTH_TOKEN: universal } }));
  const before = fs.readFileSync(claudeFile);

  const r = spawnSync(process.execPath, [cliPath, 'migration-status'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes(universal), 'universal key is never printed');
  assert.ok(!r.stderr.includes(universal), 'universal key is never printed on stderr');
  const out = JSON.parse(r.stdout);
  assert.equal(out.retirementDate, '2027-03-31');
  assert.equal(out.internalUniversalKeyRetained, true);
  assert.match(out.warning, /2027-03-31/);
  const claude = out.integrations.find(x => x.tool === 'claude');
  assert.equal(claude.status, 'uses_universal_key');
  assert.equal(claude.file, claudeFile);
  assert.equal(claude.migrateCommand, 'infinitykeys configure claude');
  assert.equal(out.integrations.find(x => x.tool === 'dsh').status, 'not_configured');
  assert.deepEqual(fs.readFileSync(claudeFile), before, 'config bytes are unchanged');
});
