// MCP tests for the new tools, including get_secret approval through a running gateway. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome, mockServer } from './helpers.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/mcp/server.js');
let client, Vault, vault, home, gw, up, scanDir, approvals;
const text = r => r.content[0].text;
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const J = async (name, args) => JSON.parse(text(await call(name, args)));

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  const { createGateway, createApprovalLimiter } = await import('../src/core/gateway.js');
  vault = new Vault().init();
  up = await mockServer(() => ({ body: { ok: true, usage: { prompt_tokens: 3, completion_tokens: 4 } } }));
  vault.addKey({ name: 'groq', provider: 'groq', secret: 'gsk_mcp_feature_secret_0000000', baseUrl: up.url });
  vault.setChain([{ keyId: vault.getKey('groq').id, model: '' }]);
  approvals = [];
  // this file asks for more approvals than the app allows in ten minutes
  gw = createGateway({ vault, approvalLimiter: createApprovalLimiter({ max: 100, deniedCooloffMs: 0 }), approver: async (i) => { approvals.push(i); return { approved: i.action === 'read_secret' ? i.keyName === 'groq' : i.keyName !== 'deny-me' }; } });
  const port = await gw.start(0);
  vault.updateSettings({ gatewayPort: port });
  await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: '{"messages":[]}' }).then(r => r.text());
  scanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-mcp-leak-'));
  fs.writeFileSync(path.join(scanDir, 'notes.env'), 'CEREBRAS_API_KEY=csk-fakemcpleak00000000000000000\nCOPY=gsk_mcp_feature_secret_0000000\n');
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' } }));
});
after(async () => { await client?.close(); await gw.stop(); await up.close(); fs.rmSync(scanDir, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); });

test('get_secret in ask mode goes through the app approver', async () => {
  const r = await call('get_secret', { key: 'groq', reason: 'testing' });
  assert.match(text(r), /gsk_mcp_feature_secret/);
  const audit = await J('search_audit', { event: 'secret_access' });
  assert.equal(audit[0].ok, true);
  assert.ok(!JSON.stringify(audit).includes('gsk_mcp_feature_secret'));
});

test('vault writes from an agent go through the same approval dialog (and a denial stops them)', async () => {
  const n0 = vault.read().keys.length;
  const denied = await call('add_key', { secret: 'gsk_fakeDeniedWrite00000000000000000', name: 'deny-me' });
  assert.equal(denied.isError, true); assert.match(text(denied), /Not approved/);
  assert.equal(vault.read().keys.length, n0, 'nothing written when denied');
  const last = approvals.at(-1);
  assert.equal(last.action, 'add_key'); assert.match(last.summary, /Add a groq key/);
  assert.ok(!JSON.stringify(approvals).includes('gsk_fakeDeniedWrite'), 'the secret is never in the approval request');
  const okAdd = await J('add_key', { secret: 'gsk_fakeApprovedWrite0000000000000000', name: 'approved-key' });
  assert.equal(okAdd.added.name, 'approved-key');
  const ep = text(await call('get_universal_endpoint'));
  assert.ok(!ep.includes(vault.getSettings().universalKey), 'the universal key is never returned to an agent');
  vault.removeKey(okAdd.added.id);
});

test('usage_summary reports gateway traffic and cap status', async () => {
  const u = await J('usage_summary', { period: 'today' });
  assert.deepEqual(Object.keys(u.switches), ['count', 'tokens', 'cost', 'unknown']);
  assert.equal(u.total.requests, 1);
  assert.equal(u.byProvider.groq.tokensOut, 4);
  assert.equal(u.byAgent['Universal key'].requests, 1);
  assert.equal(u.caps.global.state, 'ok');
});

test('scoped key lifecycle over MCP', async () => {
  const c = await J('create_scoped_key', { label: 'cursor', providers: ['groq'], budgetUsd: 1, expiresInDays: 30 });
  assert.equal(approvals.at(-1).action, 'create_scoped_key');
  assert.match(c.scopedKey, /^ik-/);
  const list = await J('list_scoped_keys');
  assert.equal(list[0].label, 'cursor'); assert.equal(list[0].state, 'active');
  assert.ok(!JSON.stringify(list).includes(c.scopedKey) && list[0].hash === undefined);
  const r = await J('revoke_scoped_key', { key: 'cursor' });
  assert.ok(r.revokedAt);
  assert.equal((await J('list_scoped_keys'))[0].state, 'revoked');
});

