// Fixes for the second security test (2026-11-27): budgets under load, what shared keys can see and reach,
// the approval route, origins, hosts, paths, login throttling and the dashboard while locked. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

const OWNER = 'sk-proj-OWNERKEY0000000000000000000000';
const SIDE = 'sk-ant-api03-SIDEKEY00000000000000000';
const NET = 'ik-FAKEnetworkKEY00000000000000000000009';
let home, v, gw, port, base, mock, createGateway, remoteui, approvals = 0, mode = 'ok', delay = 0, seen = [], ownerId;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  ({ createGateway } = await import('../src/core/gateway.js'));
  remoteui = await import('../src/core/remoteui.js');
  mock = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => setTimeout(() => {
    seen.push({ url: q.url, headers: q.headers });
    if (mode === 'echo') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: `bad ${q.headers.authorization}` } })); }
    if (mode === 'hang-stream') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'x'.repeat(4000) } }] })}\n\n`); return; }
    res.writeHead(200, { 'content-type': 'application/json', 'openai-organization': 'org-OWNERORG', 'openai-project': 'proj-OWNER', 'set-cookie': 'a=b', 'x-request-id': 'req-1', 'x-ratelimit-remaining-requests': '9' });
    res.end(JSON.stringify({ ok: true, usage: { prompt_tokens: 10, completion_tokens: 10 } }));
  }, delay)); });
  const mport = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  v = new Vault().init();
  ownerId = v.addKey({ name: 'OWNER_MAIN', provider: 'openai', secret: OWNER, baseUrl: `http://127.0.0.1:${mport}/v1` }).id;
  v.addKey({ name: 'OWNER_SIDE', provider: 'anthropic', secret: SIDE, baseUrl: `http://127.0.0.1:${mport}` });   // saved, not in the chain
  v.setChain([{ keyId: ownerId }]);
  v.updateSettings({ network: { enabled: true, remoteUi: true, hosts: [], accessKey: NET, uiPass: remoteui.hashPasscode('correct-horse-9') } });
  gw = createGateway({ vault: v, approver: async () => { approvals++; return { approved: true }; } });
  port = await gw.start(0); base = `http://127.0.0.1:${port}`;
});
after(async () => { await gw.stop(); mock.closeAllConnections(); mock.close(); fs.rmSync(home, { recursive: true, force: true }); });

let n = 0;
const shared = (o = {}) => v.createScopedKey({ label: `s${++n}`, ...o });
const uk = () => v.getSettings().universalKey;
const send = (path, key, { method = 'POST', body = '{"model":"gpt-4.1-mini","messages":[]}', headers = {} } = {}) =>
  fetch(base + path, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers }, body: method === 'GET' ? undefined : body });
const status = async (...a) => { const r = await send(...a); await r.text(); return r.status; };
/** Raw request, for paths and Host headers that fetch would rewrite. */
const raw = (path, { headers = {}, setHost = true, method = 'GET' } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers, setHost }, res => { let t = ''; res.on('data', c => (t += c)); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
  r.on('error', reject); r.end();
});

test('a budget cannot be overrun by sending requests at once', async () => {
  delay = 150;
  try {
    const { key } = shared({ budgetUsd: 0.5 });
    const codes = await Promise.all(Array.from({ length: 8 }, () => status('/v1/chat/completions', key)));   // no max_tokens: size unknown
    assert.equal(codes.filter(c => c === 200).length, 1, codes.join());
    assert.equal(codes.filter(c => c === 429).length, 7);
    assert.equal(await status('/v1/chat/completions', key), 200, 'free again once the first finished');
  } finally { delay = 0; }
});

