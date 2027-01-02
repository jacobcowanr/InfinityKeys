// The tools an approved remote connection may use. These tests pin what may leave this computer.
import test, { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

tempHome();
const { Vault, maskSecret } = await import('../src/core/vault.js');
const { vaultFile } = await import('../src/core/paths.js');
const { PASSPHRASE_REQUIRED } = await import('../src/core/crypto.js');
const { recordUsage } = await import('../src/core/usage.js');
const { createApprovalLimiter } = await import('../src/core/gateway.js');
const { approvalText } = await import('../src/core/approval-text.js');
const { ERRORS } = await import('../src/core/remote-protocol.js');
const { addConnection, markLinked, removeConnection, setRemote } = await import('../src/core/remote-connections.js');
const { REMOTE_TOOLS, remoteToolsContract, createRemoteTools } = await import('../src/core/remote-tools.js');

// Fake values. None of them follow a real key format beyond the prefix.
const SECRET = { a: 'fake-secret-alpha-0123456789', b: 'fake-secret-bravo-0123456789', old: 'fake-secret-previous-012345', c: 'fake-secret-charlie-01234567' };
const PLAN = { accessToken: 'plan-access-token-012345', refreshToken: 'plan-refresh-token-012345', idToken: 'plan-id-token-0123456789' };
const CLOUD = { accessKeyId: 'cloud-access-id-0123', secretAccessKey: 'cloud-secret-access-0123', apiToken: 'cloud-api-token-012345', accountId: 'cloud-account-id-0123', bucket: 'private-bucket-name', endpoint: 'https://private-endpoint.example' };
const OAUTH = { accessToken: 'oauth-access-token-0123', refreshToken: 'oauth-refresh-token-0123', clientId: 'oauth-client-id-0123', clientSecret: 'oauth-client-secret-0123' };
const WEBHOOK = 'https://hooks.example/private-webhook-path';
const TEXTS = ['private-note', 'private-tag', 'private-purpose', 'https://private-base.example/v1', 'private-status-words', 'https://private-page.example', 'Private Person Laptop', 'person@example.com', 'private-cloud-name', 'private-token-name'];
const START = Date.parse('2026-12-31T12:00:00Z');

const SAMPLE_ARGS = {
  list_keys: {}, health_report: {}, get_fallback_chain: {}, usage_summary: { period: 'all' }, key_reminders: { withinDays: 365 },
  gateway_doctor: {}, list_free_providers: {}, check_all_keys: {}, set_fallback_chain: { entries: [{ key: 'B', model: 'model-b' }] }, get_change_result: { requestId: 'r_unknown' }
};
const CID = `c_${'A'.repeat(22)}`;
const CONNECTION = { id: CID, name: 'Composio', redirectHost: 'backend.composio.dev' };
/** A linked connection in the vault, as the app would have it. */
const link = (id = CID, access = 'manage') => { addConnection(vault, { id, name: CONNECTION.name, redirectHost: CONNECTION.redirectHost, access }); markLinked(vault, id); setRemote(vault, { on: true }); };

let vault, tools, ids, answer, asked, clock, limiter, PRIVATE_VALUES, checkAll;
const down = async () => { throw new Error('offline in tests'); };
const make = (over = {}) => createRemoteTools({ vault, limiter, now: () => clock, fetchImpl: down, checkAll: (...a) => checkAll(...a),
  approver: (info) => { asked.push(info); return new Promise(r => { answer = r; }); }, ...over });
const run = (tool, args = {}, { access = 'view', locked = false, viewWhileLocked = false, connection = {} } = {}) =>
  tools.run({ connection: { ...CONNECTION, access, ...connection }, tool, args, locked, viewWhileLocked });
const manage = (tool, args, over = {}) => run(tool, args, { access: 'manage', ...over });
const change = (entries, over = {}, universal) => manage('set_fallback_chain', { entries, ...(universal ? { universal } : {}) }, over);
const result = (requestId, over) => manage('get_change_result', { requestId }, over);
const chainNames = (slot = 1) => vault.getChain(undefined, slot).map(c => c.name);
const settle = async (v) => { answer(v); await new Promise(r => setImmediate(r)); };
const allow = () => settle({ approved: true, reason: 'approved in the app' });

beforeEach(() => {
  fs.rmSync(vaultFile(), { force: true });
  vault = new Vault().init();
  const add = (name, secret) => vault.addKey({ name, provider: 'groq', secret, tags: ['private-tag'], notes: 'private-note', purpose: 'private-purpose',
    environment: 'prod', baseUrl: 'https://private-base.example/v1', keyPageUrl: 'https://private-page.example', expiresAt: '2027-01-10' }).id;
  ids = { A: add('A', SECRET.old), B: add('B', SECRET.b), C: add('C', SECRET.c) };
  vault.updateKey(ids.A, { secret: SECRET.a });   // the earlier secret stays in the key's history
  vault.addCredential({ provider: 'cloudflare-r2', name: 'private-cloud-name', fields: CLOUD, notes: 'private-note' });
  vault.addOAuthToken({ provider: 'custom', name: 'private-token-name', fields: OAUTH, notes: 'private-note' });
  const unique = vault.createScopedKey({ label: 'Private Person Laptop' });
  vault.setChain([{ keyId: ids.A, model: 'model-a' }]);
  vault.mutate(d => {
    for (const k of d.keys) k.status = { state: k.name === 'C' ? 'invalid' : 'valid', checkedAt: '2026-12-31T11:00:00.000Z', httpStatus: 401, latencyMs: 5, message: `private-status-words ${k.secret.slice(0, 14)}` };
    d.chatgptPlan = { hostId: 'private-host-id', activeId: 'p', accounts: [{ id: 'p', email: 'person@example.com', ...PLAN }] };
    d.settings.alerts = { webhookUrl: WEBHOOK };
    d.settings.network = { ...d.settings.network, accessKey: 'private-network-access-key' };
  });
  const d = vault.read();
  PRIVATE_VALUES = [...Object.values(SECRET), ...Object.values(SECRET).map(maskSecret), ...Object.values(PLAN), ...Object.values(CLOUD), ...Object.values(OAUTH), ...TEXTS, WEBHOOK,
    unique.key, unique.scoped.id, d.settings.universalKey, ...d.universals.map(u => u.key), 'private-network-access-key', 'private-host-id', SECRET.a.slice(0, 14)];
  recordUsage({ keyId: ids.A, provider: 'groq', model: 'model-a', agent: unique.scoped.id, tokensIn: 100, tokensOut: 20, cost: 0.12345678, ok: true });
  asked = []; answer = null; clock = START; limiter = createApprovalLimiter({ now: () => clock }); link();
  checkAll = async (_v, { onResult }) => { for (const k of vault.read().keys) onResult({ id: k.id, name: k.name, provider: k.provider, ...k.status }); };
  tools = make();
});

// ---------------------------------------------------------------- nothing private leaves

for (const name of Object.keys(SAMPLE_ARGS)) test(`${name} sends no private value`, async () => {
  const r = await manage(name, SAMPLE_ARGS[name]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const out = JSON.stringify(r);
  for (const bad of PRIVATE_VALUES) assert.ok(!out.includes(bad), `${name} sent ${bad}`);
});

test('the leak tests cover every tool the app answers', () => {
  assert.deepEqual(REMOTE_TOOLS.filter(t => t.answeredBy === 'app').map(t => t.name).sort(), Object.keys(SAMPLE_ARGS).sort());
});

test('a field added to the vault later is not sent', async () => {
  vault.mutate(d => { d.keys[0].futureField = 'future-private-value'; });
  for (const name of Object.keys(SAMPLE_ARGS)) assert.ok(!JSON.stringify(await manage(name, SAMPLE_ARGS[name])).includes('future-private-value'), name);
});

test('a secret used as a key name is hidden', async () => {
  vault.mutate(d => { d.keys[0].name = `Work ${d.keys[0].secret}`; });
  assert.equal((await run('list_keys')).data.keys[0].name, 'Work [hidden]');
});

test('every other kind of stored secret is hidden from a name too', async () => {
  const hidden = [SECRET.b, SECRET.old, CLOUD.accessKeyId, CLOUD.secretAccessKey, CLOUD.apiToken, OAUTH.accessToken, OAUTH.refreshToken, OAUTH.clientSecret, ...Object.values(PLAN), WEBHOOK, vault.read().settings.universalKey];
  for (const secret of hidden) {
    vault.mutate(d => { d.keys[0].name = `x ${secret} y`; });
    assert.equal((await run('list_keys')).data.keys[0].name, 'x [hidden] y', secret);
  }
});

test('when one secret contains another, no part of the longer one is left', async () => {
  vault.mutate(d => { d.keys[1].secret = 'short-secret-1'; d.keys[2].secret = 'short-secret-1-and-the-rest'; d.keys[0].name = 'n short-secret-1-and-the-rest'; });
  assert.equal((await run('list_keys')).data.keys[0].name, 'n [hidden]');
});

test('part of a secret in a name is hidden too', async () => {
  const cases = [[SECRET.a.slice(0, 20), '[hidden]'], [`Work ${SECRET.b.slice(5, 17)} x`, 'Work [hidden] x'], [`${SECRET.a.slice(4)} ${SECRET.b.slice(6, 25)}`, '[hidden] [hidden]'], [CLOUD.secretAccessKey.slice(0, 15), '[hidden]'],
    [SECRET.b.slice(5, 16), SECRET.b.slice(5, 16)], ['Groq main key for work', 'Groq main key for work']];
  for (const [name, shown] of cases) { vault.mutate(d => { d.keys[0].name = name; }); assert.equal((await run('list_keys')).data.keys[0].name, shown, name); }
});

test('12 characters in a row of a secret are hidden even across punctuation', async () => {
  const secret = 'alpha-beta:gamma-delta/epsilon';
  vault.mutate(d => { d.keys[0].secret = secret; });
  for (const [name, shown] of [[`Word ${secret} end`, 'Word [hidden] end'], [`n ${secret.slice(0, 24)} x`, 'n [hidden] x'],
    [`n ${secret.slice(8, 29)} x`, 'n [hidden] x'], [`n ${secret.slice(2, 17)} x`, 'n [hidden] x'], [`n ${secret.slice(5, 16)} x`, `n ${secret.slice(5, 16)} x`]]) {
    vault.mutate(d => { d.keys[0].name = name; });
    assert.equal((await run('list_keys')).data.keys[0].name, shown, name);
  }
});
test('a short whole secret is hidden when it stands alone as a word', async () => {
  vault.mutate(d => { d.keys[0].secret = 'abc1234'; });
  vault.mutate(d => { d.keys[0].name = 'team abc1234'; });
  assert.equal((await run('list_keys')).data.keys[0].name, 'team [hidden]');
  vault.mutate(d => { d.keys[0].name = 'xabc1234y'; });
  assert.equal((await run('list_keys')).data.keys[0].name, 'xabc1234y', 'inside a longer word it is not the secret by itself');
});
test('a short secret that is an ordinary word does not blank out fixed values or give itself away', async () => {
  vault.mutate(d => { d.keys.find(k => k.id === ids.A).secret = 'valid'; d.keys.find(k => k.id === ids.B).secret = 'groq'; });
  const keys = (await run('list_keys')).data.keys;
  assert.deepEqual(keys.map(k => [k.name, k.provider, k.state]), [['A', 'groq', 'valid'], ['B', 'groq', 'valid'], ['C', 'groq', 'invalid']]);
  assert.equal((await run('health_report')).data.counts.valid, 2);
  for (const e of (await run('get_fallback_chain')).data.entries) assert.equal(e.provider, 'groq');
  const usage = (await run('usage_summary', { period: 'all' })).data;
  assert.equal(usage.byProvider[0].provider, 'groq');
  assert.ok(usage.byModel.some(r => r.model === 'groq/model-a' && r.requests >= 1), JSON.stringify(usage.byModel));
  assert.ok(!JSON.stringify(usage).includes('[hidden]'), 'no provider or model name is blanked out');
  // A person still cannot type one of them into a key name or environment unseen.
  vault.mutate(d => { d.keys[0].name = 'team valid'; d.keys[0].environment = 'groq'; });
  const [first] = (await run('list_keys')).data.keys;
  assert.deepEqual([first.name, first.environment, first.provider], ['team [hidden]', '[hidden]', 'groq']);
});
test('an old Composio key still in settings is hidden too', async () => {
  vault.mutate(d => { d.settings.composioApiKey = 'old-composio-secret-0123456789'; d.keys[0].name = 'x old-composio-secret-0123456789 y'; });
  assert.equal((await run('list_keys')).data.keys[0].name, 'x [hidden] y');
});
test('a saved web address does not blank out ordinary addresses', async () => {
  const all = (await run('list_free_providers')).data.providers;
  vault.mutate(d => { d.settings.alerts = { webhookUrl: `${all[0].signupUrl}/hooks/abcdefghijklmnop` }; });
  assert.deepEqual((await run('list_free_providers')).data.providers, all);
});

test('a secret used as a model name is hidden in the chain and in usage', async () => {
  vault.mutate(d => { d.chain[0].model = SECRET.a; });
  recordUsage({ keyId: ids.A, provider: 'groq', model: SECRET.a, tokensIn: 1, tokensOut: 1, cost: 0, ok: true });
  assert.equal((await run('get_fallback_chain')).data.entries[0].model, '[hidden]');
  assert.ok(!JSON.stringify(await run('usage_summary', { period: 'all' })).includes(SECRET.a));
});

// ---------------------------------------------------------------- the exact fields

const fields = (o) => Object.keys(o).sort();
test('list_keys: the exact fields', async () => {
  const { data } = await run('list_keys');
  assert.deepEqual(fields(data), ['keys']);
  assert.deepEqual(data.keys[0], { id: ids.A, name: 'A', provider: 'groq', environment: 'prod', lifecycle: 'active', state: 'valid', checkedAt: '2026-12-31T11:00:00.000Z', inChain: true, chainPosition: 1 });
  assert.deepEqual([data.keys[1].inChain, data.keys[1].chainPosition], [false, null]);
});

test('list_keys filters by provider and state', async () => {
  assert.deepEqual((await run('list_keys', { state: 'invalid' })).data.keys.map(k => k.name), ['C']);
  assert.deepEqual((await run('list_keys', { provider: 'openai' })).data.keys, []);
});

test('health_report: the exact fields', async () => {
  const { data } = await run('health_report');
  assert.deepEqual(fields(data), ['chain', 'counts', 'gateway24h', 'generatedAt', 'issues', 'needReplacing']);
  assert.deepEqual(data.chain, [{ position: 1, name: 'A', provider: 'groq', model: 'model-a', state: 'valid' }]);
  assert.deepEqual(data.needReplacing, [{ name: 'C', provider: 'groq', state: 'invalid', chainPosition: null }]);
  assert.deepEqual(fields(data.gateway24h), ['allFailed', 'failovers', 'noCandidates', 'served']);
  assert.deepEqual(fields(data.counts), ['error', 'invalid', 'no_credits', 'provider_down', 'rate_limited', 'retired', 'total', 'unchecked', 'valid']);
});

test('get_fallback_chain: the exact fields, for each universal key', async () => {
  vault.setChain([{ keyId: ids.B, model: '' }], 2);
  assert.deepEqual((await run('get_fallback_chain')).data, { universal: 1, entries: [{ position: 1, keyId: ids.A, name: 'A', provider: 'groq', model: 'model-a', state: 'valid' }] });
  assert.deepEqual((await run('get_fallback_chain', { universal: 2 })).data, { universal: 2, entries: [{ position: 1, keyId: ids.B, name: 'B', provider: 'groq', model: '', state: 'valid' }] });
});

test('usage_summary: the exact fields, and a deleted key has no name or ID', async () => {
  const ledger = await import('../src/core/usage.js');
  fs.rmSync((await import('../src/core/paths.js')).usageFile(), { force: true });
  const at = new Date(clock).toISOString();   // the day these tests pretend it is
  recordUsage({ at, keyId: ids.A, provider: 'groq', model: 'model-a', tokensIn: 100, tokensOut: 20, cost: 0.12345678, ok: true });
  recordUsage({ at, keyId: 'gone-key-id', provider: 'groq', model: 'model-a', tokensIn: 1, tokensOut: 2, cost: 0, ok: true });
  assert.equal(ledger.usageSummary('today', { now: clock }).total.requests, 2);
  const { data } = await run('usage_summary');
  assert.deepEqual(fields(data), ['byKey', 'byModel', 'byProvider', 'note', 'period', 'total']);
  assert.equal(data.period, 'today');
  assert.deepEqual(data.total, { requests: 2, inputTokens: 101, outputTokens: 22, cost: 0.1235 });
  assert.deepEqual(data.byProvider, [{ provider: 'groq', requests: 2, inputTokens: 101, outputTokens: 22, cost: 0.1235 }]);
  assert.deepEqual(data.byModel, [{ model: 'groq/model-a', requests: 2, inputTokens: 101, outputTokens: 22, cost: 0.1235 }]);
  assert.deepEqual(data.byKey, [{ name: 'A', requests: 1, inputTokens: 100, outputTokens: 20, cost: 0.1235 }, { name: 'Deleted key', requests: 1, inputTokens: 1, outputTokens: 2, cost: 0 }]);
});

test('key_reminders: the exact fields', async () => {
  clock = new Date(2026, 11, 31, 12).getTime();   // 31 December wherever this runs
  const { data } = await run('key_reminders', { withinDays: 10 });
  assert.deepEqual(fields(data), ['reminders']);
  assert.equal(data.reminders.length, 3);
  assert.deepEqual(data.reminders[0], { name: 'A', provider: 'groq', kind: 'expires', dueAt: new Date(2027, 0, 10, 12).toISOString(), daysLeft: 10, overdue: false });
  assert.deepEqual((await run('key_reminders', { withinDays: 9 })).data.reminders, []);
});

test('gateway_doctor: the exact fields', async () => {
  const { data } = await run('gateway_doctor');
  assert.deepEqual(fields(data), ['chain', 'gateway', 'next', 'spend']);
  assert.equal(data.gateway, 'unreachable');
  assert.deepEqual(data.chain, { total: 1, valid: 1, unchecked: 0, limited: 0, unusable: 0 });
});

test('list_free_providers: the exact fields, and unreviewed companies are marked', async () => {
  const { data } = await run('list_free_providers');
  assert.deepEqual(fields(data), ['providers']);
  for (const p of data.providers) assert.deepEqual(fields(p), ['category', 'chainReady', 'freeTier', 'id', 'name', 'signupUrl', 'unverified']);
  const bundled = JSON.parse(fs.readFileSync(new URL('../data/providers.json', import.meta.url), 'utf8')).providers;
  const community = bundled.filter(p => p.free && p.source === 'freellmapi').map(p => p.id).sort();
  assert.ok(community.length > 0);
  assert.deepEqual(data.providers.filter(p => p.unverified).map(p => p.id).sort(), community);
  const groq = (await run('list_free_providers', { query: 'GROQ' })).data.providers;
  assert.ok(groq.some(p => p.id === 'groq') && groq.length < data.providers.length);
});

test('check_all_keys: the exact fields', async () => {
  const { data } = await manage('check_all_keys', {});
  assert.deepEqual(data, { finished: true, checked: 3, total: 3, results: [{ name: 'A', provider: 'groq', state: 'valid' }, { name: 'B', provider: 'groq', state: 'valid' }, { name: 'C', provider: 'groq', state: 'invalid' }] });
});

// ---------------------------------------------------------------- the rules

test('View only cannot use Manage tools', async () => {
  for (const t of ['check_all_keys', 'set_fallback_chain', 'get_change_result']) assert.deepEqual(await run(t, SAMPLE_ARGS[t]), { ok: false, code: 'view_only', message: ERRORS.view_only });
  assert.equal(asked.length, 0);
});

test('an access level the app does not know can only view', async () => {
  for (const access of [undefined, '', 'admin', 'Manage']) assert.equal((await run('check_all_keys', {}, { access })).code, 'view_only', String(access));
});

test('locked: refused by default; the opt-in opens View tools only', async () => {
  assert.equal((await run('list_keys', {}, { locked: true })).code, 'locked');
  assert.equal((await run('list_keys', {}, { locked: true, viewWhileLocked: true })).ok, true);
  for (const t of ['check_all_keys', 'set_fallback_chain', 'get_change_result'])
    assert.equal((await manage(t, SAMPLE_ARGS[t], { locked: true, viewWhileLocked: true })).code, 'locked', t);
  assert.equal(asked.length, 0);
});

test('local-only and unknown tools do not exist here', async () => {
  for (const t of ['get_secret', 'add_key', 'list_scoped_keys', 'connection_status', '__proto__', 'constructor', '', undefined]) assert.equal((await manage(t, {})).code, 'unknown_tool', String(t));
});

test('extra or wrong arguments are refused', async () => {
  const bad = [['list_keys', { includeSecrets: true }], ['list_keys', { state: 'nope' }], ['list_keys', null], ['list_keys', []], ['health_report', { x: 1 }], ['get_fallback_chain', { universal: 4 }],
    ['usage_summary', { period: '2026-12' }], ['key_reminders', { withinDays: 366 }], ['key_reminders', { withinDays: 1.5 }], ['set_fallback_chain', { entries: [] }],
    ['set_fallback_chain', { entries: Array.from({ length: 13 }, () => ({ key: 'B' })) }], ['set_fallback_chain', { entries: [{ key: 'B', baseUrl: 'https://x.example' }] }],
    ['set_fallback_chain', { entries: [{ key: 'B', model: 'two\nlines' }] }], ['set_fallback_chain', { entries: [{ key: 'B', model: 'm'.repeat(121) }] }], ['get_change_result', {}]];
  for (const [t, args] of bad) assert.equal((await manage(t, args)).code, 'bad_args', `${t} ${JSON.stringify(args)}`);
  assert.equal(asked.length, 0);
});

test('missing arguments mean none', async () => {
  assert.equal((await tools.run({ connection: { ...CONNECTION, access: 'view' }, tool: 'list_keys', locked: false })).ok, true);
});

test('an answer over 256 KB is refused, counted in bytes', async () => {
  vault.mutate(d => { d.keys = Array.from({ length: 700 }, (_, i) => ({ ...d.keys[0], id: `id-${i}`, name: '\u{1F511}'.repeat(80) })); });
  const r = await run('list_keys');   // about 230,000 characters, but well over 256 KB
  assert.deepEqual(r, { ok: false, code: 'too_large', message: ERRORS.too_large });
});

test('an error inside a tool never reaches the caller', async () => {
  tools = make({ vault: { read() { throw new Error(`cannot read ${SECRET.a}`); } } });
  assert.deepEqual(await run('list_keys'), { ok: false, code: 'failed', message: ERRORS.failed });
});

test('a vault that needs its passphrase answers as locked', async () => {
  tools = make({ vault: { read() { throw new Error(PASSPHRASE_REQUIRED); } } });
  assert.equal((await run('list_keys')).code, 'locked');
});

// ---------------------------------------------------------------- checking every key

test('check_all_keys answers in 15 s and runs once per 5 minutes', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    checkAll = (_v, { onResult }) => { onResult({ name: 'A', provider: 'groq', state: 'valid', message: 'private-status-words' }); return new Promise(() => {}); };
    const waiting = manage('check_all_keys', {});
    await Promise.resolve();
    mock.timers.tick(15_000);
    assert.deepEqual((await waiting).data, { finished: false, checked: 1, total: 3, results: [{ name: 'A', provider: 'groq', state: 'valid' }] });
  } finally { mock.timers.reset(); }
  assert.equal((await manage('check_all_keys', {}, { connection: { id: 'c_two' } })).code, 'too_many');
  clock += 5 * 60_000 - 1;
  assert.equal((await manage('check_all_keys', {})).code, 'too_many');
  clock += 1;
  checkAll = async () => {};
  assert.equal((await manage('check_all_keys', {})).ok, true);
});

