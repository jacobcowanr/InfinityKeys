// The Agent Workspace's own gateway credential: routing goals, provider capabilities, live text, and its limits.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome, mockServer } from './helpers.js';

let home, vault, gw, base, up, reply;
const K = {};
const sse = (...parts) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [
  ...parts.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`),
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\n`, 'data: [DONE]\n\n'] });
const models = () => up.seen.map(s => JSON.parse(s.body).model);

beforeEach(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  reply = () => sse('Hel', 'lo');
  up = await mockServer((req, body) => reply(JSON.parse(body), req));
  vault = new Vault().init();
  const add = (name, provider) => { vault.addKey({ name, provider, secret: `fake-${name}-000000000000000000`, baseUrl: up.url }); K[name] = vault.getKey(name).id; };
  add('groq', 'groq'); add('openai', 'openai'); add('router', 'openrouter');
  vault.setChain([{ keyId: K.openai, model: 'gpt-4o' }, { keyId: K.groq, model: 'llama-3.3-70b-versatile' }, { keyId: K.router, model: 'openrouter/free' }]);
  // Only the mock may be called: a routing mistake fails here instead of reaching a real provider.
  gw = createGateway({ vault, fetchImpl: (url, o) => (String(url).startsWith(up.url) ? fetch(url, o) : Promise.reject(new Error(`unexpected ${new URL(url).host}`))) }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
afterEach(async () => { await gw.stop(); await up.close(); fs.rmSync(home, { recursive: true, force: true }); });

const mint = (extra = {}) => vault.createScopedKey({ label: 'Agent Workspace', client: 'agent-workspace', ...extra });
const chat = (key, body = {}) => fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'auto', stream: true, messages: [{ role: 'user', content: 'hi' }], ...body }) });
const dsh = (key, body = {}) => fetch(`${base}/deepseek/v1/messages`, { method: 'POST', headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'deepseek-v4-flash', max_tokens: 100, stream: true, messages: [{ role: 'user', content: 'hi' }], ...body }) });

test('the workspace key works only while the app holds a route open for it', async () => {
  const { key, scoped } = mint();
  let r = await chat(key); assert.equal(r.status, 403); assert.equal((await r.json()).error.type, 'infinitykeys_workspace_closed');
  assert.equal(up.seen.length, 0);
  gw.openWorkspace(scoped.id, { mode: 'auto' });
  r = await chat(key); assert.equal(r.status, 200); await r.text();
  gw.closeWorkspace(scoped.id);
  r = await chat(key); assert.equal(r.status, 403); await r.text();
});

test('rotating the key ends the old one at once and keeps its name, limits and history', async () => {
  const { key, scoped } = mint({ tier: 'free' });
  gw.openWorkspace(scoped.id, { mode: 'auto' });
  const next = vault.rotateScopedKey(scoped.id);
  assert.equal(next.scoped.id, scoped.id); assert.equal(next.scoped.tier, 'free'); assert.notEqual(next.key, key);
  let r = await chat(key); assert.equal(r.status, 401); await r.text();
  r = await chat(next.key); assert.equal(r.status, 200); await r.text();
  vault.revokeScopedKey(scoped.id);
  r = await chat(next.key); assert.equal(r.status, 401); await r.text();
  assert.throws(() => vault.rotateScopedKey(scoped.id), /revoked/i);
});

test('auto follows the chain; one model stays on that model; Balanced follows the order it is given', async () => {
  const { key, scoped } = mint();
  const go = async pick => { up.seen.length = 0; gw.openWorkspace(scoped.id, pick); const r = await chat(key, { model: 'something-else' }); await r.text(); return [r.status, models()]; };
  assert.deepEqual(await go({ mode: 'auto' }), [200, ['gpt-4o']]);
  assert.deepEqual(await go({ mode: 'model', keyId: K.groq, model: 'llama-3.3-70b-versatile' }), [200, ['llama-3.3-70b-versatile']]);
  assert.deepEqual(await go({ mode: 'balanced', order: [K.router, K.openai, K.groq] }), [200, ['openrouter/free']]);
  reply = () => ({ status: 500, body: { error: { message: 'down' } } });
  const [status, tried] = await go({ mode: 'model', keyId: K.groq, model: 'llama-3.3-70b-versatile' });
  assert.ok(status >= 500); assert.deepEqual([...new Set(tried)], ['llama-3.3-70b-versatile'], 'a chosen model is never swapped for another');
});

