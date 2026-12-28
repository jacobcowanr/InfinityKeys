// Gateway tests for metering, caps, scoped keys, aliases, caching, approvals and audit. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome, mockServer } from './helpers.js';

let home, Vault, createGateway, requestApproval, usage, audit, paths, vault, gw, base, uk, paid, free, anth, ids = {};

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway, requestApproval } = await import('../src/core/gateway.js'));
  usage = await import('../src/core/usage.js');
  audit = await import('../src/core/audit.js');
  paths = await import('../src/core/paths.js');
  paid = await mockServer((req, body) => {
    const b = body ? JSON.parse(body) : {};
    if (b.stream) return { headers: { 'Content-Type': 'text/event-stream' }, stream: [`data: {"model":"${b.model}","choices":[{"delta":{"content":"hi"}}]}\n\n`, 'data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":500}}\n\n', 'data: [DONE]\n\n'] };
    return { body: { id: 'paid', model: b.model, n: Math.random(), usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } } };
  });
  free = await mockServer((req, body) => { const b = body ? JSON.parse(body) : {}; return { body: { id: 'free', model: b.model, usage: { prompt_tokens: 10, completion_tokens: 10 } } }; });
  anth = await mockServer(() => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [
    'data: {"type":"message_start","message":{"model":"claude-sonnet-4-5","usage":{"input_tokens":100,"output_tokens":1}}}\n\n',
    'data: {"type":"message_delta","usage":{"output_tokens":40}}\n\n'] }));
  vault = new Vault().init();
  ids.paid = vault.addKey({ name: 'paid-openai', provider: 'openai', secret: 'sk-fake-paid-000000000000', baseUrl: paid.url }).id;
  ids.free = vault.addKey({ name: 'free-groq', provider: 'groq', secret: 'gsk_fake_free_0000000000000', baseUrl: free.url }).id;
  ids.anth = vault.addKey({ name: 'claude', provider: 'anthropic', secret: 'sk-ant-fake-00000000000', baseUrl: anth.url }).id;
  vault.setChain([{ keyId: ids.paid, model: 'gpt-4o-mini' }, { keyId: ids.free, model: '' }]);
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault, approvalTimeoutMs: 300 });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); for (const s of [paid, free, anth]) await s.close(); fs.rmSync(home, { recursive: true, force: true }); });