test('the window is told when a check ends, even after the answer went out or when it failed', async () => {
  let told = 0, finish; tools = make({ onChange: () => { told++; } });
  await manage('check_all_keys', {}); assert.equal(told, 1);
  clock += 5 * 60_000; checkAll = async () => { throw new Error('halfway'); };
  await manage('check_all_keys', {}); assert.equal(told, 2, 'the keys checked before it failed have new results');
  clock += 5 * 60_000; checkAll = () => new Promise(r => { finish = r; });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const waiting = manage('check_all_keys', {});
    await Promise.resolve(); mock.timers.tick(15_000);
    assert.equal((await waiting).data.finished, false); assert.equal(told, 2);
  } finally { mock.timers.reset(); }
  finish(); await new Promise(r => setImmediate(r)); assert.equal(told, 3);
});

test('retired keys are not counted in the total', async () => {
  vault.updateKey(ids.C, { lifecycle: 'revoked' });
  checkAll = async () => {};
  assert.equal((await manage('check_all_keys', {})).data.total, 2);
});

test('a check that fails, early or late, is one plain error', async () => {
  checkAll = async () => { throw new Error(SECRET.a); };
  assert.deepEqual(await manage('check_all_keys', {}), { ok: false, code: 'failed', message: ERRORS.failed });
  clock += 5 * 60_000;
  let breakIt;
  checkAll = () => new Promise((_, no) => { breakIt = no; });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const waiting = manage('check_all_keys', {});
    await Promise.resolve();
    mock.timers.tick(15_000);
    assert.equal((await waiting).data.finished, false);
  } finally { mock.timers.reset(); }
  breakIt(new Error(SECRET.a));          // an unhandled rejection here would fail this file
  await new Promise(r => setImmediate(r));
});

