// Agent Workspace's Local / Uncensored choice: only the ik:uncensored models on this computer, never a cloud provider.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fitHistory } from '../src/core/local-chat.js';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome, mockServer } from './helpers.js';

let home, work, vault, gw, local, cloud, reply, cloudCalls, ws, notes; const K = {};
const sse = (...parts) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...parts.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`),
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\n`, 'data: [DONE]\n\n'] });
const asked = () => local.seen.filter(s => s.method === 'POST').map(s => JSON.parse(s.body));
const last = id => ws.chat(id).messages.at(-1);
const ask = async (text, pick = { mode: 'local' }, chatId = null) => { const { id } = await ws.send({ text, pick, chatId }); await ws.idle(); return id; };
const route = entries => vault.updateSettings({ routes: { ...vault.getSettings().routes, 'ik:uncensored': entries } });
const BIG = { provider: 'custom', model: 'big-local' }, SMALL = { provider: 'custom', model: 'small-local' };

beforeEach(async () => {
  home = tempHome(); work = fs.realpathSync(fs.mkdtempSync(path.join(path.dirname(home), 'ik-wl-'))); cloudCalls = []; notes = [];
  const { Vault } = await import('../src/core/vault.js'), { createGateway } = await import('../src/core/gateway.js'), { createAgentWorkspace } = await import('../src/main/agent-workspace.js');
  reply = () => sse('Hel', 'lo');
  local = await mockServer((req, body) => (req.method === 'GET' ? { body: { data: [{ id: 'big-local', max_model_len: 4096 }, { id: 'small-local' }] } } : reply(JSON.parse(body))));
  cloud = await mockServer(() => sse('from the cloud'));
  vault = new Vault().init();
  const add = (name, provider, baseUrl) => { vault.addKey({ name, provider, secret: `fake-${name}-000000000000000000`, baseUrl }); K[name] = vault.getKey(name).id; };
  add('groq', 'groq', 'https://cloud.example/v1'); add('big', 'custom', `${local.url}/v1`); add('small', 'custom', `${local.url}/v1`);
  add('rented', 'custom', 'https://gpu.example/v1'); add('lan', 'custom', 'http://192.168.1.50:8000/v1');
  vault.setChain([{ keyId: K.groq, model: 'llama-3.3-70b-versatile' }]);
  route([{ ...BIG, keyId: K.big }, { ...SMALL, keyId: K.small }]);
  const net = (url, o) => { if (String(url).startsWith(local.url)) return fetch(url, o); cloudCalls.push(String(url)); return fetch(`${cloud.url}/v1/chat/completions`, o); };
  gw = createGateway({ vault, fetchImpl: net }); await gw.start(0);
  ws = createAgentWorkspace({ vault: () => vault, gateway: () => gw, profile: () => 'default', send: e => { if (e.type === 'note') notes.push(e.code); }, requireUnlock: async () => {}, hidden: () => [home], tempDir: () => work });
});
afterEach(async () => { ws?.stopAll(); await gw.stop(); await local.close(); await cloud.close(); for (const d of [home, work]) fs.rmSync(d, { recursive: true, force: true }); });

test('the private list is offered on its own, apart from the Universal Key models', () => {
  const st = ws.state();
  assert.deepEqual(st.local.map(m => [m.keyName, m.model]), [['big', 'big-local'], ['small', 'small-local']]);
  assert.deepEqual(st.models.map(m => m.model), ['llama-3.3-70b-versatile']);
  assert.doesNotMatch(JSON.stringify(st), /fake-/);
});

test('Local answers from the first local model, at no cost and without a yes for paid models', async () => {
  const id = await ask('hi');
  assert.equal(last(id).text, 'Hello'); assert.equal(last(id).served.model, 'big-local'); assert.equal(last(id).usage.cost, 0);
  assert.equal(ws.state().access.paid, false); assert.deepEqual(cloudCalls, []);
});

test('Local works with nothing in the Universal Key', async () => {
  vault.setChain([]); assert.equal(last(await ask('hi')).text, 'Hello');
});

test('when the first local model fails, the next local one answers', async () => {
  reply = b => (b.model === 'big-local' ? { status: 507, body: { error: 'out of memory' } } : sse('small here'));
  const id = await ask('hi'); assert.equal(last(id).served.model, 'small-local'); assert.equal(last(id).served.attempts, 2); assert.deepEqual(cloudCalls, []);
});

