import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome, mockServer } from './helpers.js';

let Vault, createGateway, WORKFLOW_TOOLS, workflowSnippet, checkWorkflowConnection, allowedGatewayHost, auditFile, gatewayLogFile, maskKey;
let vault, gw, baseUrl, upstream, good, revoked;
const WRONG = 'ik-fixture-wrong-key-not-real-000000';
const logged = [];
const realConsole = {};

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway } = await import('../src/core/gateway.js'));
  ({ WORKFLOW_TOOLS, workflowSnippet, checkWorkflowConnection } = await import('../src/core/workflow-connections.js'));
  ({ allowedGatewayHost } = await import('../src/core/net.js'));
  ({ auditFile, gatewayLogFile } = await import('../src/core/paths.js'));
  ({ maskKey } = await import('../src/core/agents.js'));
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) { realConsole[m] = console[m]; console[m] = (...a) => logged.push(a.join(' ')); }
  upstream = await mockServer(() => ({ body: { id: 'ok', choices: [{ message: { role: 'assistant', content: 'hi' } }] } }));
  vault = new Vault().init();
  const k = vault.addKey({ name: 'fake', provider: 'custom', secret: 'fixture-upstream-secret-000', baseUrl: upstream.url });
  vault.setStatus(k.id, { state: 'valid' });
  vault.setChain([{ keyId: k.id, model: 'm' }]);
  good = vault.createScopedKey({ label: 'n8n (connection)' });
  revoked = vault.createScopedKey({ label: 'CrewAI (connection)' });
  vault.revokeScopedKey(revoked.scoped.id);
  gw = createGateway({ vault });
  baseUrl = `http://127.0.0.1:${await gw.start(0)}`;
});

after(async () => {
  Object.assign(console, realConsole);
  await gw.stop();
  await upstream.close();
});

const check = (over = {}) => checkWorkflowConnection({ baseUrl, key: good.key, data: vault.read(), ...over });
const usedAt = () => vault.listScopedKeys().find(s => s.id === good.scoped.id).lastUsedAt;

test('a working key is ready, without a provider request or a recorded use', async () => {
  assert.deepEqual(await check(), { status: 'ready' });
  assert.deepEqual(await check({ data: undefined }), { status: 'ready' });
  assert.equal(upstream.seen.length, 0);
  assert.equal(usedAt(), null, 'GET /v1/models does not count as use');
});