// ---------------------------------------------------------------- changing the fallback chain

test('a change waits for Allow, even with raw secret access on', async () => {
  vault.updateSettings({ secretAccess: 'on' });
  const { data } = await change([{ key: 'B', model: 'model-b' }]);
  assert.deepEqual(fields(data), ['requestId', 'state']);
  assert.equal(data.state, 'waiting_for_approval');
  assert.deepEqual(chainNames(), ['A']);
  assert.equal((await result(data.requestId)).data.state, 'waiting_for_approval');
  await allow();
  assert.equal((await result(data.requestId)).data.state, 'allowed');
  assert.deepEqual(vault.getChain().map(c => [c.name, c.model]), [['B', 'model-b']]);
});

test('a change goes to the universal key that was asked for', async () => {
  await change([{ key: ids.B }], {}, 2);
  await allow();
  assert.deepEqual([chainNames(1), chainNames(2)], [['A'], ['B']]);
});

test('after Allow the window is told once, when the new chain is already saved; after Deny it is not', async () => {
  const seen = []; tools = make({ onChange: () => seen.push(chainNames()) });
  await change([{ key: 'B' }]); assert.deepEqual(seen, [], 'nothing has changed yet');
  await allow(); assert.deepEqual(seen, [['B']]);
  await change([{ key: 'A' }]); await settle({ approved: false, reason: 'denied in the app' });
  assert.deepEqual(seen, [['B']]);
});

