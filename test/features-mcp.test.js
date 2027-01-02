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
  assert.deepEqual(await J('configure_guardrails'), { secrets: 'block', pii: 'redact', injection: 'log' });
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

// The app stays usable while a request waits for Allow, so a setting can change under it. What was approved
// described the old setting: the newer change must win, and the agent must hear that nothing was saved.
test('an approved change is not saved over a setting that changed while the request was open', async () => {
  const keyId = vault.getKey('groq').id;
  const combo = (name, model) => ({ name, strategy: 'priority', targets: [{ keyId, model, weight: 1 }] });
  const setCombos = (...list) => vault.updateSettings({ combos: list });
  const combos = () => vault.getSettings().combos;
  const whileOpen = async (change, name, args) => {
    let asked = 0;
    gw.setApprover(async () => { asked++; change(); return { approved: true, reason: 'test approval' }; });
    const r = await call(name, args);
    assert.equal(asked, 1, `${name} asked`);
    return r;
  };
  const refused = (r) => { assert.equal(r.isError, true, text(r)); assert.match(text(r), /changed while this request was pending/); };
  const before = structuredClone(vault.getSettings());
  try {
    vault.updateSettings({ cache: { enabled: true, ttlSeconds: 60, maxMb: 50 } });
    refused(await whileOpen(() => vault.updateSettings({ cache: { enabled: false } }), 'configure_cache', { ttlSeconds: 7200 }));
    assert.equal(vault.getSettings().cache.enabled, false, 'the cache stays off');
    assert.equal(vault.getSettings().cache.ttlSeconds, 60);

    const edit = { name: 'work', targets: [{ key: 'groq', model: 'agent' }] };
    setCombos(combo('work', 'old'));
    refused(await whileOpen(() => setCombos(combo('work', 'person')), 'set_combo', edit));
    assert.equal(combos()[0].targets[0].model, 'person');

    setCombos();
    refused(await whileOpen(() => setCombos(combo('work', 'person')), 'set_combo', edit));
    assert.equal(combos()[0].targets[0].model, 'person', 'a combo made meanwhile is not replaced');

    setCombos(combo('work', 'old'));
    refused(await whileOpen(() => setCombos(combo('work', 'person')), 'delete_combo', { name: 'work' }));
    assert.equal(combos().length, 1);

    setCombos(combo('work', 'old'));
    assert.ok(!(await whileOpen(() => setCombos(combo('work', 'old'), combo('other', 'person')), 'set_combo', edit)).isError);
    assert.deepEqual(combos().map(c => [c.name, c.targets[0].model]), [['work', 'agent'], ['other', 'person']], 'a change to another combo is kept');

    const route = { alias: 'ik:fast', entries: [{ provider: 'groq', model: 'agent' }] };
    const person = [{ provider: 'groq', model: 'person' }];
    refused(await whileOpen(() => vault.updateSettings({ routes: { 'ik:fast': person } }), 'set_model_routes', route));
    assert.deepEqual(vault.getSettings().routes['ik:fast'], person);
    assert.ok(!(await whileOpen(() => vault.updateSettings({ routes: { 'ik:fast': person, 'ik:best': person } }), 'set_model_routes', route)).isError);
    assert.equal(vault.getSettings().routes['ik:fast'][0].model, 'agent');
    assert.deepEqual(vault.getSettings().routes['ik:best'], person, 'a change to another alias is kept');
  } finally {
    vault.mutate(d => { for (const k of ['cache', 'combos', 'routes']) { if (before[k] === undefined) delete d.settings[k]; else d.settings[k] = before[k]; } });
    gw.setApprover(null);
  }
});

test('a route is not saved for a key deleted while the request was open', async () => {
  const k = vault.addKey({ name: 'short-lived', provider: 'mistral', secret: 'fakeMistralKey000000000000000000' });
  gw.setApprover(async () => { vault.mutate(d => { d.keys = d.keys.filter(x => x.id !== k.id); }); return { approved: true, reason: 'test approval' }; });
  try {
    const r = await call('set_model_routes', { alias: 'ik:fast', entries: [{ provider: 'mistral', model: 'm' }] });
    assert.equal(r.isError, true); assert.match(text(r), /No saved key for provider/);
    assert.equal(vault.getSettings().routes?.['ik:fast'], undefined);
  } finally { gw.setApprover(null); }
});

test('an approved chain is not saved over a chain that changed while the request was open', async () => {
  const groq = vault.getKey('groq').id;
  const before = [1, 2].map(slot => vault.getChain(undefined, slot).map(c => ({ keyId: c.keyId, model: c.model })));
  const models = (slot) => vault.getChain(undefined, slot).map(c => c.model);
  const run = (change) => {
    gw.setApprover(async () => { change(); return { approved: true, reason: 'test approval' }; });
    return call('set_fallback_chain', { entries: [{ key: 'groq', model: 'agent' }] });
  };
  try {
    vault.setChain([{ keyId: groq, model: 'old' }]);
    const r = await run(() => vault.setChain([{ keyId: groq, model: 'person' }]));
    assert.equal(r.isError, true, text(r)); assert.match(text(r), /changed while this request was pending/);
    assert.deepEqual(models(1), ['person']);
    assert.ok(!(await run(() => vault.setChain([{ keyId: groq, model: 'person' }], 2))).isError, 'another universal key’s chain does not matter');
    assert.deepEqual([models(1), models(2)], [['agent'], ['person']]);
    vault.mutate(d => { d.chain.push({ keyId: 'deleted-key', model: '' }); });
    assert.ok(!(await run(() => {})).isError, 'a leftover entry of a deleted key does not count as a change');
  } finally {
    before.forEach((chain, i) => vault.setChain(chain, i + 1));
    gw.setApprover(null);
  }
});