test('requests with a stated size run side by side while their worst case fits the budget', async () => {
  delay = 100;
  try {
    const small = '{"model":"gpt-4.1-mini","max_tokens":100,"messages":[]}';
    const roomy = shared({ budgetUsd: 1 }).key;
    assert.deepEqual(await Promise.all([1, 2, 3, 4].map(() => status('/v1/chat/completions', roomy, { body: small }))), [200, 200, 200, 200]);
    const tight = shared({ budgetUsd: 0.5 }).key;
    const huge = '{"model":"gpt-4.1-mini","max_tokens":200000,"messages":[]}';   // 200k output tokens ≈ $0.32 each
    const codes = await Promise.all([1, 2, 3].map(() => status('/v1/chat/completions', tight, { body: huge })));
    assert.equal(codes.filter(c => c === 200).length, 1, codes.join());
  } finally { delay = 0; }
});

test('a stream the caller abandons still counts against the budget', async () => {
  const { spent } = await import('../src/core/usage.js');
  const k = shared({ budgetUsd: 5 });
  mode = 'hang-stream';
  try {
    const ac = new AbortController();
    const r = await fetch(base + '/v1/chat/completions', { method: 'POST', signal: ac.signal, headers: { authorization: `Bearer ${k.key}`, 'content-type': 'application/json' }, body: '{"model":"gpt-4.1-mini","stream":true,"messages":[]}' });
    await r.body.getReader().read();
    ac.abort();
    await new Promise(x => setTimeout(x, 100));
    assert.ok(spent({ agent: k.id }, 'all') > 0);
  } finally { mode = 'ok'; mock.closeAllConnections(); }
});

test('shared keys get no provider account headers and no key names; the universal key still does', async () => {
  for (const key of [shared().key, NET]) {
    const r = await send('/v1/chat/completions', key); await r.text();
    assert.equal(r.status, 200);
    for (const h of ['openai-organization', 'openai-project', 'set-cookie', 'x-request-id', 'x-infinitykeys-key']) assert.equal(r.headers.get(h), null, h);
    assert.equal(r.headers.get('x-ratelimit-remaining-requests'), '9');
    const m = await (await send('/v1/models', key, { method: 'GET' })).text();
    assert.ok(!m.includes('OWNER_MAIN'));
  }
  const r = await send('/v1/chat/completions', uk()); await r.text();
  assert.equal(r.headers.get('x-infinitykeys-key'), 'OWNER_MAIN');
  assert.match(await (await send('/v1/models', uk(), { method: 'GET' })).text(), /OWNER_MAIN/);
});

test('keys outside the fallback chain are only reachable by a unique key limited to that provider', async () => {
  const body = '{"model":"claude-haiku-4-5","max_tokens":5,"messages":[]}';
  for (const key of [shared().key, NET]) {
    seen = [];
    // Served through translation by the chain key; the saved Anthropic key outside the chain is never used.
    assert.equal(await status('/anthropic/v1/messages', key, { body }), 200);
    assert.deepEqual(seen.map(x => x.url), ['/v1/chat/completions']);
    assert.ok(seen.every(x => !x.headers['x-api-key'] && x.headers.authorization === `Bearer ${OWNER}`), 'only the chain key was sent');
  }
  // With the chain key benched, nothing is left for them: still no off-chain key.
  const keep = v.read().chain;
  v.setChain([]);
  try {
    for (const key of [shared().key, NET]) {
      seen = [];
      assert.equal(await status('/anthropic/v1/messages', key, { body }), 403);
      assert.equal(seen.length, 0);
    }
  } finally { v.setChain(keep); }
  assert.equal(await status('/anthropic/v1/messages', shared({ providers: ['anthropic'] }).key, { body }), 200);
  assert.equal(await status('/anthropic/v1/messages', uk(), { body }), 200);
  v.updateSettings({ routes: { 'ik:cheap': [{ provider: 'anthropic', model: 'claude-haiku-4-5' }] } });
  try {
    seen = [];
    assert.equal(await status('/v1/chat/completions', shared().key, { body: '{"model":"ik:cheap","messages":[]}' }), 403);
    assert.equal(seen.length, 0, 'the off-chain key was not used');
  } finally { v.updateSettings({ routes: {} }); }
});

test('the approval route no longer accepts the universal key', async () => {
  const before = approvals;
  const r = await send('/infinitykeys/approval', uk(), { body: '{"keyId":"x","requester":"someone"}' });
  assert.equal(r.status, 403);
  const j = await r.json();
  assert.equal(j.approved, false); assert.match(j.reason, /restart/i);
  assert.equal(approvals, before, 'no dialog');
});