test('deny, time out and locked leave the chain alone', async () => {
  for (const [reply, state] of [[{ approved: false, reason: 'denied in the app' }, 'denied'], [false, 'denied'], [{ approved: false, reason: 'timed out' }, 'timed_out'],
    [{ approved: false, reason: 'InfinityKeys is locked. Unlock it and ask again.' }, 'refused'], [undefined, 'denied'], [{ approved: 'yes' }, 'denied']]) {
    const { data } = await change([{ key: 'B' }]);
    await settle(reply);
    assert.equal((await result(data.requestId)).data.state, state, JSON.stringify(reply));
    assert.deepEqual(chainNames(), ['A']);
    clock += 10 * 60_000;   // past the pause after a denial, and past the limit on asking
  }
});

test('an approver that breaks leaves the chain alone and says nothing about why', async () => {
  tools = make({ approver: async () => { throw new Error(SECRET.a); } });
  const { data } = await change([{ key: 'B' }]);
  await new Promise(r => setImmediate(r));
  const r = await result(data.requestId);
  assert.equal(r.data.state, 'failed');
  assert.ok(!JSON.stringify(r).includes(SECRET.a));
  assert.deepEqual(chainNames(), ['A']);
  assert.equal(limiter.check({ action: 'other', requester: 'x', keyName: '' }), null, 'the next request can still ask');
});

