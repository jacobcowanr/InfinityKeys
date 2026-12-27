// Team Members: what a member's key may use, changing its limits, and the list the page shows. The "can use now" list
// is checked against what the real gateway does with the same limits.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome, mockServer } from './helpers.js';

let vault, gw, base, upstream, listMembers, memberRoutes, limitsOf, lastRequests, searchAudit, usageSummary, checkWorkflowConnection, WORKFLOW_TOOLS;
let n = 0;
before(async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  ({ listMembers, memberRoutes, limitsOf } = await import('../src/core/members.js'));
  ({ lastRequests, searchAudit } = await import('../src/core/audit.js')); ({ usageSummary } = await import('../src/core/usage.js'));
  ({ checkWorkflowConnection, WORKFLOW_TOOLS } = await import('../src/core/workflow-connections.js'));
  upstream = await mockServer((req, body) => ({ body: /messages/.test(req.url)
    ? { type: 'message', role: 'assistant', model: JSON.parse(body).model, content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 5, output_tokens: 1 } }
    : { model: JSON.parse(body || '{}').model, choices: [{ message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1 } } }));
  vault = new Vault().init();
  const add = (name, provider, model) => { const k = vault.addKey({ name, provider, secret: `fixture-${name}-000000`, baseUrl: `${upstream.url}/v1` }); vault.setStatus(k.id, { state: 'valid' }); return { keyId: k.id, model }; };
  const chain = [add('Paid', 'openai', 'gpt-4o'), add('Free', 'groq', 'llama-3.3-70b-versatile'), add('Unpriced', 'custom', 'house-model')];
  add('Spare', 'openrouter', '');   // saved, but not in the chain
  vault.setChain(chain);
  gw = createGateway({ vault }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); await upstream.close(); });
const mint = limits => vault.createScopedKey({ label: `m${n++}`, ...limits });
const send = (key, model = 'auto') => fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }) });

test('"can use now" names the key the gateway really uses first, for every kind of limit', async () => {
  const cases = [{}, { providers: ['groq'] }, { providers: ['custom', 'groq'] }, { models: ['llama*'] }, { models: ['house-model'] }, { models: ['nothing-like-this'] },
    { tier: 'free' }, { tier: 'cheap' }, { tier: 'paid' }, { providers: ['openai'], tier: 'free' }, { budgetUsd: 5 }, { providers: ['custom'], budgetUsd: 5 }, { providers: ['anthropic'] }];
  for (const limits of cases) {
    const { key, scoped } = mint(limits), routes = memberRoutes(vault.read(), limits), r = await send(key); await r.text();
    const name = searchAudit({ agent: scoped.id, event: 'request', limit: 1 })[0]?.keyName || null;
    assert.equal(routes[0]?.name || null, r.ok ? name : null, `${JSON.stringify(limits)}: page says ${routes[0]?.name}, gateway answered ${r.status} with ${name}`);
  }
});

test('a member only reaches a key outside the chain when limited to that provider, and never a management key', () => {
  const data = vault.read();
  assert.ok(!memberRoutes(data, {}).some(r => r.name === 'Spare'));
  const admin = vault.addKey({ name: 'Admin', provider: 'openai', secret: 'sk-admin-fixture-000000000000' });
  assert.ok(!memberRoutes(vault.read(), { providers: ['openai'] }, 'openai').some(r => r.keyId === admin.id));
  assert.ok(!JSON.stringify(memberRoutes(vault.read(), {})).includes('fixture-'), 'no secrets in the list');
});

test('the connection check says when the limits, not the vault, are the reason nothing can answer', async () => {
  const check = async limits => (await checkWorkflowConnection({ baseUrl: base, key: mint(limits).key, data: vault.read(), limits })).status, sent = upstream.seen.length;
  assert.equal(await check({ providers: ['groq'] }), 'ready');
  assert.equal(await check({ providers: ['anthropic'] }), 'limits_block');
  assert.equal(upstream.seen.length, sent, 'no provider request');
});