test('a model request with the key is what sets lastUsedAt', async () => {
  const r = await fetch(`${baseUrl}/v1/chat/completions`, { method: 'POST',
    headers: { Authorization: `Bearer ${good.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', messages: [] }) });
  assert.equal(r.status, 200);
  await r.text();
  assert.ok(usedAt());
});

test('wrong, revoked and missing keys are rejected, also once the bad-login cool-off starts', async () => {
  for (const key of [WRONG, revoked.key, '']) assert.deepEqual(await check({ key }), { status: 'key_rejected' });
  for (let i = 0; i < 25; i++) assert.deepEqual(await check({ key: WRONG }), { status: 'key_rejected' });
  assert.deepEqual(await check(), { status: 'ready' }, 'a good key is never refused by the cool-off');
});

test('a stopped gateway is reported', async () => {
  const noFetch = () => assert.fail('nothing to ask');
  assert.deepEqual(await check({ gateway: { running: false }, fetchImpl: noFetch }), { status: 'stopped' });
  assert.deepEqual(await check({ gateway: null, portBusy: true, fetchImpl: noFetch }), { status: 'port_in_use' });
  const gone = await mockServer(() => ({}));
  await gone.close();
  assert.deepEqual(await check({ baseUrl: gone.url }), { status: 'stopped' });
});

test('no usable keys and unverified keys are told apart from ready', async () => {
  const data = vault.read();
  assert.deepEqual(await check({ data: { ...data, chain: [] } }), { status: 'no_targets' });
  assert.deepEqual(await check({ data: { ...data, keys: data.keys.map(k => ({ ...k, lifecycle: 'revoked' })) } }), { status: 'no_targets' });
  assert.deepEqual(await check({ data: { ...data, keys: data.keys.map(k => ({ ...k, status: { state: 'unchecked' } })) } }), { status: 'none_verified' });
});

test('redirects are refused and the key never reaches the other address', async () => {
  const other = await mockServer(() => ({ body: { data: [{ id: 'auto' }] } }));
  const bounce = await mockServer(() => ({ status: 302, headers: { Location: `${other.url}/v1/models` } }));
  try {
    assert.deepEqual(await check({ baseUrl: bounce.url }), { status: 'unreachable' });
    assert.equal(other.seen.length, 0);
  } finally { await bounce.close(); await other.close(); }
});

test('odd replies: not JSON, wrong shape, server error, model not listed, thrown detail, no answer', async () => {
  const status = async (fetchImpl) => (await check({ fetchImpl })).status;
  assert.equal(await status(async () => new Response('<html>')), 'unreachable');
  assert.equal(await status(async () => Response.json({ nope: 1 })), 'model_missing');
  assert.equal(await status(async () => new Response(null, { status: 500 })), 'unreachable');
  assert.equal(await status(async () => Response.json({ data: [{ id: 'other' }] })), 'model_missing');
  assert.deepEqual(await check({ fetchImpl: async () => { throw new Error(`bad header ${good.key}`); } }), { status: 'unreachable' });
  const silent = http.createServer(() => {});
  await new Promise(r => silent.listen(0, '127.0.0.1', r));
  const started = Date.now();
  try { assert.deepEqual(await check({ baseUrl: `http://127.0.0.1:${silent.address().port}` }), { status: 'unreachable' }); }
  finally { silent.closeAllConnections(); silent.close(); }
  assert.ok(Date.now() - started < 4000, 'gives up quickly');
});

test('the key is only ever sent to this machine', async () => {
  const fetchImpl = () => assert.fail('must not send the key');
  for (const url of ['http://192.168.1.5:8790', 'http://host.docker.internal:8790', 'http://example.com', 'https://127.0.0.1:8790',
    'http://127.0.0.1.example.com:8790', 'http://user@127.0.0.1:8790', 'http://127.0.0.1:8790@example.com', 'http://127.0.0.1:8790/x', 'not a url', undefined]) {
    assert.deepEqual(await check({ baseUrl: url, fetchImpl }), { status: 'unreachable' }, String(url));
  }
});

test('Docker\'s host.docker.internal name is refused by the gateway, as the n8n note says', async () => {
  assert.equal(allowedGatewayHost('host.docker.internal:8790'), false);
  const status = await new Promise((resolve, reject) => http.get(`${baseUrl}/v1/models`,
    { headers: { Host: 'host.docker.internal', Authorization: `Bearer ${good.key}` } }, r => { r.resume(); resolve(r.statusCode); }).on('error', reject));
  assert.equal(status, 421);
  assert.match(workflowSnippet('n8n', { baseUrl, key: 'x' }).note, /host\.docker\.internal/);
});

test('each tool has a snippet with this gateway\'s address, the given key and model; unknown tools throw', () => {
  assert.deepEqual(WORKFLOW_TOOLS.map(t => t.id), ['n8n', 'langgraph', 'crewai', 'openai-agents', 'google-adk', 'ms-agent-framework', 'claude-code', 'codex', 'gemini-cli', 'hermes', 'opencode']);
  const names = WORKFLOW_TOOLS.flatMap(t => [...workflowSnippet(t.id, { baseUrl, key: 'KEY' }).text.matchAll(/^(\w+_KEY)=KEY/gm)].map(m => m[1]));
  assert.equal(new Set(names).size, names.length, 'two tools on one computer never overwrite each other\'s key');
  for (const { id, name, where, needs, docs, kind, route } of WORKFLOW_TOOLS) {
    assert.ok(name && where && needs && /^https:\/\//.test(docs) && ['workflow', 'framework', 'coding'].includes(kind) && ['openai', 'anthropic', 'gemini'].includes(route));
    const shown = workflowSnippet(id, { baseUrl, key: maskKey(good.key) });
    assert.ok(shown.text.includes(`${baseUrl}${{ openai: '/v1', anthropic: '/anthropic', gemini: '/gemini' }[route]}`) && shown.text.includes(maskKey(good.key)) && shown.note);
    assert.ok(!(shown.text + shown.note + where).includes(good.key), 'the page never gets the real key');
    const copied = workflowSnippet(id, { baseUrl, key: good.key, model: 'ik:fast' });
    assert.equal(copied.text.split(good.key).length, 2, 'the key appears once, never inside the code');
    if (!['claude-code', 'gemini-cli'].includes(id)) assert.ok(copied.text.includes('ik:fast'), 'the model is in the setup');   // those two choose the model themselves
    assert.ok(!copied.note.includes(good.key));
  }
  assert.ok(workflowSnippet('crewai', { baseUrl, key: 'x' }).text.includes('model="openai/auto"'));
  assert.throws(() => workflowSnippet('zapier', { baseUrl, key: good.key }), e => !e.message.includes(good.key));
});

test('no real key in results, console output, audit trail or gateway log', async () => {
  const results = JSON.stringify([await check(), await check({ key: revoked.key }), await check({ baseUrl: 'http://example.com' })]);
  const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const everything = results + logged.join('\n') + read(auditFile()) + read(gatewayLogFile());
  assert.ok(read(auditFile()).length, 'there is an audit trail to look at');
  for (const key of [good.key, revoked.key, WRONG]) assert.ok(!everything.includes(key));
});
