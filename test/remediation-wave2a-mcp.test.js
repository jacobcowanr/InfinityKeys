// Synthetic regression tests for Wave 2A MCP hardening (M1, M3, M4, M5). No real keys or network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'src/mcp/server.js');
const tmp = (prefix = 'ik-wave2a-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const clean = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const MARKER = 'REFLECTED_PROVIDER_SECRET_MARKER_9f3c';
const text = (r) => r?.content?.[0]?.text || '';
const call = (client, name, args = {}) => client.callTool({ name, arguments: args });
const json = async (client, name, args = {}) => JSON.parse(text(await call(client, name, args)));

async function connect(env) {
  const client = new Client({ name: 'wave2a-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env }));
  return client;
}

let home, vault, client, badId, noteId;
const savedEnv = { ...process.env };

before(async () => {
  home = tmp('ik-wave2a-home-');
  process.env.INFINITYKEYS_HOME = home;
  process.env.INFINITYKEYS_KEYSTORE = 'file';
  const { Vault } = await import('../src/core/vault.js');
  vault = new Vault().init();
  badId = vault.addKey({ name: 'bad-key', provider: 'openwhispr', secret: 'owk_live_wave2a_bad_secret_000001' }).id;
  noteId = vault.addKey({ name: 'local-note', provider: 'openwhispr', secret: 'owk_live_wave2a_note_secret_0002' }).id;
  vault.mutate(d => {
    const bad = d.keys.find(k => k.id === badId);
    bad.status = { state: 'invalid', checkedAt: '2027-01-01T00:00:00.000Z', httpStatus: 401, latencyMs: 42, message: `Provider echoed ${MARKER} and sk-live-fragment`, rawEvidence: MARKER };
    const note = d.keys.find(k => k.id === noteId);
    note.server = { host: 'thunder', state: 'failed', idleMinutes: 0, message: `host\nresponse\u202e${MARKER} ${'x'.repeat(400)}` };
  });
  client = await connect({ ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' });
});

after(async () => {
  await client?.close();
  clean(home);
  process.env = savedEnv;
});

test('M1: list_keys, check results and health report expose only allow-listed provider status', async () => {
  const keys = await json(client, 'list_keys');
  const bad = keys.find(k => k.id === badId);
  assert.deepEqual(bad.status, { state: 'invalid', checkedAt: '2027-01-01T00:00:00.000Z', httpStatus: 401, latencyMs: 42 });
  assert.deepEqual(Object.keys(bad.status).sort(), ['checkedAt', 'httpStatus', 'latencyMs', 'state']);
  assert.ok(!JSON.stringify(keys).includes(MARKER));
  assert.ok(!JSON.stringify(keys).includes('rawEvidence'));

  const health = await json(client, 'health_report');
  const broken = health.brokenKeys.find(k => k.id === badId);
  assert.ok(broken, 'invalid key is included in brokenKeys');
  assert.equal('message' in broken, false);
  assert.ok(!JSON.stringify(health).includes(MARKER));

  const check = await json(client, 'check_key', { key: badId });
  assert.deepEqual(Object.keys(check).sort(), ['checkedAt', 'httpStatus', 'id', 'latencyMs', 'name', 'provider', 'state']);
  assert.equal('message' in check, false);
  assert.ok(!JSON.stringify(check).includes('OpenWhispr'));

  const all = await json(client, 'check_all_keys');
  assert.ok(all.length >= 2);
  for (const row of all) {
    assert.deepEqual(Object.keys(row).sort(), ['httpStatus', 'latencyMs', 'name', 'provider', 'state']);
    assert.equal('message' in row, false);
  }

  const servers = await json(client, 'list_servers');
  const listed = servers.find(s => s.keyId === noteId);
  assert.ok(listed, 'linked server is listed');
  assert.equal(listed.message.includes('\n'), false);
  assert.equal(listed.message.includes('\u202e'), false);
  assert.ok(listed.message.length <= 300);
  assert.ok(!JSON.stringify(servers).includes('\u202e'));
});

test('M1: add_key status is sanitized', async () => {
  vault.updateSettings({ agentWriteAccess: 'on' });
  try {
    const added = await json(client, 'add_key', { name: 'added-key', provider: 'openwhispr', secret: 'owk_live_wave2a_added_secret_003' });
    assert.equal(added.added.name, 'added-key');
    assert.deepEqual(Object.keys(added.status).sort(), ['checkedAt', 'httpStatus', 'id', 'latencyMs', 'name', 'provider', 'state']);
    assert.equal('message' in added.status, false);
    assert.ok(!JSON.stringify(added).includes('OpenWhispr'));
  } finally {
    vault.updateSettings({ agentWriteAccess: 'ask' });
  }
});

test('M3: MCP schemas enforce bounded inputs consistent with remote tools', async () => {
  const denied = async (name, args) => {
    try { const r = await call(client, name, args); return r.isError === true; }
    catch { return true; }
  };
  assert.equal(await denied('list_keys', { provider: 'p'.repeat(101) }), true);
  assert.equal(await denied('list_keys', { state: 'not-a-state' }), true);
  assert.equal(await denied('list_free_providers', { category: 'c'.repeat(61) }), true);
  assert.equal(await denied('list_free_providers', { query: 'q'.repeat(101) }), true);
  assert.equal(await denied('key_reminders', { withinDays: 366 }), true);
  assert.equal(await denied('set_fallback_chain', { entries: Array.from({ length: 13 }, () => ({ key: 'x' })) }), true);
  assert.equal(await denied('set_fallback_chain', { entries: [{ key: 'x', model: 'bad\nmodel' }] }), true);
  assert.equal(await denied('set_fallback_chain', { entries: [] }), true);
  assert.equal(await denied('usage_summary', { period: 'not a period' }), true);
  assert.equal(await denied('create_scoped_key', { label: 'l'.repeat(81) }), true);
  assert.equal(await denied('set_combo', { name: 'combo', targets: Array.from({ length: 33 }, (_, i) => ({ key: `k${i}` })) }), true);
  assert.equal(await denied('set_model_routes', { alias: 'ik:fast', entries: Array.from({ length: 101 }, () => ({ provider: 'groq' })) }), true);
  assert.equal(await denied('scan_for_leaks', { paths: Array.from({ length: 501 }, (_, i) => `p${i}`) }), true);
  assert.equal(await denied('import_keys_from_text', { text: 'x'.repeat(1024 * 1024 + 1) }), true);
  assert.equal(await denied('import_leaked_key', { file: 'a'.repeat(4097), line: 1 }), true);
  assert.equal(await denied('add_key', { secret: 's'.repeat(8193) }), true);
  assert.equal(await denied('add_key', { secret: 'validsecret123', tags: Array.from({ length: 21 }, () => 't') }), true);
  assert.equal(await denied('search_audit', { limit: 0 }), true);
  assert.equal(await denied('search_audit', { query: 'q'.repeat(501) }), true);
  assert.equal(await denied('server_start', { key: 'k'.repeat(301) }), true);

  // Valid bounded calls still reach their handlers.
  const filtered = await json(client, 'list_keys', { provider: 'openwhispr' });
  assert.ok(Array.isArray(filtered) && filtered.length >= 2);
  const reminders = await call(client, 'key_reminders', { withinDays: 365 });
  assert.notEqual(reminders.isError, true);
});

test('M4: Z.ai metadata is sanitized and restricted to supported fields', () => {
  const src = fs.readFileSync(serverPath, 'utf8');
  assert.match(src, /function safeRemoteAnnotations/);
  assert.match(src, /function safeRemoteSchema/);
  assert.match(src, /const annotations = safeRemoteAnnotations\(remote\.annotations\)/);
  assert.match(src, /const inputSchema = safeRemoteSchema\(remote\.inputSchema/);
  assert.match(src, /const title = plain\(`Z\.ai \$\{service\.label\}: \$\{plain\(sourceTitle, 120\)\}`/);
  assert.match(src, /plain\(sourceDescription, 1800\)/);
  assert.doesNotMatch(src, /annotations: remote\.annotations/);
  assert.doesNotMatch(src, /description: `\$\{remote\.description/);
  assert.doesNotMatch(src, /inputSchema: jsonSchemaToZod\(remote\.inputSchema/);
  assert.match(src, /Object\.hasOwn\(result, '_meta'\)/);
});

test('M5: INFINITYKEYS_MOCK_HOSTS only loads inside a Node test-runner child and test/fixtures', async () => {
  const dir = tmp('ik-wave2a-m5-'), marker = path.join(dir, 'mock-loaded');
  const mock = path.join(dir, 'mock-hosts.mjs');
  fs.writeFileSync(mock, `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(marker)}, 'loaded');\nexport const thunder = () => ({});\nexport const fetch = async () => new Response('{}');\n`);
  const envBase = { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_MOCK_HOSTS: mock };
  try {
    // Production-like child: no Node test-runner context.
    const prodEnv = { ...envBase };
    delete prodEnv.NODE_TEST_CONTEXT;
    const prod = await connect(prodEnv);
    try { await json(prod, 'list_keys'); } finally { await prod.close(); }
    assert.equal(fs.existsSync(marker), false, 'mock host must not load outside a Node test child');

    // Spoofing NODE_TEST_CONTEXT alone must not load a module outside test/fixtures.
    const spoofedEnv = { ...envBase, NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT || 'child-v8' };
    const spoofed = await connect(spoofedEnv);
    try { await json(spoofed, 'list_keys'); } finally { await spoofed.close(); }
    assert.equal(fs.existsSync(marker), false, 'mock host path must stay inside test/fixtures');
    const src = fs.readFileSync(serverPath, 'utf8');
    assert.match(src, /testOnlyMockHostsPath/);
    assert.match(src, /test', 'fixtures'/);
  } finally {
    clean(dir);
  }
});