test('changing limits applies to the next request and keeps the same key', async () => {
  const { key, scoped } = mint({});
  assert.equal((await send(key)).status, 200);
  vault.updateScopedKey(scoped.id, { ...limitsOf(scoped), models: ['llama*'], tier: '' });
  assert.equal((await send(key, 'gpt-4o')).status, 403); assert.equal((await send(key)).status, 200);
  assert.equal(searchAudit({ agent: scoped.id, event: 'request', limit: 1 })[0].keyName, 'Free');
  vault.updateScopedKey(scoped.id, { tier: 'free' }); assert.equal(vault.listScopedKeys().find(s => s.id === scoped.id).tier, 'free');
  assert.equal(vault.updateScopedKey(scoped.id, {}).tier ?? null, null, 'and the tier can be taken off again');
  vault.updateScopedKey(scoped.id, { expiresAt: new Date(Date.now() - 1000).toISOString() }); assert.equal((await send(key)).status, 401);
  vault.updateScopedKey(scoped.id, {}); assert.equal((await send(key)).status, 200, 'extending the expiry brings it back');
});

test('bad limits are refused and change nothing; revoked, missing and local-workflow keys can’t be changed', () => {
  const { scoped } = mint({ providers: ['groq'] }), now = () => vault.read().scopedKeys.find(s => s.id === scoped.id), was = JSON.stringify(now());
  for (const bad of [{ tier: 'gold' }, { budgetPeriod: 'hourly' }, { expiresAt: 'soon' }, { providers: 'groq' }]) assert.throws(() => vault.updateScopedKey(scoped.id, bad));
  assert.equal(JSON.stringify(now()), was);
  vault.updateScopedKey(scoped.id, { kind: 'member', label: 'x', hash: 'x', revokedAt: 'x', allowLocalWorkflows: true });
  assert.equal(now().hash, JSON.parse(was).hash); assert.equal(now().label, scoped.label); assert.ok(!now().allowLocalWorkflows && !now().revokedAt, 'only limits can change');
  vault.revokeScopedKey(scoped.id);
  assert.throws(() => vault.updateScopedKey(scoped.id, {}), /revoked/); assert.throws(() => vault.updateScopedKey('nope', {}), /no longer exists/);
});

test('the list shows identity, state, usage and speed per member, people apart from agents, and no secret', async () => {
  const used = mint({ client: 'crewai', label: 'Workflow: CrewAI' }), waiting = mint({}), person = mint({ kind: 'member', label: 'Sam' }), old = mint({ expiresAt: new Date(Date.now() - 1000).toISOString() }), gone = mint({ client: 'n8n', label: 'Workflow: n8n' });
  const refused = mint({ models: ['only-this'] });
  await (await send(used.key)).text(); await (await send(refused.key, 'gpt-4o')).text(); vault.revokeScopedKey(gone.scoped.id);
  const data = vault.read(), month = usageSummary('month');
  const r = listMembers({ data, tools: WORKFLOW_TOOLS, last: lastRequests(data.scopedKeys.map(s => s.id)), today: usageSummary('today'), month, all: usageSummary('all') });
  const row = k => [...r.agents, ...r.people, ...r.revoked].find(m => m.keyId === k.scoped.id);
  assert.deepEqual([row(used).name, row(used).tool, row(used).kind, row(used).state], ['CrewAI', 'crewai', 'framework', 'used']);
  assert.equal(row(used).month.requests, 1); assert.equal(row(used).speed.measured, 1); assert.ok(row(used).lastActivityAt);
  assert.deepEqual([row(waiting).state, row(waiting).speed, row(waiting).month.requests], ['waiting', null, 0]);
  assert.deepEqual([row(refused).state, row(refused).lastRequest.reason], ['failing', 'infinitykeys_scope']);
  assert.equal(row(old).state, 'expired'); assert.ok(r.people.includes(row(person))); assert.ok(!r.agents.includes(row(person)));
  assert.ok(r.revoked.includes(row(gone))); assert.equal(row(gone).name, 'n8n'); assert.deepEqual(row(gone).routes, []);
  const text = JSON.stringify(r); for (const k of [used, waiting, person, old, gone]) assert.ok(!text.includes(k.key)); assert.ok(!/hash|fixture-/.test(text));
});

test('a refused start-up probe (Hermes asks for /props) doesn’t make a working member look broken', async () => {
  const { key, scoped } = mint({});
  await (await send(key)).text(); await (await fetch(`${base}/props`, { headers: { authorization: `Bearer ${key}` } })).text();
  await (await fetch(`${base}/v1/props`, { headers: { authorization: `Bearer ${key}` } })).text();
  assert.equal(lastRequests([scoped.id])[scoped.id].event, 'request');
  const b = mint({}); await (await fetch(`${base}/v1/props`, { headers: { authorization: `Bearer ${b.key}` } })).text();
  assert.equal(lastRequests([b.scoped.id])[b.scoped.id]?.reason, 'infinitykeys_endpoint');
});