test('web pages on this Mac are refused unless they are the gateway itself', async () => {
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:3000', 'http://localhost', 'https://evil.example', 'null']) {
    assert.equal(await status('/v1/chat/completions', uk(), { headers: { origin } }), 403, origin);
  }
  assert.equal(await status('/v1/chat/completions', uk(), { headers: { origin: `http://127.0.0.1:${port}` } }), 200);
  assert.equal(await status('/v1/chat/completions', uk(), { headers: { origin: `http://localhost:${port}` } }), 200);
});

test('a request with no Host header, or an encoded dot segment in the path, is refused', async () => {
  assert.ok([400, 421].includes((await raw('/v1/models', { setHost: false, headers: { authorization: `Bearer ${uk()}`, connection: 'close' } })).status), 'missing (Node refuses it too)');
  assert.equal((await raw('/v1/models', { setHost: false, headers: { host: '', authorization: `Bearer ${uk()}`, connection: 'close' } })).status, 421, 'empty');
  for (const p of ['/v1/..%2fadmin', '/v1/%2e%2e%2fadmin', '/v1/a%2F..%2Fb', '/anthropic/v1/..%5cadmin']) {
    seen = [];
    assert.equal((await raw(p, { headers: { authorization: `Bearer ${uk()}` } })).status, 400, p);
    assert.equal(seen.length, 0, p);
  }
  assert.equal((await raw('/v1/models/meta-llama%2Fllama-3', { headers: { authorization: `Bearer ${uk()}` } })).status, 200, 'an encoded slash in a model id is fine');
});

test('the universal key never gets the stored provider key echoed back in an error', async () => {
  mode = 'echo';
  try {
    const r = await send('/v1/chat/completions', uk()); const text = await r.text();
    assert.equal(r.status, 401); assert.ok(!text.includes(OWNER)); assert.match(text, /\[redacted\]/);
  } finally { mode = 'ok'; v.setStatus(ownerId, { state: 'valid', checkedAt: new Date().toISOString(), httpStatus: 200, message: 'ok' }); }
});

test('/health says only that it is InfinityKeys unless the universal key asks', async () => {
  assert.deepEqual(await (await fetch(base + '/health')).json(), { ok: true, name: 'InfinityKeys' });
  const full = await (await fetch(base + '/health', { headers: { authorization: `Bearer ${uk()}` } })).json();
  assert.equal(typeof full.requests, 'number'); assert.ok('profile' in full);
});

test('the dashboard refuses login and state while the app is locked', async () => {
  let locked = false;
  const ui = remoteui.createRemoteUI({ vault: v, gatewayInfo: () => ({ port, hosts: ['127.0.0.1'] }), isLocked: () => locked });
  gw.setUi(ui);
  const login = () => fetch(base + '/ui/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ik-ui': '1' }, body: '{"passcode":"correct-horse-9"}' });
  const ok = await login(); assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  locked = true;
  const state = await fetch(base + '/ui/api/state', { headers: { cookie } });
  assert.equal(state.status, 423); assert.ok(!(await state.text()).includes('OWNER_MAIN'));
  assert.equal((await login()).status, 423);
  locked = false;
  assert.equal((await fetch(base + '/ui/api/state', { headers: { cookie } })).status, 200);
  assert.match(fs.readFileSync(new URL('../src/remote/app.js', import.meta.url), 'utf8'), /r\.status === 423/);
});

test('one good request does not reset the bad-login cool-off', async () => {   // last: it leaves the source cooling down
  for (let i = 0; i < 10; i++) await status('/v1/chat/completions', 'ik-wrong');
  assert.equal(await status('/v1/chat/completions', 'ik-wrong'), 429);
  assert.equal(await status('/v1/chat/completions', uk()), 200, 'a valid key is still served');
  assert.equal(await status('/v1/chat/completions', 'ik-wrong'), 429);
});
