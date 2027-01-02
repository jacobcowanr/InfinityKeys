import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/mcp/server.js');
let client, Vault, home;
const text = r => r.content[0].text;

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  const v = new Vault().init();
  v.addKey({ name: 'groq', provider: 'groq', secret: 'gsk_mcp_test_secret_123' });
  v.updateSettings({ gatewayPort: 1 });   // nothing listens here, so "ask" mode can't reach an approver
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' } }));
});
after(async () => client?.close());

test('exposes the expected tools', async () => {
  const { tools } = await client.listTools();
  const names = tools.map(t => t.name).sort();
  for (const n of ['add_key', 'check_all_keys', 'check_key', 'gateway_activity', 'gateway_doctor', 'get_fallback_chain', 'get_secret',
    'get_universal_endpoint', 'health_report', 'import_keys_from_text', 'list_free_providers', 'list_keys', 'set_fallback_chain',
    'usage_summary', 'preview_prompt_budget', 'list_scoped_keys', 'create_scoped_key', 'revoke_scoped_key', 'scan_for_leaks', 'import_leaked_key', 'key_reminders',
    'set_key_rotation', 'get_model_routes', 'set_model_routes', 'cache_stats', 'configure_cache', 'configure_guardrails', 'search_audit',
    'list_cloud_credentials', 'get_cloud_credential', 'key_register', 'list_combos', 'set_combo', 'delete_combo',
    'list_servers', 'server_start', 'server_stop']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('import_keys_from_file'), 'arbitrary file reads are off by default');
  assert.equal(names.length, 37);
});

test('preview_prompt_budget returns estimates without contacting the gateway or echoing text', async () => {
  const marker = 'fixture-only private prompt';
  const response = await client.callTool({ name: 'preview_prompt_budget', arguments: {
    segments: [{ role: 'context', text: marker }, { role: 'context', text: marker }],
    compression: 'adjacent-context-duplicates'
  } });
  assert.equal(response.isError, undefined);
  assert.ok(!text(response).includes(marker));
  const report = JSON.parse(text(response));
  assert.equal(report.applied, false);
  assert.equal(report.compression.duplicateSegments, 1);
});

test('list_keys has register fields + lifecycle filter; key_register is metadata only', async () => {
  const keys = JSON.parse(text(await client.callTool({ name: 'list_keys', arguments: {} })));
  const g = keys.find(k => k.name === 'groq');
  assert.match(g.register, /^K-\d{3}$/);
  assert.equal(g.lifecycle, 'active');
  assert.equal('purpose' in g && 'environment' in g, true);
  const retired = JSON.parse(text(await client.callTool({ name: 'list_keys', arguments: { lifecycle: 'revoked' } })));
  assert.deepEqual(retired, []);
  const reg = text(await client.callTool({ name: 'key_register', arguments: {} }));
  assert.match(reg, /# API Key Register/);
  assert.match(reg, /\| groq \| Groq \|/);
  assert.ok(!reg.includes('gsk_mcp_test_secret_123') && !reg.includes('_123 '), 'no secret or masked secret');
});

test('import_keys_from_file (opt-in) reads an Excel workbook, previews masked keys, skips passwords', async () => {
  const client = new Client({ name: 'test-files', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_MCP_FILE_IMPORT: '1' } }));
  const xlsx = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/keys.xlsx');
  const r = await client.callTool({ name: 'import_keys_from_file', arguments: { path: xlsx } });
  const j = JSON.parse(text(r));
  assert.equal(j.dryRun, true);
  assert.deepEqual(j.found.map(c => c.provider).sort(), ['deepseek', 'google']);
  assert.ok(!text(r).includes('DeepSeekFixtureSheetKey00000000002'), 'secrets are masked');
  assert.ok(!text(r).includes('Hunter2'), 'password column ignored');
  const missing = await client.callTool({ name: 'import_keys_from_file', arguments: { path: '/nope/missing.pdf' } });
  assert.equal(missing.isError, true);
  const write = await client.callTool({ name: 'import_keys_from_file', arguments: { path: xlsx, dryRun: false } });
  assert.equal(write.isError, true, 'a real import needs approval (and the app is not running)');
  await client.close();
});