const post = (p, body, key = uk, extra = {}) => fetch(base + p, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
const resetUsage = () => { fs.rmSync(paths.usageFile(), { force: true }); vault.updateSettings({ caps: { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: 'fallback', perKey: {} } }); };

test('meters tokens and estimated cost for JSON and streaming responses', async () => {
  resetUsage();
  const r = await post('/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.status, 200); await r.json();
  const s = usage.usageSummary('today');
  assert.equal(s.byKey[ids.paid].tokensIn, 1_000_000);
  assert.ok(Math.abs(s.byKey[ids.paid].cost - 0.75) < 1e-9, 'gpt-4o-mini list price');
  const st = await post('/v1/chat/completions', { stream: true, messages: [] });
  assert.match(await st.text(), /\[DONE\]/);
  assert.equal(usage.usageSummary('today').byKey[ids.paid].tokensOut, 1_000_500, 'stream usage counted');
  const a = await post('/anthropic/v1/messages', { model: 'claude-sonnet-4-5', stream: true, messages: [] });
  await a.text();
  const sa = usage.usageSummary('today').byProvider.anthropic;
  assert.equal(sa.tokensIn, 100); assert.equal(sa.tokensOut, 40);
  assert.ok(sa.cost > 0);
});

test('global cap in fallback mode switches to free keys; block mode refuses; per-key caps skip a key', async () => {
  resetUsage();
  await (await post('/v1/chat/completions', { messages: [] })).json();          // costs $0.75 on the paid key
  vault.updateSettings({ caps: { dailyUsd: 0.5, monthlyUsd: 0, warnAtPct: 80, action: 'fallback', perKey: {} } });
  const r = await post('/v1/chat/completions', { messages: [] });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-key'), 'free-groq');
  vault.updateSettings({ caps: { dailyUsd: 0.5, action: 'block', perKey: {} } });
  const b = await post('/v1/chat/completions', { messages: [] });
  assert.equal(b.status, 429);
  assert.equal((await b.json()).error.type, 'infinitykeys_cap');
  vault.updateSettings({ caps: { dailyUsd: 0, action: 'fallback', perKey: { [ids.paid]: { dailyUsd: 0.1 } } } });
  const k = await post('/v1/chat/completions', { messages: [] });
  assert.equal(k.headers.get('x-infinitykeys-key'), 'free-groq');
  const log = (await import('../src/core/gateway.js')).readGatewayLog(50);
  assert.ok(log.some(e => e.type === 'cap_reached'));
  resetUsage();
});

test('scoped keys: allowed providers and models, budget, revoke, expiry; master keeps working', async () => {
  resetUsage();
  const { key: groqOnly } = vault.createScopedKey({ label: 'groq-only', providers: ['groq'] });
  const r = await post('/v1/chat/completions', { messages: [] }, groqOnly);
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-infinitykeys-provider'), 'groq');
  assert.equal(r.headers.get('x-infinitykeys-key'), null, 'a unique key is not told the key name');
  const models = await (await fetch(base + '/v1/models', { headers: { Authorization: `Bearer ${groqOnly}` } })).json();
  assert.ok(!models.data.some(m => m.infinitykeys_key === 'paid-openai'));
  const { key: modelLocked } = vault.createScopedKey({ label: 'mini-only', models: ['gpt-4o-mini*'] });
  assert.equal((await post('/v1/chat/completions', { model: 'gpt-4o', messages: [] }, modelLocked)).status, 403);
  const ok = await post('/v1/chat/completions', { model: 'auto', messages: [] }, modelLocked);
  assert.equal(ok.headers.get('x-infinitykeys-provider'), 'openai');
  const { key: tiny, scoped } = vault.createScopedKey({ label: 'tiny-budget', budgetUsd: 0.5, budgetPeriod: 'daily' });
  assert.equal((await post('/v1/chat/completions', { messages: [] }, tiny)).status, 200);   // spends $0.75
  const over = await post('/v1/chat/completions', { messages: [] }, tiny);
  assert.equal(over.status, 429); assert.equal((await over.json()).error.type, 'infinitykeys_budget');
  assert.equal(usage.usageSummary('today').byAgent[scoped.id].requests, 1);
  vault.revokeScopedKey('groq-only');
  const rv = await post('/v1/chat/completions', { messages: [] }, groqOnly);
  assert.equal(rv.status, 401); assert.match((await rv.json()).error.message, /revoked/);
  const { key: old } = vault.createScopedKey({ label: 'expired', expiresAt: '2020-01-01' });
  assert.match((await (await post('/v1/chat/completions', { messages: [] }, old)).json()).error.message, /expired/);
  assert.equal((await fetch(base + '/infinitykeys/stats', { headers: { Authorization: `Bearer ${modelLocked}` } })).status, 403);
  assert.equal((await post('/v1/chat/completions', { messages: [] })).status, 200, 'universal key unaffected');
  resetUsage();
});

test('once a cap is reached, only models known to be free still answer', async () => {
  resetUsage();
  await (await post('/v1/chat/completions', { messages: [] })).json();          // costs $0.75 on the paid key
  vault.updateSettings({ caps: { dailyUsd: 0.5, monthlyUsd: 0, warnAtPct: 80, action: 'fallback', perKey: {} } });
  const { key } = vault.createScopedKey({ label: 'after-cap', providers: ['groq'] });
  const ask = model => post('/v1/chat/completions', { model, messages: [] }, key);
  const paidModel = await ask('gpt-4o-mini'); assert.equal(paidModel.status, 429); assert.equal((await paidModel.json()).error.type, 'infinitykeys_cap');
  assert.equal((await ask('llama-3.3-70b-versatile')).status, 200);
  vault.revokeScopedKey('after-cap'); resetUsage();
});

test('a budget stops spending on a paid model from a provider with a free tier', async () => {
  resetUsage();
  const { key, scoped } = vault.createScopedKey({ label: 'free-tier-paid-model', providers: ['groq'], budgetUsd: 0.000005, budgetPeriod: 'daily' });   // the free server reports 10 tokens each way
  const ask = model => post('/v1/chat/completions', { model, messages: [] }, key);
  assert.equal((await ask('llama-3.3-70b-versatile')).status, 200); assert.equal(usage.usageSummary('today').byAgent[scoped.id].cost, 0, 'known free');
  assert.equal((await ask('gpt-4o-mini')).status, 200); assert.ok(usage.usageSummary('today').byAgent[scoped.id].cost > 0.000005, 'counted at list price');
  const over = await ask('gpt-4o-mini'); assert.equal(over.status, 429); assert.equal((await over.json()).error.type, 'infinitykeys_budget');
  const { key: other } = vault.createScopedKey({ label: 'unlisted', providers: ['groq'], budgetUsd: 0.5 });
  const no = await post('/v1/chat/completions', { model: 'who-knows', messages: [] }, other); assert.equal(no.status, 403); assert.equal((await no.json()).error.type, 'infinitykeys_budget_unpriced');
  vault.revokeScopedKey('free-tier-paid-model'); vault.revokeScopedKey('unlisted'); resetUsage();
});

test('ik: aliases pick healthy keys and rewrite the model', async () => {
  const r = await post('/v1/chat/completions', { model: 'ik:free', messages: [] });
  const j = await r.json();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'free-groq');
  assert.equal(j.model, 'llama-3.3-70b-versatile');
  vault.updateSettings({ routes: { 'ik:fast': [{ provider: 'openai', model: 'gpt-4.1-nano' }] } });
  const f = await (await post('/v1/chat/completions', { model: 'ik:fast', messages: [] })).json();
  assert.equal(f.model, 'gpt-4.1-nano');
  vault.updateSettings({ routes: {} });
  assert.equal((await post('/v1/chat/completions', { model: 'ik:nope', messages: [] })).status, 400);
  const models = await (await fetch(base + '/v1/models', { headers: { Authorization: `Bearer ${uk}` } })).json();
  assert.ok(models.data.some(m => m.id === 'ik:cheap'));
});

test('response cache is opt-in, serves identical requests, honours opt-outs', async () => {
  const body = { model: 'auto', messages: [{ role: 'user', content: 'cache me' }] };
  const n0 = paid.seen.length;
  await (await post('/v1/chat/completions', body)).json(); await (await post('/v1/chat/completions', body)).json();
  assert.equal(paid.seen.length, n0 + 2, 'off by default');
  vault.updateSettings({ cache: { enabled: true, ttlSeconds: 600, maxMb: 10 } });
  const a = await post('/v1/chat/completions', body); const ja = await a.json();
  assert.equal(a.headers.get('x-infinitykeys-cache'), 'miss');
  const b = await post('/v1/chat/completions', body); const jb = await b.json();
  assert.equal(b.headers.get('x-infinitykeys-cache'), 'hit');
  assert.equal(jb.n, ja.n, 'same body served');
  assert.equal(paid.seen.length, n0 + 3, 'upstream not called on a hit');
  await (await post('/v1/chat/completions', body, uk, { 'Cache-Control': 'no-store' })).json();
  assert.equal(paid.seen.length, n0 + 4, 'opt-out bypasses the cache');
  await (await post('/v1/chat/completions', { ...body, stream: true })).text();
  assert.equal(paid.seen.length, n0 + 5, 'streams are never cached');
  assert.ok(audit.searchAudit({ q: '"cached":true' }).length >= 1);
  vault.updateSettings({ cache: { enabled: false, ttlSeconds: 600, maxMb: 10 } });
});

test('approval endpoint: approve, deny, timeout, no approver, scoped keys refused', async () => {
  const port = new URL(base).port;
  const info = { keyId: ids.paid, keyName: 'paid-openai', provider: 'openai', requester: 'test' };
  let r = await requestApproval({ port, universalKey: uk, info });
  assert.equal(r.approved, false); assert.match(r.reason, /No approver/);
  gw.setApprover(async (i) => ({ approved: i.keyName === 'paid-openai' }));
  r = await requestApproval({ port, universalKey: uk, info });
  assert.equal(r.approved, true);
  r = await requestApproval({ port, universalKey: uk, info: { ...info, keyName: 'other' } });
  assert.equal(r.approved, false);
  gw.setApprover(() => new Promise(() => {}));   // never answers
  r = await requestApproval({ port, universalKey: uk, info });
  assert.equal(r.approved, false); assert.equal(r.reason, 'timed out');
  const { key } = vault.createScopedKey({ label: 'no-approvals' });
  const denied = await fetch(`http://127.0.0.1:${port}/infinitykeys/approval`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(info) });
  assert.equal(denied.status, 403);
  r = await requestApproval({ port: 1, universalKey: uk, info });
  assert.equal(r.approved, false); assert.match(r.reason, /not running/);
  gw.setApprover(null);
});