test('when every local model fails, the chat shows an error and no cloud provider is asked', async () => {
  reply = () => ({ status: 500, body: { error: 'x' } });
  const id = await ask('private question');
  assert.ok(last(id).error.message); assert.equal(last(id).served, undefined); assert.equal(last(id).text, '');
  assert.deepEqual([...new Set(asked().map(b => b.model))], ['big-local', 'small-local']);
  assert.deepEqual(cloudCalls, []); assert.equal(cloud.seen.length, 0);
});

test('when the local server is off, the chat shows an error and no cloud provider is asked', async () => {
  await local.close(); const id = await ask('private question');
  assert.ok(last(id).error.message); assert.deepEqual(cloudCalls, []); assert.equal(cloud.seen.length, 0);
});

test('one local model stays on that model', async () => {
  reply = () => ({ status: 500, body: { error: 'x' } });
  const id = await ask('hi', { mode: 'local', keyId: K.small, model: 'small-local' });
  assert.ok(last(id).error); assert.deepEqual([...new Set(asked().map(b => b.model))], ['small-local']); assert.deepEqual(cloudCalls, []);
  await assert.rejects(ask('hi', { mode: 'local', keyId: K.groq, model: 'llama-3.3-70b-versatile' }), /isn't in your ik:uncensored list/);
});

test('entries that leave this computer are never offered or used', async () => {
  vault.addKey({ name: 'loop', provider: 'custom', secret: 'fake-loop-000000000000000000', baseUrl: `http://127.0.0.1:${gw.port}/v1` });
  vault.addKey({ name: 'relay', provider: 'omniroute', secret: 'fake-relay-000000000000000000', baseUrl: `${local.url}/v1` });
  route([{ ...BIG, keyId: K.rented }, { ...BIG, keyId: K.lan }, { ...BIG, keyId: vault.getKey('loop').id }, { provider: 'omniroute', model: 'x', keyId: vault.getKey('relay').id }, { provider: 'custom', model: 'gpt-oss:120b-cloud', keyId: K.big }]);
  assert.deepEqual(ws.state().local, []);
  await assert.rejects(ask('hi'), /Add a model on this computer/); assert.deepEqual(cloudCalls, []); assert.equal(local.seen.length, 0);
});

test('the other choices never use the private list', async () => {
  for (const mode of ['auto', 'balanced']) { const id = await ask('hi', { mode }); assert.notEqual(last(id).served?.provider, 'custom'); }
  assert.equal(asked().length, 0);
  await assert.rejects(ask('hi', { mode: 'model', keyId: K.big, model: 'big-local' }), /fallback chain/);
});

test('a spending limit or a usage cap doesn\'t stop local models, which cost nothing', async () => {
  await ws.setAccess({ paid: true, budgetUsd: 5 }); assert.equal(last(await ask('hi')).text, 'Hello'); assert.deepEqual(cloudCalls, []);
});

test('a long chat drops its oldest messages to fit the local model, and says so', async () => {
  let id = await ask('first ' + 'a'.repeat(8000)); await ask('second ' + 'b'.repeat(3000), { mode: 'local' }, id); await ask('third', { mode: 'local' }, id);
  const m = asked().at(-1).messages; assert.equal(m[0].role, 'system'); assert.equal(m[1].role, 'user');
  assert.doesNotMatch(JSON.stringify(m), /first a/); assert.match(JSON.stringify(m), /second b/); assert.equal(m.at(-1).content, 'third');
  assert.ok(notes.includes('history-trimmed')); assert.equal(ws.chat(id).messages.length, 6, 'the saved chat keeps everything');
});

test('a chat that fits is sent whole', async () => {
  const id = await ask('my cat is Miso'); await ask('what is my cat called?', { mode: 'local' }, id);
  assert.deepEqual(asked().at(-1).messages.filter(x => x.role !== 'system').map(x => x.content), ['my cat is Miso', 'Hello', 'what is my cat called?']); assert.deepEqual(notes, []);
});

test('a full chat keeps the same starting message for several turns, so the server can reuse what it already read', () => {
  const said = n => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `${i} `.padEnd(800, 'x') })), now = [{ text: 'next' }];
  const starts = [], context = 8000;
  for (let n = 40; n <= 80; n += 2) {
    const sent = fitHistory(said(n), { context, now });
    assert.equal(sent[0].role, 'user'); assert.equal(sent.at(-1).text, said(n).at(-1).text, 'the newest message is always sent');
    assert.ok(sent.reduce((t, m) => t + m.text.length / 4, 0) <= context - 1500, 'it fits'); assert.ok(sent.length >= 16, 'it keeps a useful amount');
    starts.push(sent[0].text);
  }
  const moves = starts.filter((x, i) => i && x !== starts[i - 1]).length;
  assert.ok(moves <= 5, `the start moved ${moves} times in ${starts.length} turns`);
});
