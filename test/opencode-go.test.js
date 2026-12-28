// OpenCode Go needs one stable x-opencode-session per conversation on inference requests
// (opencode.ai/docs/console/gateways). Loopback mock only; no provider is contacted.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

let home, v, gw, base, upstream, seen = [], goStatus = 200, go, groq;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  upstream = http.createServer((q, res) => { q.resume(); q.on('end', () => {
    seen.push({ path: q.url, headers: q.headers });
    res.writeHead(q.url.startsWith('/go/') ? goStatus : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'x', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  }); });
  const port = await new Promise(r => upstream.listen(0, '127.0.0.1', () => r(upstream.address().port)));
  v = new Vault().init();
  go = v.addKey({ name: 'Go fixture', provider: 'opencode-go', secret: 'fixture-go', baseUrl: `http://127.0.0.1:${port}/go/v1` });
  groq = v.addKey({ name: 'Groq fixture', provider: 'groq', secret: 'fixture-groq', baseUrl: `http://127.0.0.1:${port}/groq/v1` });
  gw = createGateway({ vault: v }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); upstream.close(); fs.rmSync(home, { recursive: true, force: true }); });
beforeEach(() => {
  seen = []; goStatus = 200;
  v.setChain([{ keyId: go.id, model: 'deepseek-v4.1-flash' }]);
});

let n = 0;
const key = (o = {}) => v.createScopedKey({ label: `go${++n}`, ...o });
const post = (k, headers = {}, path = '/v1/chat/completions', body = { model: 'auto', messages: [{ role: 'user', content: `hi ${++n}` }] }) =>
  fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const sessions = () => seen.filter(s => s.path.startsWith('/go/')).map(s => s.headers['x-opencode-session']);

for (const header of ['x-opencode-session', 'x-claude-code-session-id', 'x-session-affinity', 'session-id']) {
  test(`${header}: one stable opaque ID per conversation, a different one for another`, async () => {
    const k = key().key;
    for (const id of ['conv-a', 'conv-a', 'conv-b']) assert.equal((await post(k, { [header]: id })).status, 200);
    const [a1, a2, b] = sessions();
    assert.match(a1, /^ses_[0-9a-f]{64}$/);
    assert.equal(a1, a2);
    assert.notEqual(a1, b);
    assert.ok(seen.every(s => !JSON.stringify(s.headers).includes('conv-')), 'the client ID itself is not sent');
    assert.match(seen[0].headers['user-agent'], /^InfinityKeys\/\d+\.\d+\.\d+$/);
  });
}

test('two unique keys sending the same client ID do not share a Go session', async () => {
  await post(key().key, { 'x-opencode-session': 'same' });
  await post(key().key, { 'x-opencode-session': 'same' });
  const [a, b] = sessions();
  assert.notEqual(a, b);
});

test('the Messages route carries the session to Go too', async () => {
  const r = await post(key().key, { 'x-claude-code-session-id': 'cc-1' }, '/anthropic/v1/messages',
    { model: 'claude-sonnet-4-5', max_tokens: 20, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.status, 200);
  assert.match(sessions()[0], /^ses_/);
});

test('no conversation ID and only Go: refused before anything is sent', async () => {
  const r = await post(key().key);
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.type, 'infinitykeys_session');
  assert.equal(seen.length, 0);
});

test('no conversation ID: Go is skipped and the next provider answers', async () => {
  v.setChain([{ keyId: go.id, model: 'deepseek-v4.1-flash' }, { keyId: groq.id, model: 'llama-3.3-70b-versatile' }]);
  assert.equal((await post(key().key)).status, 200);
  assert.deepEqual(seen.map(s => s.path), ['/groq/v1/chat/completions']);
});

test('a Go limit falls back, and the next provider gets no Go session or client ID', async () => {
  v.setChain([{ keyId: go.id, model: 'deepseek-v4.1-flash' }, { keyId: groq.id, model: 'llama-3.3-70b-versatile' }]);
  goStatus = 429;
  assert.equal((await post(key().key, { 'x-opencode-session': 'secret-conv' })).status, 200);
  const other = seen.find(s => s.path.startsWith('/groq/'));
  assert.equal(other.headers['x-opencode-session'], undefined);
  assert.ok(!JSON.stringify(other.headers).includes('secret-conv'));
});

test('a workspace chat uses its own chat ID', async () => {
  const k = key();
  for (const session of ['chat-1', 'chat-2']) {
    gw.openWorkspace(k.scoped.id, { mode: 'auto', session, allowPaid: true });
    const r = await post(k.key, {});
    assert.equal(r.status, 200, session + ' ' + await r.text());
    gw.closeWorkspace(k.scoped.id);
  }
  const [a, b] = sessions();
  assert.match(a, /^ses_/);
  assert.notEqual(a, b);
});

test('the OpenCode Go model list comes from the /inference path', async () => {
  const { SOURCES } = await import('../src/core/model-catalog.js');
  assert.equal(SOURCES['opencode-go'].url, 'https://opencode.ai/inference/go/v1/models');
});