test('remote connections together get half of the approval windows, so programs on this computer can always ask', async () => {
  const local = { action: 'read_secret', requester: 'an MCP agent', keyName: 'A' }, cids = Array.from({ length: 7 }, (_, i) => `c_${String(i + 1).repeat(22)}`);
  for (const id of cids) link(id);
  const ask = async (n) => (await change([{ key: 'B' }], { connection: { id: cids[n - 1], name: `App ${n}` } })).data;
  for (let n = 1; n <= 5; n++) { assert.equal((await ask(n)).state, 'waiting_for_approval'); await settle({ approved: false, reason: 'denied in the app' }); clock += 1000; }
  const sixth = await ask(6);
  assert.deepEqual([sixth.state, sixth.reason], ['refused', 'too many approval requests (max 5 per 10 minutes)']); assert.equal(asked.length, 5);
  assert.equal(limiter.check(local), null);
  clock += 10 * 60_000; assert.equal((await ask(7)).state, 'waiting_for_approval'); await allow();
});

test('a key deleted, edited or retired while the dialog is open fails cleanly', async () => {
  for (const edit of [() => vault.updateKey(ids.B, { baseUrl: 'https://elsewhere.example/v1' }), () => vault.updateKey(ids.B, { name: 'Renamed' }), () => vault.updateKey(ids.B, { name: 'B', lifecycle: 'revoked' }), () => vault.removeKey(ids.C)]) {
    const target = edit.toString().includes('ids.C') ? 'C' : 'B';
    const { data } = await change([{ key: ids[target] }]);
    await new Promise(r => setTimeout(r, 2));
    edit();
    await allow();
    assert.equal((await result(data.requestId)).data.state, 'failed', edit.toString());
    assert.deepEqual(chainNames(), ['A']);
    clock += 60_000;
  }
});