test('Cheapest reaches DSH too: a paid DeepSeek key does not jump the queue', async () => {
  vault.addKey({ name: 'deep', provider: 'deepseek', secret: 'sk-fakeDeep0000000000000', baseUrl: up.url }); const deep = vault.getKey('deep').id;
  vault.setChain([{ keyId: deep, model: 'deepseek-chat' }, { keyId: K.groq, model: 'llama-3.3-70b-versatile' }]);
  const { key, scoped } = mint();
  gw.openWorkspace(scoped.id, { mode: 'cheap' });
  const r = await dsh(key); assert.equal(r.status, 200); assert.match(await r.text(), /content_block_delta/);
  assert.deepEqual(models(), ['llama-3.3-70b-versatile']);
});

test('a provider failure moves to the next key, and the page hears who answered and the live text', async () => {
  const { key, scoped } = mint(); const served = [], chunks = [];
  reply = b => (b.model === 'gpt-4o' ? { status: 503, body: { error: { message: 'down' } } } : sse('Hel', 'lo'));
  gw.openWorkspace(scoped.id, { mode: 'auto', onServed: s => served.push(s), onChunk: c => chunks.push(Buffer.from(c).toString()) });
  const r = await dsh(key); await r.text();
  assert.equal(r.status, 200);
  assert.equal(served.length, 1);
  assert.equal(served[0].provider, 'groq'); assert.equal(served[0].model, 'llama-3.3-70b-versatile'); assert.equal(served[0].attempts, 2);
  assert.match(chunks.join(''), /"text":"Hel"/);
  assert.equal(JSON.stringify([served, chunks]).includes('fake-groq'), false, 'no provider key reaches the page');
});

test('free-only holds in every mode', async () => {
  const { key, scoped } = mint({ tier: 'free' });
  for (const mode of ['auto', 'best', 'fast', 'cheap']) {
    up.seen.length = 0; gw.openWorkspace(scoped.id, { mode });
    const r = await chat(key); await r.text(); assert.equal(r.status, 200, mode); assert.ok(!models().includes('gpt-4o'), mode);
  }
  up.seen.length = 0; gw.openWorkspace(scoped.id, { mode: 'model', keyId: K.openai, model: 'gpt-4o' });
  const r = await chat(key); assert.equal(r.status, 403); assert.equal((await r.json()).error.type, 'infinitykeys_tier'); assert.equal(up.seen.length, 0);
});

test('free-only never uses a paid model you pinned on a provider with a free tier', async () => {
  vault.addKey({ name: 'gemini', provider: 'google', secret: 'fake-gemini-000000000000000000', baseUrl: up.url }); const id = vault.getKey('gemini').id;
  vault.setChain([{ keyId: id, model: 'gemini-2.5-pro' }, { keyId: K.groq, model: 'llama-3.3-70b-versatile' }]);
  const { key, scoped } = mint({ tier: 'free' });
  for (const mode of ['auto', 'best', 'fast', 'cheap']) {
    up.seen.length = 0; gw.openWorkspace(scoped.id, { mode }); const r = await chat(key); await r.text();
    assert.equal(r.status, 200, mode); assert.deepEqual(models(), ['llama-3.3-70b-versatile'], mode);
  }
  up.seen.length = 0; gw.openWorkspace(scoped.id, { mode: 'model', keyId: id, model: 'gemini-2.5-pro' });
  const r = await chat(key); assert.equal(r.status, 403); assert.equal((await r.json()).error.type, 'infinitykeys_tier'); assert.equal(up.seen.length, 0);
});

test('tools and pictures only go to models not known to lack them, and tools of its own are dropped', async () => {
  const { key, scoped } = mint();
  const can = (_p, model) => (model === 'gpt-4o' ? { tools: false, images: false, context: 1000 } : { tools: true, images: false });
  const tool = name => ({ type: 'function', function: { name, parameters: { type: 'object' } } });
  gw.openWorkspace(scoped.id, { mode: 'auto', capabilities: can, allowTool: n => n === 'read_file' });
  let r = await chat(key, { tools: [tool('read_file'), tool('bash')] }); await r.text();
  assert.deepEqual(models(), ['llama-3.3-70b-versatile']);
  assert.deepEqual(JSON.parse(up.seen[0].body).tools.map(t => t.function.name), ['read_file']);
  up.seen.length = 0;
  r = await chat(key, { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] }] });
  assert.equal(r.status, 400); assert.equal((await r.json()).error.type, 'infinitykeys_capability'); assert.equal(up.seen.length, 0);
  r = await chat(key, { messages: [{ role: 'user', content: 'x'.repeat(8000) }] }); await r.text();
  assert.deepEqual(models(), ['llama-3.3-70b-versatile'], 'too long for the first model');
});