test('audit trail records requests and blocks without any secrets', () => {
  const all = audit.searchAudit({ limit: 2000 });
  assert.ok(all.some(e => e.event === 'request' && e.provider === 'openai' && e.tokensIn > 0));
  assert.ok(all.some(e => e.event === 'blocked' && e.reason === 'infinitykeys_budget'));
  assert.ok(all.some(e => e.agentLabel === 'groq-only'));
  const raw = fs.readFileSync(paths.auditFile(), 'utf8') + fs.readFileSync(paths.usageFile(), 'utf8');
  for (const s of ['sk-fake-paid', 'gsk_fake_free', 'sk-ant-fake', uk]) assert.ok(!raw.includes(s), `no ${s.slice(0, 6)}… in logs`);
});

test('honey tokens: a planted canary presented to the gateway alerts and gets the generic 401', async () => {
  const events = [];
  const off = gw.onEvent(e => events.push(e));
  const r = vault.addHoneyToken({ label: 'canary', note: 'decoy .env' });
  const honeyRes = await post('/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: 'hi' }] }, r.token);
  assert.equal(honeyRes.status, 401);
  const j = await honeyRes.json();
  assert.equal(j.error.type, 'infinitykeys_auth');
  assert.equal(j.error.message, 'Use your InfinityKeys universal key or a unique key.', 'the exact generic message a wrong key gets');
  const bad = await post('/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: 'hi' }] }, 'ik-not-the-real-key-value');
  assert.equal((await bad.json()).error.message, j.error.message, 'the attacker cannot tell a honey token from a wrong key');
  const hit = events.find(e => e.type === 'honey_triggered');
  assert.ok(hit && hit.label === 'canary' && hit.source, 'the gateway fired the honey event with the source');
  const listed = vault.listHoneyTokens()[0];
  assert.equal(listed.triggerCount, 1, 'trigger recorded on the token');
  off();
});

test('ik:uncensored is off until explicitly set, pins the saved endpoint, and honors unique key scope', async () => {
  const { cleanRouteEntries } = await import('../src/core/routing.js');
  const route = 'ik:uncensored';
  const path = '/v1/chat/completions';
  const payload = { model: route, messages: [{ role: 'user', content: 'Reply OK' }] };
  const model = 'fixture-private-model';
  const beforePaid = paid.seen.length;
  const beforeFree = free.seen.length;
  assert.equal((await post(path, payload)).status, 503);
  assert.equal(paid.seen.length, beforePaid);
  assert.equal(free.seen.length, beforeFree);
  const modelList = async key => (await (await fetch(base + '/v1/models', { headers: { Authorization: `Bearer ${key}` } })).json()).data.map(m => m.id);
  assert.ok(!(await modelList(uk)).includes(route));

  let succeeds = true;
  const chosen = await mockServer((req, raw) => succeeds
    ? { body: { model: JSON.parse(raw).model, choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] } }
    : { status: 503, body: { error: { message: 'fixture unavailable' } } });
  const { id: chosenId } = vault.addKey({ name: 'Private fixture', provider: 'openai', secret: 'sk-fixture-not-a-real-key', baseUrl: chosen.url });
  const previousRoutes = vault.getSettings().routes;
  const previousCache = vault.getSettings().cache;
  try {
    assert.throws(() => cleanRouteEntries([{ provider: 'openai', model }], vault.read().keys, route), /specific saved key/);
    assert.throws(() => cleanRouteEntries([{ provider: 'openai', keyId: chosenId, model: 'auto' }], vault.read().keys, route), /exact upstream model/);
    const entries = cleanRouteEntries([{ provider: 'openai', keyId: chosenId, model }], vault.read().keys, route);
    vault.updateSettings({ routes: { ...previousRoutes, [route]: entries }, cache: { enabled: true, ttlSeconds: 600, maxMb: 10 } });
    assert.ok((await modelList(uk)).includes(route));
    const one = vault.createScopedKey({ label: 'fixture-client-a', providers: ['openai'], models: [model] });
    const two = vault.createScopedKey({ label: 'fixture-client-b', providers: ['openai'], models: [model] });
    const denied = vault.createScopedKey({ label: 'fixture-denied', providers: ['groq'] });
    assert.notEqual(one.key, two.key);
    assert.ok(!(await modelList(denied.key)).includes(route));
    assert.equal((await post(path, payload, denied.key)).status, 403);
    for (const key of [one.key, two.key, uk]) {
      const response = await post(path, payload, key);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).model, model);
    }
    const dsh = await post('/deepseek/v1/messages', { ...payload, max_tokens: 16 }, two.key);
    assert.equal(dsh.status, 200);
    assert.equal((await dsh.json()).content[0].text, 'OK');
    assert.equal(chosen.seen.length, 4);
    assert.equal(paid.seen.length, beforePaid, 'not even another key for the same provider');
    assert.equal(free.seen.length, beforeFree);
    vault.revokeScopedKey(one.scoped.id);
    assert.equal((await post(path, payload, one.key)).status, 401);
    assert.equal((await post(path, payload, two.key)).status, 200);
    succeeds = false;
    assert.equal((await post(path, payload)).ok, false, 'does not reuse a cached reply or fall back');
    assert.equal(paid.seen.length, beforePaid);
    assert.equal(free.seen.length, beforeFree);
    const auto = await post(path, { ...payload, model: 'auto' });
    assert.equal(auto.status, 200);
    assert.equal(auto.headers.get('x-infinitykeys-key'), 'paid-openai');
  } finally {
    vault.updateSettings({ routes: previousRoutes, cache: previousCache });
    vault.removeKey(chosenId);
    await chosen.close();
  }
});
