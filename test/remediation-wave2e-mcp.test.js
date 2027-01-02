// Synthetic approval-disclosure regression tests for Wave 2A/2E MCP Medium candidates.
// No real keys, no provider traffic: the local gateway approver captures and denies requests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'src/mcp/server.js');
const text = (r) => r?.content?.[0]?.text || '';
const call = (name, args = {}) => client.callTool({ name, arguments: args });
const json = async (name, args = {}) => JSON.parse(text(await call(name, args)));

let home, vault, gw, client, approvals = [], approve = false;
let keyId;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway, createApprovalLimiter } = await import('../src/core/gateway.js');
  vault = new Vault().init();
  keyId = vault.addKey({ name: 'groq', provider: 'groq', secret: 'gsk_wave2e_fixture_secret_0000000000' }).id;
  vault.addCredential({ provider: 'aws-s3', name: 'wave2e-cloud', fields: { accessKeyId: 'AKIAWAVE2EFIXTURE001', secretAccessKey: 'wave2eFakeCloudSecret000000000000000000000', region: 'us-east-1' }, notes: 'UNDISCLOSED_NOTE_MARKER_7391' });
  gw = createGateway({
    vault, approvalLimiter: createApprovalLimiter({ max: 200, deniedCooloffMs: 0 }),
    approver: async (info) => { approvals.push(info); return { approved: approve, reason: approve ? 'test approved' : 'test denied' }; }
  });
  const port = await gw.start(0);
  vault.updateSettings({ gatewayPort: port, secretAccess: 'ask' });
  client = new Client({ name: 'wave2e-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' } }));
});

after(async () => {
  await client?.close();
  await gw?.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

test('7095bcacec4c: get_cloud_credential returns secret fields without undisclosed vault notes', async () => {
  approvals = []; approve = true;
  const r = await json('get_cloud_credential', { credential: 'wave2e-cloud' });
  assert.equal(r.name, 'wave2e-cloud');
  assert.equal(r.provider, 'aws-s3');
  assert.equal(r.fields.secretAccessKey, 'wave2eFakeCloudSecret000000000000000000000');
  assert.equal('notes' in r, false);
  assert.ok(!JSON.stringify(r).includes('UNDISCLOSED_NOTE_MARKER_7391'));
  assert.ok(!JSON.stringify(approvals.at(-1)).includes('UNDISCLOSED_NOTE_MARKER_7391'));
});

test('d586413280eb: add_key approval discloses requested name and fallback model', async () => {
  approvals = []; approve = false;
  const r = await call('add_key', { secret: 'gsk_fakeWave2eAddKey000000000000000000', name: 'requested-wave2e-key', provider: 'groq', addToChain: true, model: 'llama-3.3-70b-versatile' });
  assert.equal(r.isError, true);
  const info = approvals.at(-1);
  assert.equal(info.action, 'add_key');
  const detail = (info.lines || []).join('\n');
  assert.match(detail, /Key name: requested-wave2e-key/);
  assert.match(detail, /Provider: groq/);
  assert.match(detail, /Fallback chain: append the key with model llama-3\.3-70b-versatile/);
  assert.ok(!JSON.stringify(info).includes('gsk_fakeWave2eAddKey'));
});

test('6c0e07550de9: bulk import approval lists every credential identity and provider', async () => {
  approvals = []; approve = false;
  const input = 'GROQ_API_KEY=gsk_fakeWave2eBulkGroq0000000000000000\nCEREBRAS_API_KEY=csk_fakeWave2eBulkCerebras00000000000000\n';
  const r = await call('import_keys_from_text', { text: input, filename: 'wave2e.env', dryRun: false });
  assert.equal(r.isError, true);
  const info = approvals.at(-1);
  assert.equal(info.action, 'import_keys');
  const detail = (info.lines || []).join('\n');
  assert.match(detail, /Credentials to import: 2/);
  assert.match(detail, /groq.*API key/i);
  assert.match(detail, /cerebras.*API key/i);
  assert.match(detail, /Fallback chain: do not add/);
  assert.ok(!JSON.stringify(info).includes('gsk_fakeWave2eBulkGroq'));
  assert.ok(!JSON.stringify(info).includes('csk_fakeWave2eBulkCerebras'));
});

test('18f4168e45ed: outside-folder scan approval discloses Git history scanning', async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-wave2e-outside-'));
  try {
    approvals = []; approve = false;
    const withGit = await call('scan_for_leaks', { paths: [outside], includeGitHistory: true, maxCommits: 123 });
    assert.equal(withGit.isError, true);
    const info = approvals.at(-1);
    assert.equal(info.action, 'scan_folders');
    const detail = (info.lines || []).join('\n');
    assert.ok(detail.includes(`Folder: ${fs.realpathSync(outside)}`));
    assert.match(detail, /Git history: included \(up to 123 commits per repository\)/);

    approvals = [];
    await call('scan_for_leaks', { paths: [outside], includeGitHistory: false });
    const plainDetail = (approvals.at(-1)?.lines || []).join('\n');
    assert.match(plainDetail, /Git history: not included/);
  } finally { fs.rmSync(outside, { recursive: true, force: true }); }
});

test('5c0f85812ba1: combo approval shows the normalized saved configuration, not raw targets', async () => {
  approvals = []; approve = false;
  const r = await call('set_combo', {
    name: '  normalized-combo  ', strategy: 'priority',
    targets: [
      { key: 'groq', model: '  m1  ', weight: 1.6, contextTokens: 1024 },
      { key: 'groq', model: 'm1', weight: 2 }
    ]
  });
  assert.equal(r.isError, true);
  const info = approvals.at(-1);
  assert.equal(info.action, 'set_combo');
  const detail = (info.lines || []).join('\n');
  assert.match(detail, /Combo: normalized-combo \(priority\)/);
  assert.match(detail, /1\. groq \/ m1 \(weight 2\) \(1024 tokens\)/);
  assert.equal((detail.match(/groq \/ m1/g) || []).length, 1, 'duplicate raw target is shown once after normalization');
  assert.ok(!detail.includes('1.6'));
  assert.ok(!detail.includes('m1  '));
  assert.equal((vault.getSettings().combos || []).length, 0, 'denied approval did not save');
});

test('369ac67de4b9: model-route approval includes selected key IDs and untruncated full targets', async () => {
  approvals = []; approve = false;
  const models = [1, 2, 3, 4].map(i => `model-${i}-${'x'.repeat(150)}-END${i}`);
  const r = await call('set_model_routes', { alias: 'ik:uncensored', entries: models.map(model => ({ provider: 'groq', keyId, model })) });
  assert.equal(r.isError, true);
  const info = approvals.at(-1);
  assert.equal(info.action, 'set_chain');
  const lines = info.lines || [];
  const detail = lines.join('\n');
  assert.match(lines[0], /Route: ik:uncensored/);
  assert.ok(detail.includes(`[key ${keyId} · groq]`), 'selected key id is disclosed');
  for (const model of models) assert.ok(detail.includes(model), `full model target is present: ${model}`);
  assert.ok(lines.length >= 5, 'all targets are listed as separate approval lines');
});