test('create_scoped_key accepts a price tier', async () => {
  const c = await J('create_scoped_key', { label: 'tiered-agent', tier: 'cheap', budgetUsd: 2 });
  assert.equal(c.details.tier, 'cheap');
  assert.equal((await J('list_scoped_keys')).find(s => s.label === 'tiered-agent').tier, 'cheap');
});

test('scan_for_leaks masks findings; import_leaked_key stores a new one without touching the file', async () => {
  const before = fs.readFileSync(path.join(scanDir, 'notes.env'), 'utf8');
  const s = await J('scan_for_leaks', { paths: [scanDir] });
  assert.ok(!text(await call('scan_for_leaks', { paths: [scanDir] })).includes('fakemcpleak0000000'));
  const cer = s.findings.find(f => f.provider === 'cerebras');
  assert.ok(cer && !cer.vaultKey);
  assert.ok(s.findings.some(f => f.vaultKey === 'groq'), 'copy of a vault key is flagged');
  const imp = await J('import_leaked_key', { file: cer.file, line: cer.line });
  assert.equal(imp.added.provider, 'cerebras');
  assert.equal(fs.readFileSync(path.join(scanDir, 'notes.env'), 'utf8'), before);
  assert.equal((await call('import_leaked_key', { file: cer.file, line: cer.line })).isError, true, 'already stored');
});

test('rotation reminders over MCP', async () => {
  await J('set_key_rotation', { key: 'groq', expiresAt: new Date(Date.now() + 2 * 86400000).toISOString(), rotateEveryDays: 90 });
  const due = await J('key_reminders', {});
  assert.equal(due[0].name, 'groq'); assert.equal(due[0].kind, 'expires');
  assert.equal(due[0].keyPageUrl, 'https://console.groq.com/keys');
  const h = await J('health_report', {});
  assert.equal(h.reminders.length, 1);
});

test('routes, cache and audit tools', async () => {
  const routes = await J('get_model_routes');
  assert.deepEqual(routes.map(r => r.alias).sort(), ['ik:best', 'ik:cheap', 'ik:fast', 'ik:free', 'ik:uncensored']);
  assert.equal(routes.find(r => r.alias === 'ik:free').targets[0].provider, 'groq');
  const set = await J('set_model_routes', { alias: 'ik:fast', entries: [{ provider: 'groq', model: 'llama-3.1-8b-instant' }] });
  assert.equal(set.custom, true); assert.equal(set.targets[0].model, 'llama-3.1-8b-instant');
  assert.equal((await J('set_model_routes', { alias: 'ik:fast', entries: [] })).custom, false);
  const bad = await client.callTool({ name: 'set_model_routes', arguments: { alias: 'ik:fast', entries: [{ provider: 'mistral' }] } });
  assert.equal(bad.isError, true, 'providers without a saved key are refused');
  const badChain = await client.callTool({ name: 'set_fallback_chain', arguments: { entries: [{ key: 'no-such-key' }] } });
  assert.equal(badChain.isError, true, 'the chain only takes saved keys');
  const c = await J('configure_cache', { enabled: true, ttlSeconds: 120 });
  assert.equal(c.settings.enabled, true);
  assert.equal((await J('cache_stats')).settings.ttlSeconds, 120);
  const a = await J('search_audit', { provider: 'groq', event: 'request' });
  assert.equal(a.length, 1); assert.equal(a[0].tokensIn, 3);
});

test('guardrails MCP reads and tightens directly, but always asks before loosening', async () => {
  const n = approvals.length;
  vault.updateSettings({ secretAccess: 'on' }); // This must not bypass guardrail approval.
  assert.deepEqual(await J('configure_guardrails'), { secrets: 'log', pii: 'off', injection: 'log' });
  assert.equal((await J('configure_guardrails', { secrets: 'block' })).secrets, 'block');
  assert.equal(approvals.length, n);
  gw.setApprover(async info => { approvals.push(info); return { approved: false, reason: 'test denial' }; });
  try {
    assert.equal((await call('configure_guardrails', { secrets: 'off' })).isError, true);
    assert.equal(approvals.at(-1).action, 'change_guardrails');
    assert.equal((await J('configure_guardrails')).secrets, 'block');
    gw.setApprover(async info => { approvals.push(info); return { approved: true, reason: 'test approval' }; });
    assert.equal((await J('configure_guardrails', { secrets: 'log' })).secrets, 'log');
    assert.equal(approvals.length, n + 2);
  } finally {
    vault.updateSettings({ secretAccess: 'ask' });
    gw.setApprover(null);
  }
});