test('import_keys_from_text previews with repairs and never echoes secrets', async () => {
  const r = await client.callTool({ name: 'import_keys_from_text', arguments: { text: 'OPENROUTER_API_KEY="SK_OR_v1_mcpimporttest0000000"\nX=your-api-key-here', filename: '.env' } });
  const j = JSON.parse(text(r));
  assert.equal(j.dryRun, true);
  const or = j.found.find(c => c.provider === 'openrouter');
  assert.ok(or.fixes.some(f => /fixed prefix/.test(f)));
  assert.ok(!text(r).includes('mcpimporttest0000000'));
});

test('list_keys masks secrets', async () => {
  const r = await client.callTool({ name: 'list_keys', arguments: {} });
  assert.ok(!text(r).includes('gsk_mcp_test_secret_123'));
  assert.match(text(r), /gsk_…_123/);
});

test('get_secret asks by default (denied when the app is not running), off refuses, on allows', async () => {
  const r = await client.callTool({ name: 'get_secret', arguments: { key: 'groq' } });
  assert.equal(r.isError, true);
  assert.match(text(r), /not running/);
  assert.ok(!text(r).includes('gsk_mcp_test_secret_123'));
  new Vault().updateSettings({ secretAccess: 'off' });
  const off = await client.callTool({ name: 'get_secret', arguments: { key: 'groq' } });
  assert.match(text(off), /off/);
  new Vault().updateSettings({ secretAccess: 'on' });
  assert.match(text(await client.callTool({ name: 'get_secret', arguments: { key: 'groq' } })), /gsk_mcp_test_secret_123/);
  new Vault().updateSettings({ secretAccess: undefined });
  // legacy setting still honoured
  new Vault().updateSettings({ allowAgentSecretRead: true });
  const r2 = await client.callTool({ name: 'get_secret', arguments: { key: 'groq' } });
  assert.match(text(r2), /gsk_mcp_test_secret_123/);
  new Vault().updateSettings({ allowAgentSecretRead: false });
});

test('universal endpoint, free providers, chain and health', async () => {
  const raw = text(await client.callTool({ name: 'get_universal_endpoint', arguments: {} }));
  const ep = JSON.parse(raw);
  assert.equal(ep.universalKey, undefined);
  assert.ok(!raw.includes(new Vault().getSettings().universalKey), 'no universal key in agent output');
  assert.match(ep.openaiBaseUrl, /127\.0\.0\.1:\d+\/v1$/);
  const fp = JSON.parse(text(await client.callTool({ name: 'list_free_providers', arguments: { category: 'llm' } })));
  assert.ok(fp.providers.length > 20 && fp.providers.every(p => p.signupUrl));
  const refused = await client.callTool({ name: 'set_fallback_chain', arguments: { entries: [{ key: 'groq', model: 'llama' }] } });
  assert.equal(refused.isError, true, 'chain edits need approval; nobody can approve while the app is closed');
  assert.equal(new Vault().getChain().length, 0);
  const add = await client.callTool({ name: 'add_key', arguments: { secret: 'gsk_fakeMcpAddRefused000000000000000' } });
  assert.equal(add.isError, true, 'add_key needs approval too');
  new Vault().updateSettings({ agentWriteAccess: 'on' });   // separate write mode lets writes through without a dialog
  const chain = JSON.parse(text(await client.callTool({ name: 'set_fallback_chain', arguments: { entries: [{ key: 'groq', model: 'llama' }] } })));
  assert.equal(chain[0].model, 'llama');
  new Vault().updateSettings({ agentWriteAccess: 'ask' });
  const h = JSON.parse(text(await client.callTool({ name: 'health_report', arguments: {} })));
  assert.equal(h.counts.total, 1);
  assert.ok(h.issues.some(i => /fewer than 2/.test(i)));
});