test('a health check while the dialog is open does not spoil the change', async () => {
  const { data } = await change([{ key: 'B' }]);
  vault.setStatus(ids.B, { state: 'rate_limited' });
  await allow();
  assert.equal((await result(data.requestId)).data.state, 'allowed');
});

test('a chain edited while the dialog is open is not overwritten', async () => {
  const { data } = await change([{ key: 'B' }]);
  vault.setChain([{ keyId: ids.C, model: 'mine' }]);
  await allow();
  assert.equal((await result(data.requestId)).data.state, 'failed');
  assert.deepEqual(chainNames(), ['C']);
});

test('Allow changes nothing if the connection was removed, switched off, downgraded or unlinked while the window was open', async () => {
  const undo = [id => removeConnection(vault, id), () => setRemote(vault, { on: false }),
    id => vault.mutate(d => { d.remote.connections.find(c => c.id === id).access = 'view'; }),
    id => vault.mutate(d => { d.remote.connections.find(c => c.id === id).linked = false; })];
  for (const [i, u] of undo.entries()) {
    const id = `c_${String(i + 1).repeat(22)}`; link(id);
    const { data } = await change([{ key: 'B' }], { connection: { id, name: 'App' } });
    assert.equal(data.state, 'waiting_for_approval');
    u(id); await allow();
    const r = await result(data.requestId, { connection: { id } });
    assert.equal(r.data.state, 'failed', u.toString());
    assert.equal(r.data.reason, 'The chain or a key changed while the request was open. Nothing was changed.');
    assert.deepEqual(chainNames(), ['A']);
    setRemote(vault, { on: true }); clock += 1000;
  }
});

test('a local approval request takes the dialog from a waiting remote change', async () => {
  const local = { action: 'read_secret', requester: 'an MCP agent', keyName: 'A' };
  let replaced = false;
  const { data } = await change([{ key: 'B' }]);
  assert.equal(data.state, 'waiting_for_approval');
  // The app's dialog closes as replaced when a local request takes the slot.
  limiter.whenReplaced(() => { replaced = true; answer({ approved: false, reason: 'Another request on this computer replaced it.' }); });
  assert.equal(limiter.check(local), null, 'the local request is not turned away');
  const localSlot = limiter.start();
  assert.equal(replaced, true, 'the waiting remote window was closed');
  await new Promise(r => setImmediate(r));
  assert.deepEqual((await result(data.requestId)).data, { state: 'refused', reason: 'Another request on this computer replaced it.' });
  assert.deepEqual(chainNames(), ['A']);
  assert.match(limiter.check(local) ?? '', /already waiting/, 'the remote finish left the local slot alone');
  limiter.finish(local, true, localSlot);
  assert.equal(limiter.check(local), null);
});