test('approval dialogs disclose scoped-key limits, chain models, outside paths, combo renames, and import addToChain', async () => {
  const { approvalText } = await import('../src/core/approval-text.js');
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-mcp-outside-'));
  const deepA = path.join(outsideDir, 'a'.repeat(180));
  const deepB = path.join(outsideDir, 'b'.repeat(180));
  fs.mkdirSync(deepA, { recursive: true });
  fs.mkdirSync(deepB, { recursive: true });
  const leakFile = path.join(outsideDir, 'secret.env');
  fs.writeFileSync(leakFile, 'CEREBRAS_API_KEY=csk-fakemcpoutside0000000000000000\n');
  const seen = [];
  gw.setApprover(async (info) => { seen.push(info); return { approved: info.action !== 'scan_folders' || !info.lines?.some(l => l.includes('secret.env')), reason: 'test' }; });
  try {
    // 1. create_scoped_key discloses models, budgetPeriod, and expiry
    const sc = await call('create_scoped_key', { label: 'scoped-full', providers: ['groq'], models: ['llama-3.3-*'], budgetUsd: 5, budgetPeriod: 'daily', expiresAt: '2027-06-01T00:00:00Z' });
    assert.ok(!sc.isError, text(sc));
    const scDetail = approvalText(seen.at(-1)).detail;
    assert.match(scDetail, /llama-3\.3-\*/);
    assert.match(scDetail, /daily/);
    assert.match(scDetail, /2027-06-01T00:00:00Z/);

    // 2. set_fallback_chain discloses model overrides without truncation
    const ch = await call('set_fallback_chain', { entries: [{ key: 'groq', model: 'llama-3.3-70b-versatile' }] });
    assert.ok(!ch.isError, text(ch));
    assert.match(approvalText(seen.at(-1)).detail, /groq \/ llama-3\.3-70b-versatile/);

    // 3. scan_for_leaks lists all outside folders even past 300 chars
    const scLeak = await call('scan_for_leaks', { paths: [deepA, deepB] });
    assert.ok(!scLeak.isError, text(scLeak));
    const scanDetail = approvalText(seen.at(-1)).detail;
    assert.ok(scanDetail.includes('a'.repeat(180)) && scanDetail.includes('b'.repeat(180)));

    // 4. import_leaked_key refuses before reading an outside file when scan_folders is denied
    const deniedImport = await call('import_leaked_key', { file: leakFile, line: 1 });
    assert.equal(deniedImport.isError, true);
    assert.match(text(deniedImport), /Not approved/);
    assert.equal(seen.at(-1).action, 'scan_folders', 'asked for folder scan before reading file');

    // When allowed, import_leaked_key discloses addToChain
    gw.setApprover(async (info) => { seen.push(info); return { approved: true, reason: 'test' }; });
    const imp = await J('import_leaked_key', { file: leakFile, line: 1, addToChain: true });
    assert.equal(imp.added.provider, 'cerebras');
    assert.match(approvalText(seen.at(-1)).detail, /append to universal key 1 chain/);

    // 5. set_combo discloses previousName when renaming
    const c1 = await call('set_combo', { name: 'combo-a', targets: [{ key: 'groq', model: 'm1' }] });
    assert.ok(!c1.isError, text(c1));
    const c2 = await call('set_combo', { name: 'combo-b', previousName: 'combo-a', targets: [{ key: 'groq', model: 'm2' }] });
    assert.ok(!c2.isError, text(c2));
    const comboDetail = approvalText(seen.at(-1)).detail;
    assert.match(comboDetail, /Existing combo: combo-a/);
    assert.match(comboDetail, /Combo: combo-b/);

    // 6. models: [''] shows "Models: all models" instead of dropping the line
    const blankModels = await call('create_scoped_key', { label: 'blank-models', models: [''] });
    assert.ok(!blankModels.isError, text(blankModels));
    assert.match(approvalText(seen.at(-1)).detail, /Models: all models/);

    // 7. Over 60 outside paths are all preserved (not clipped at 60), and long paths split without dropping tail
    const many = Array.from({ length: 65 }, (_, i) => path.join(outsideDir, `dir-${i}-${'x'.repeat(20)}`));
    many.forEach(p => fs.mkdirSync(p, { recursive: true }));
    const longPath = path.join(outsideDir, 'p'.repeat(180), `TAIL_${'z'.repeat(180)}_END`);
    fs.mkdirSync(longPath, { recursive: true });
    const manyScan = await call('scan_for_leaks', { paths: [...many, longPath] });
    assert.ok(!manyScan.isError, text(manyScan));
    const manyDetail = approvalText(seen.at(-1)).detail;
    assert.ok(manyDetail.includes('dir-64-'), 'folder 65 reaches approval dialog');
    assert.ok(manyDetail.includes('_END'), 'tail of >320-char path is preserved');

    // 8. >200 approval lines are refused cleanly before asking rather than truncated
    const tooMany = Array.from({ length: 205 }, (_, i) => path.join(outsideDir, `too-many-${i}`));
    const refusedHuge = await call('scan_for_leaks', { paths: tooMany });
    assert.equal(refusedHuge.isError, true);
    assert.match(text(refusedHuge), /Too many items to display cleanly/);
  } finally {
    gw.setApprover(null);
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});