test('import_keys_from_text stores grouped cloud variables as one cloud credential, not as a bogus API key', async () => {
  const env = [
    'CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef',
    'CLOUDFLARE_R2_ACCESS_KEY_ID=FAKER2ACCESSKEYIDMCP0000000000003',
    'CLOUDFLARE_R2_SECRET_ACCESS_KEY=fakeR2SecretAccessKeyMcp000000000000000000000000000000000000003',
    'CLOUDFLARE_R2_BUCKET=fake-mcp-bucket'
  ].join('\n');
  const keysBefore = new Vault().read().keys.length;
  new Vault().updateSettings({ agentWriteAccess: 'on' });   // no approver in tests: let the write through
  try {
    const r = await client.callTool({ name: 'import_keys_from_text', arguments: { text: env, filename: '.env', dryRun: false } });
    assert.ok(!r.isError, text(r));
    assert.ok(!text(r).includes('fakeR2SecretAccessKeyMcp'), 'the secret access key is never echoed');
    const d = new Vault().read();
    assert.equal(d.keys.length, keysBefore, 'no API key was added');
    assert.ok(!d.keys.some(k => String(k.secret).startsWith('cloud:')), 'no "cloud:…" pseudo-key');
    const cred = d.credentials.find(c => c.provider === 'cloudflare-r2');
    assert.ok(cred, 'an R2 credential was stored');
    assert.equal(cred.fields.secretAccessKey, 'fakeR2SecretAccessKeyMcp000000000000000000000000000000000000003');
    assert.equal(cred.fields.bucket, 'fake-mcp-bucket');
    const out = JSON.parse(text(r));
    assert.equal(out.added.length, 1);
    assert.equal(out.added[0].kind, 'cloud');
  } finally { new Vault().updateSettings({ agentWriteAccess: 'ask' }); }
});

test('add_key with addToChain never puts a key that is not chain-ready into the fallback chain', async () => {
  new Vault().updateSettings({ agentWriteAccess: 'on' });   // no approver in tests: let the write through
  try {
    // A custom key with no base URL has no chat endpoint, so set_fallback_chain would refuse it; add_key must not slip it in.
    const r = await client.callTool({ name: 'add_key', arguments: { secret: 'FAKEcustomNoBaseUrl00000000000001', name: 'FAKE plain custom', provider: 'custom', addToChain: true } });
    assert.ok(!r.isError, text(r));
    const out = JSON.parse(text(r));
    const d = new Vault().read();
    const k = d.keys.find(x => x.name === 'FAKE plain custom');
    assert.ok(k, 'the key itself is still saved');
    assert.ok(!d.chain.some(c => c.keyId === k.id), 'not in the chain');
    assert.equal(out.inChain, false);
    assert.match(out.chainNote, /not chain-ready/);
  } finally { new Vault().updateSettings({ agentWriteAccess: 'ask' }); }
});

test('import_leaked_key takes one file: a folder is refused before anything under it is read', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infinitykeys-leak-'));   // outside the app home, which the leak scan skips
  fs.mkdirSync(path.join(dir, 'sub'));
  const file = path.join(dir, 'sub', 'notes.env');
  fs.writeFileSync(file, 'MY_SERVICE_API_KEY=FAKEleakDirKey000000000000000001\n');
  new Vault().updateSettings({ agentWriteAccess: 'on' });   // no approver in tests: let the write through
  try {
    const before = new Vault().read().keys.length;
    const r = await client.callTool({ name: 'import_leaked_key', arguments: { file: dir, line: 1 } });
    assert.equal(r.isError, true, 'a folder is not a file');
    assert.match(text(r), /not a file/);
    assert.equal(new Vault().read().keys.length, before, 'nothing found under the folder was imported');
    const ok = await client.callTool({ name: 'import_leaked_key', arguments: { file, line: 1 } });
    assert.ok(!ok.isError, text(ok));
    assert.ok(new Vault().read().keys.some(k => k.secret === 'FAKEleakDirKey000000000000000001'), 'the file itself still works');
  } finally { new Vault().updateSettings({ agentWriteAccess: 'ask' }); fs.rmSync(dir, { recursive: true, force: true }); }
});