test('switching profile while the dialog is open changes neither profile', async () => {
  const { createProfile } = await import('../src/core/profiles.js');
  const { setActiveProfile, profileDir } = await import('../src/core/paths.js');
  const other = createProfile('Other');
  for (const f of ['vault.enc', 'master.key']) fs.copyFileSync(`${profileDir('default')}/${f}`, `${profileDir(other.id)}/${f}`);   // the hardest case: the same keys and chain
  const { data } = await change([{ key: 'B' }]);
  try {
    setActiveProfile(other.id);
    await allow();
    assert.equal((await result(data.requestId)).data.state, 'failed');
    assert.deepEqual(chainNames(), ['A']);
  } finally { setActiveProfile(null); }
  assert.deepEqual(chainNames(), ['A']);
});

test('changing the entries does not skip the pause after a denial', async () => {
  await change([{ key: 'B' }]);
  await settle(false);
  const { data } = await change([{ key: 'C' }, { key: 'B' }]);
  assert.equal(data.state, 'refused');
  assert.match(data.reason, /denied a moment ago/);
  assert.equal(asked.length, 1);
  assert.equal((await result(data.requestId)).data.state, 'refused');
});

test('only one dialog is open at a time', async () => {
  await change([{ key: 'B' }]);
  assert.equal((await change([{ key: 'C' }], { connection: { id: 'c_two', name: 'Other' } })).data.state, 'refused');
  assert.equal(asked.length, 1);
});

test('a chain with an unknown, ambiguous or unusable key never reaches the dialog', async () => {
  vault.addKey({ name: 'Same', provider: 'groq', secret: 'fake-secret-delta-0123456' });
  vault.addKey({ name: 'Same', provider: 'groq', secret: 'fake-secret-echo-01234567' });
  vault.addKey({ name: 'NoChat', provider: 'custom', secret: 'fake-secret-foxtrot-01234' });
  vault.updateKey(ids.C, { lifecycle: 'superseded' });
  for (const key of ['Nope', 'Same', 'NoChat', 'C']) assert.deepEqual(await change([{ key }]), { ok: false, code: 'bad_args', message: ERRORS.bad_args }, key);
  assert.equal((await change([{ key: 'B' }, { key: ids.B }])).code, 'bad_args', 'the same key twice');
  assert.equal(asked.length, 0);
});

test('another connection cannot read my result', async () => {
  const { data } = await change([{ key: 'B' }]);
  assert.deepEqual((await result(data.requestId, { connection: { id: 'c_two' } })).data, { state: 'unknown' });
});

test('a result is kept for 10 minutes', async () => {
  const { data } = await change([{ key: 'B' }]);
  await allow();
  clock += 10 * 60_000 - 1;
  assert.equal((await result(data.requestId)).data.state, 'allowed');
  clock += 1;
  assert.equal((await result(data.requestId)).data.state, 'unknown');
});

test('a flood of refused requests cannot push out the one that is waiting', async () => {
  const { data } = await change([{ key: 'B' }]);
  for (let i = 0; i < 60; i++) await change([{ key: 'C' }]);
  assert.equal((await result(data.requestId)).data.state, 'waiting_for_approval');
  await allow();
  assert.equal((await result(data.requestId)).data.state, 'allowed');
});

// ---------------------------------------------------------------- what the person is shown

test('the dialog gets the whole change: new order, models and removals', async () => {
  vault.setChain([{ keyId: ids.A, model: 'model-a' }, { keyId: ids.C, model: '' }]);
  await change([{ key: 'B', model: 'model-b' }, { key: 'A' }]);
  assert.equal(asked[0].action, 'set_chain');
  assert.equal(asked[0].requester, 'Composio');
  assert.equal(asked[0].keyName, '');
  assert.deepEqual(asked[0].lines, ['Access goes to: backend.composio.dev', 'New order for universal key 1:', '1. B (groq), model model-b', '2. A (groq), default model', 'Removed from the chain (1):', 'C (groq)']);
});

const addMany = (n, name) => Array.from({ length: n }, (_, i) => vault.addKey({ name: `${name} ${i}`, provider: 'groq', secret: `fake-many-${i}-0123456789` }).id);
test('a long change still fits a screen: models are whole, look-alikes are numbered, removals that do not fit are counted', async () => {
  const many = addMany(40, 'Long key name '.repeat(5).trim()), model = 'some-provider/a-long-model-name-70b-instruct';
  vault.setChain(many.map(keyId => ({ keyId, model: '' })));
  await change(many.slice(0, 12).map(key => ({ key, model })));
  const { lines } = asked[0], at = lines.indexOf('Removed from the chain (28):'), named = lines.slice(at + 1, -1);
  assert.equal(at, 14, 'all 12 entries come first');
  for (let i = 0; i < 12; i++) { const no = `K-${String(vault.getKey(many[i]).regNo).padStart(3, '0')}`; assert.ok(lines[i + 2].startsWith(`${i + 1}. Long key name`), lines[i + 2]); assert.ok(lines[i + 2].endsWith(`…, ${no} (groq), model ${model}`), lines[i + 2]); }
  assert.equal(lines.at(-1), `And ${28 - named.length} more. Only the keys in the new order stay.`); assert.ok(lines.length <= 23, `${lines.length} lines of up to two rows each`);
});
test('short removals are all named, and names stay whole while there is room', async () => {
  const long = 'Long key name '.repeat(5).trim(), many = addMany(8, long); vault.setChain(many.map(keyId => ({ keyId, model: '' }))); await change([{ key: many[0] }]);
  assert.equal(asked[0].lines.length, 11); assert.equal(asked[0].lines.at(-1), `${long} 7 (groq)`); assert.equal(asked[0].lines[3], 'Removed from the chain (7):');
});
test('a request too long to show whole is refused, and nobody is asked', async () => {
  const many = addMany(12, 'Key'), r = await change(many.map(key => ({ key, model: 'm'.repeat(120) })));
  assert.equal(r.ok, false); assert.equal(r.message, ERRORS.bad_args); assert.equal(asked.length, 0);
  assert.equal((await change(many.map(key => ({ key, model: 'm'.repeat(40) })))).ok, false, 'a model that drops to the next row whole takes that row too');
  assert.equal((await change(many.map(key => ({ key, model: 'O'.repeat(50) })))).ok, false, 'capitals are wide');
  assert.equal((await change(many.map(key => ({ key, model: 'O'.repeat(38) })))).ok, true, 'but not that wide');
  assert.equal((await change(many.slice(0, 3).map(key => ({ key, model: 'm'.repeat(120) })))).ok, true, 'a short one with the same models is fine');
});

