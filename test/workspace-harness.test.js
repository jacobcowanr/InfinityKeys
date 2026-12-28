// Engines behind one interface: the built-in chat, any Agent Client Protocol program, and DeepSeek Harness when installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mockServer } from './helpers.js';
import { HARNESS_API, createHarnesses, readCustomHarness } from '../src/agent-workspace/harness.js';
import { createToolBroker } from '../src/agent-workspace/tools.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';
import { createHistory } from '../src/agent-workspace/history.js';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/fake-harness');
const sse = (...parts) => [...parts.map(d => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`), 'data: [DONE]\n\n'];
const dir = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-har-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const canSandbox = sandboxSupport().harness;

async function setup(t, id, handler, { withTools = true, custom = [], ask = async () => 'once' } = {}) {
  const gw = await mockServer(handler); let session = null; t.after(async () => { await session?.stop(); await gw.close(); });
  const d = dir(t), root = path.join(d, 'p'), runtimeDir = path.join(d, 'run'); fs.mkdirSync(root); fs.mkdirSync(runtimeDir); fs.writeFileSync(path.join(root, 'a.txt'), 'file body');
  const broker = createToolBroker({ root: () => (withTools ? root : null), policy: () => ({ read: 'ask', write: 'ask', run: 'off', network: 'off' }), ask, sandbox: sandboxSupport() });
  const found = createHarnesses({ custom }).get(id), text = [];
  const harness = { ...found, start: async c => (session = await found.start(c)) };
  const ctx = { gatewayUrl: gw.url, key: 'ik-test', broker, runtimeDir, hidden: [path.join(d, 'vault')], sandbox: sandboxSupport() };
  return { gw, d, root, harness, ctx, text, emit: e => { if (e.type === 'text') text.push(e.text); } };
}

test('built-in chat: streams, keeps the conversation, and runs a tool the owner allowed', async t => {
  let n = 0;
  const x = await setup(t, 'chat', () => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: n++ === 0
    ? sse({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '{"pa' } }] }, { tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] })
    : sse({ content: 'It says ' }, { content: 'file body' }) }));
  assert.equal(x.harness.api, HARNESS_API); assert.equal((await x.harness.check(x.ctx)).state, 'ready');
  const s = await x.harness.start(x.ctx);
  const r = await s.prompt({ history: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }], text: 'read a.txt', emit: x.emit });
  assert.equal(r.text, 'It says file body'); assert.deepEqual(x.text, ['It says ', 'file body']);
  const [a, b] = x.gw.seen.map(q => JSON.parse(q.body));
  assert.deepEqual(a.messages.filter(m => m.role !== 'system').map(m => m.content), ['hi', 'hello', 'read a.txt']);
  assert.equal(b.messages.at(-1).role, 'tool'); assert.equal(b.messages.at(-1).content, 'file body');
  assert.equal(x.gw.seen[0].headers.authorization, 'Bearer ik-test');
});

test('built-in chat: works without tools when no usable model has them, and explains a refusal', async t => {
  const x = await setup(t, 'chat', (_q, body) => (JSON.parse(body).tools ? { status: 400, body: { error: { type: 'infinitykeys_capability', message: 'no tools', kind: 'tools' } } } : { headers: { 'Content-Type': 'text/event-stream' }, stream: sse({ content: 'plain' }) }));
  const s = await x.harness.start(x.ctx), notes = [];
  assert.equal((await s.prompt({ history: [], text: 'hi', emit: e => notes.push(e) })).text, 'plain'); assert.ok(notes.some(e => e.type === 'note' && e.code === 'no-tools'));
  const y = await setup(t, 'chat', () => ({ status: 403, body: { error: { type: 'infinitykeys_tier', message: 'Only free models are allowed.' } } }));
  await assert.rejects((await y.harness.start(y.ctx)).prompt({ history: [], text: 'x', emit() {} }), e => e.code === 'infinitykeys_tier' && /free/.test(e.message));
});

test('built-in chat: stopping ends the request and keeps what arrived', async t => {
  const x = await setup(t, 'chat', () => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...sse({ content: 'part' }).slice(0, 1), ...Array(400).fill(': wait\n\n')] }));
  const s = await x.harness.start(x.ctx), stop = new AbortController();
  const r = await s.prompt({ history: [], text: 'x', signal: stop.signal, emit: e => { x.emit(e); stop.abort(); } });
  assert.equal(r.stopped, true); assert.equal(r.text, 'part');
});

test('a harness folder is checked before it is accepted', t => {
  const d = dir(t), write = o => fs.writeFileSync(path.join(d, 'infinitykeys-harness.json'), JSON.stringify(o));
  const ok = JSON.parse(fs.readFileSync(path.join(fixture, 'infinitykeys-harness.json'), 'utf8'));
  assert.equal(readCustomHarness(fixture).id, 'custom-fake');
  for (const bad of [{ ...ok, apiVersion: 2 }, { ...ok, protocol: 'magic' }, { ...ok, id: '../x' }, { ...ok, command: [] }, { ...ok, command: 'sh -c x' }, { ...ok, env: { NODE_OPTIONS: '--require x' } }, { ...ok, env: { A: '${vault}' } }]) {
    write(bad); assert.throws(() => readCustomHarness(d), Error, JSON.stringify(bad));
  }
});

test('where the computer can\'t confine a separate program, only the built-in chat runs', async t => {
  const none = { harness: false, commands: false, network: false, how: '' }, h = createHarnesses({ custom: [fixture] });
  for (const id of ['dsh', 'custom-fake']) {
    assert.equal((await h.get(id).check({ sandbox: none })).state, 'unsupported');
    await assert.rejects(h.get(id).start({ sandbox: none }), /can't be confined|isn't available/);
  }
  assert.equal((await h.get('chat').check({ sandbox: none })).state, 'ready'); assert.ok(t);
});

test('another engine takes over with no change to the gateway: multi-turn, tools, live process', { skip: !canSandbox }, async t => {
  const x = await setup(t, 'custom-fake', (_q, body) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: sse({ content: `echo:${JSON.parse(body).messages[0].content}` }) }), { custom: [fixture] });
  assert.equal((await x.harness.check(x.ctx)).state, 'ready');
  const s = await x.harness.start(x.ctx);
  const one = await s.prompt({ history: [{ role: 'user', text: 'earlier question' }, { role: 'assistant', text: 'earlier answer' }], text: 'USE TOOL', emit: x.emit });
  assert.match(one.text, /^echo:1\|[\s\S]*earlier question[\s\S]*earlier answer[\s\S]*USE TOOL[\s\S]*\|file body$/);
  const two = await s.prompt({ history: [], text: 'second', emit: x.emit }); assert.equal(two.text, 'echo:2|second|');
  await s.stop(); await assert.rejects(s.prompt({ history: [], text: 'x', emit() {} }));
});

test('an engine can\'t read the vault, see other keys or reach the internet; a crash is an error, not a hang', { skip: !canSandbox }, async t => {
  process.env.SOME_API_KEY = 'must-not-leak'; t.after(() => { delete process.env.SOME_API_KEY; });
  const x = await setup(t, 'custom-fake', () => ({ body: {} }), { custom: [fixture] });
  fs.mkdirSync(path.join(x.d, 'vault')); fs.writeFileSync(path.join(x.d, 'vault/vault.enc'), 'SEALED');
  const s = await x.harness.start(x.ctx);
  const out = JSON.parse((await s.prompt({ history: [], text: `PROBE ${path.join(x.d, 'vault/vault.enc')}`, emit() {} })).text);
  assert.equal(out.vault, 'EPERM'); assert.deepEqual(out.env, ['MY_KEY']); assert.notEqual(out.direct, 'open');
  await assert.rejects(s.prompt({ history: [], text: 'CRASH', emit() {} }), /stopped/i); await s.stop();
});

test('stopping an engine\'s turn', { skip: !canSandbox }, async t => {
  const x = await setup(t, 'custom-fake', async () => { await new Promise(r => setTimeout(r, 4000)); return { body: {} }; }, { custom: [fixture] });
  const s = await x.harness.start(x.ctx), stop = new AbortController(), t0 = Date.now();
  setTimeout(() => stop.abort(), 200);
  assert.equal((await s.prompt({ history: [], text: 'slow', signal: stop.signal, emit() {} })).stopped, true); assert.ok(Date.now() - t0 < 3500);
});

const dshReady = canSandbox && (await createHarnesses().get('dsh').check({ sandbox: sandboxSupport() })).state === 'ready';
test('DeepSeek Harness: answers through the gateway with only InfinityKeys\' tools', { skip: !dshReady && 'DeepSeek Harness is not installed here' }, async t => {
  const ev = (type, d) => `event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`;
  const reply = (block, delta, stop) => [ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 1 } } }),
    ev('content_block_start', { index: 0, content_block: block }), ev('content_block_delta', { index: 0, delta }), ev('content_block_stop', { index: 0 }), ev('message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 3 } }), ev('message_stop', {})];
  const x = await setup(t, 'dsh', (_q, body) => { const j = JSON.parse(body || '{}'), tool = j.tools?.find(d => /read_file/.test(d.name)), done = JSON.stringify(j.messages?.at(-1) || '').includes('tool_result');
    return { headers: { 'Content-Type': 'text/event-stream' }, stream: tool && !done ? reply({ type: 'tool_use', id: 'u1', name: tool.name, input: {} }, { type: 'input_json_delta', partial_json: '{"path":"a.txt"}' }, 'tool_use') : reply({ type: 'text', text: '' }, { type: 'text_delta', text: 'Done.' }, 'end_turn') }; });
  const s = await x.harness.start(x.ctx);
  assert.equal((await s.prompt({ history: [], text: 'read a.txt', emit: x.emit })).text, 'Done.');
  const calls = x.gw.seen.map(q => ({ url: q.url, ...JSON.parse(q.body || '{}') }));
  assert.ok(calls.every(c => c.url.startsWith('/deepseek/')), 'nothing else is called');
  assert.equal(calls.length, 2, `only the two turns, no background requests: ${calls.map(c => c.url)}`);
  const names = calls[0].tools.map(d => d.name); assert.deepEqual(names.filter(n => !/^mcp__infinitykeys__/.test(n)), [], 'none of its own tools');
  assert.match(JSON.stringify(calls[1].messages), /file body/);
});

test('conversations are encrypted, listed newest first, and gone when deleted', t => {
  const d = path.join(dir(t), 'chats'), key = crypto.randomBytes(32), h = createHistory({ dir: () => d, key: () => key });
  const a = h.save({ title: 'First secret plan', messages: [{ role: 'user', text: 'my private text' }] }), b = h.save({ title: 'Second', messages: [] });
  assert.deepEqual(h.list().map(c => c.title), ['Second', 'First secret plan']);
  for (const f of fs.readdirSync(d)) assert.doesNotMatch(fs.readFileSync(path.join(d, f), 'utf8'), /secret|private/);
  assert.equal(h.get(a.id).messages[0].text, 'my private text');
  h.save({ ...h.get(a.id), title: 'Renamed' }); assert.equal(h.list()[0].title, 'Renamed'); assert.equal(h.list().length, 2);
  assert.throws(() => h.get('../vault')); assert.equal(createHistory({ dir: () => d, key: () => crypto.randomBytes(32) }).list().length, 0, 'unreadable with another key');
  h.remove(b.id); assert.equal(h.list().length, 1); h.clear(); assert.equal(h.list().length, 0); assert.equal(fs.existsSync(d), false);
});