test('keys that share a name are told apart in the dialog', async () => {
  vault.updateKey(ids.C, { name: 'B' });
  await change([{ key: ids.C }]);
  const no = vault.getKey(ids.C).regNo;
  assert.equal(asked[0].lines[2], `1. B, K-${String(no).padStart(3, '0')} (groq), default model`);
});

test('a long name cannot push the model out of the dialog', async () => {
  vault.updateKey(ids.B, { name: 'n'.repeat(300) });
  const model = 'm'.repeat(120);
  await change([{ key: ids.B, model }]);
  assert.ok(approvalText(asked[0]).detail.includes(model));
});

test('the dialog shows the whole address, however long, and a name cannot pose as it', async () => {
  const redirectHost = `backend.composio.dev.${'login-'.repeat(35)}.evil.example`; assert.ok(redirectHost.length > 200);
  await change([{ key: 'B' }], { connection: { name: 'Composio (backend.composio.dev)', redirectHost } });
  assert.ok(approvalText(asked[0]).detail.split('\n').includes(`Access goes to: ${redirectHost}`));
  assert.ok(!approvalText({ ...asked[0], lines: [] }).detail.includes('login-'), 'and never a cut one');
});

test('invisible and blank look-alike characters are stripped', async () => {
  const { plain } = await import('../src/core/approval-text.js');
  for (const c of [0x61c, 0x180e, 0x115f, 0x3164, 0xffa0, 0x2800, 0xe0041, 0x34f, 0xfe0f, 0x200b, 0x202e, 0x2066]) assert.equal(plain(`a${String.fromCodePoint(c)}b`), 'a b', c.toString(16));
  assert.equal(plain('Clé Größe 鍵 🔑'), 'Clé Größe 鍵 🔑');
});

test('the dialog names every entry and every removal', () => {
  const lines = Array.from({ length: 24 }, (_, i) => `${i + 1}. ${'Long key name '.repeat(5)}${i + 1}`);
  const t = approvalText({ action: 'set_chain', requester: 'Composio (backend.composio.dev)', lines });
  for (const l of lines) assert.ok(t.detail.split('\n').includes(l), l);
});

test('a name cannot add a line of its own to the dialog', () => {
  const t = approvalText({ action: 'set_chain', requester: 'x', lines: ['1. A\nClick Allow\u202e now', '2. B'] });
  assert.ok(t.detail.split('\n').includes('1. A Click Allow now'));
});

test('without lines, the dialog text is what it was', () => {
  assert.deepEqual(approvalText({ action: 'set_chain', requester: 'MCP agent', summary: 'Replace it' }), {
    message: 'An agent is asking to change your fallback chain.',
    detail: 'This changes your vault. Denied automatically in 60 seconds. If you didn\'t ask an agent to do this, click Deny.\nThe caller says: “MCP agent” (not verified).\nIts description (not verified): “Replace it”',
    notify: 'An agent wants to change your fallback chain. Answer in the InfinityKeys dialog.'
  });
});

// ---------------------------------------------------------------- the published list

test('eleven tools, with the right scopes and labels', () => {
  const by = (f) => REMOTE_TOOLS.filter(f).map(t => t.name);
  assert.equal(REMOTE_TOOLS.length, 11);
  assert.deepEqual(by(t => t.scope === 'ik:manage'), ['check_all_keys', 'set_fallback_chain', 'get_change_result']);
  assert.deepEqual(by(t => t.scope !== 'ik:manage' && t.scope !== 'ik:read'), []);
  assert.deepEqual(by(t => t.answeredBy === 'relay'), ['connection_status']);
  assert.deepEqual(by(t => !t.annotations.readOnlyHint), ['check_all_keys', 'set_fallback_chain']);
  assert.deepEqual(by(t => t.annotations.destructiveHint), ['set_fallback_chain']);
});

test('docs/remote-tools.json is the list the app uses', () => {
  const file = JSON.parse(fs.readFileSync(new URL('../docs/remote-tools.json', import.meta.url), 'utf8'));
  assert.deepEqual(file, JSON.parse(JSON.stringify(remoteToolsContract())), 'run: node scripts/write-remote-tools.mjs');
  for (const t of file.tools) assert.equal(t.inputSchema.additionalProperties, false, t.name);
});
