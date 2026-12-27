// The Agent Workspace end to end without a window: real vault, real gateway, mock providers, both kinds of engine.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome, mockServer } from './helpers.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/fake-harness');
let home, work, vault, gw, up, reply, ws, events, profileId, caps; const K = {};
const sse = (...parts) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...parts.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`),
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\n`, 'data: [DONE]\n\n'] });
const callTool = (name, args) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name, arguments: JSON.stringify(args) } }] } }] })}\n\n`, 'data: [DONE]\n\n'] });
const sent = () => up.seen.map(s => JSON.parse(s.body));
const until = async (f, ms = 5000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 10)); } throw new Error('timed out'); };
const last = id => ws.chat(id).messages.at(-1);

async function make() {
  const { createAgentWorkspace } = await import('../src/main/agent-workspace.js');
  return createAgentWorkspace({ vault: () => vault, gateway: () => gw, profile: () => profileId, send: e => events.push(e), requireUnlock: async () => {}, audit: e => events.push({ type: 'audit', e }),
    balancedOrder: () => [K.router, K.groq, K.openai], capabilities: (p, m) => caps(p, m), modelsFor: async key => (key.id === K.router ? [{ id: 'openrouter/free' }, { id: 'other/model:free' }] : []), hidden: () => [home], tempDir: () => work });
}
beforeEach(async () => {
  home = tempHome(); work = fs.realpathSync(fs.mkdtempSync(path.join(path.dirname(home), 'ik-ws-'))); events = []; profileId = 'default'; caps = () => null;
  const { Vault } = await import('../src/core/vault.js'), { createGateway } = await import('../src/core/gateway.js');
  reply = () => sse('Hel', 'lo'); up = await mockServer((req, body) => reply(JSON.parse(body), req)); vault = new Vault().init();
  const add = (name, provider) => { vault.addKey({ name, provider, secret: `fake-${name}-000000000000000000`, baseUrl: up.url }); K[name] = vault.getKey(name).id; };
  add('groq', 'groq'); add('router', 'openrouter'); add('openai', 'openai');
  vault.setChain([{ keyId: K.groq, model: 'llama-3.3-70b-versatile' }, { keyId: K.router, model: 'openrouter/free' }, { keyId: K.openai, model: 'gpt-4o' }]);
  gw = createGateway({ vault, fetchImpl: (url, o) => (String(url).startsWith(up.url) ? fetch(url, o) : Promise.reject(new Error('unexpected host'))) }); await gw.start(0);
  ws = await make(); await ws.setHarness('chat');
});
afterEach(async () => { ws?.stopAll(); await gw.stop(); await up.close(); for (const d of [home, work]) fs.rmSync(d, { recursive: true, force: true }); });

test('add a key, ask, get an answer: live text, who answered, speed and usage all from the real request', async () => {
  const { id } = await ws.send({ text: 'What is 2+2?' }); await ws.idle();
  const c = ws.chat(id), a = c.messages[1];
  assert.equal(c.title, 'What is 2+2?'); assert.equal(a.text, 'Hello'); assert.equal(a.served.provider, 'groq'); assert.equal(a.served.model, 'llama-3.3-70b-versatile'); assert.equal(a.served.attempts, 1);
  assert.deepEqual([a.usage.tokensIn, a.usage.tokensOut], [7, 3]); assert.ok(a.usage.firstMs >= 0 && a.usage.totalMs >= a.usage.firstMs);
  assert.deepEqual(events.filter(e => e.type === 'text').map(e => e.text), ['Hel', 'lo']);
  const key = vault.read().scopedKeys.find(s => s.client === 'agent-workspace'); assert.equal(key.tier, 'free'); assert.equal(key.label, 'Agent Workspace');
  assert.doesNotMatch(JSON.stringify([ws.state(), events, c]), /ik-[\w-]{20}|fake-/, 'no key reaches the page');
});

test('conversations continue, survive a restart, and can be deleted', async () => {
  const { id } = await ws.send({ text: 'one' }); await ws.idle(); await ws.send({ chatId: id, text: 'two' }); await ws.idle();
  assert.deepEqual(sent()[1].messages.filter(m => m.role !== 'system').map(m => m.content), ['one', 'Hello', 'two']);
  ws.stopAll(); ws = await make();
  assert.equal(ws.chats()[0].id, id); await ws.send({ chatId: id, text: 'three' }); await ws.idle(); assert.equal(ws.chat(id).messages.length, 6);
  ws.removeChat(id); assert.equal(ws.chats().length, 0); assert.throws(() => ws.chat(id));
});

test('a provider failure uses the configured fallback and says so; when all fail the chat explains', async () => {
  reply = body => (body.model.startsWith('llama') ? { status: 500, body: { error: 'x' } } : sse('ok'));
  const { id } = await ws.send({ text: 'hi' }); await ws.idle();
  assert.equal(last(id).served.provider, 'openrouter'); assert.equal(last(id).served.attempts, 2);
  reply = () => ({ status: 500, body: { error: 'x' } }); await ws.send({ chatId: id, text: 'again' }); await ws.idle();
  assert.ok(last(id).error.message); assert.equal(last(id).served, undefined);
});

test('paid models need the owner\'s yes, and an individual pick is never swapped', async () => {
  const pick = { mode: 'model', keyId: K.openai, model: 'gpt-4o' }, { id } = await ws.send({ text: 'hi', pick }); await ws.idle();
  assert.equal(last(id).error.code, 'infinitykeys_tier'); assert.equal(up.seen.length, 0);
  await ws.setAccess({ paid: true, budgetUsd: 5, budgetPeriod: 'monthly' });
  assert.deepEqual([ws.state().access.paid, ws.state().access.budgetUsd], [true, 5]);
  reply = () => ({ status: 500, body: { error: 'x' } }); await ws.send({ chatId: id, text: 'hi', pick }); await ws.idle(); assert.deepEqual([...new Set(sent().map(b => b.model))], ['gpt-4o']);
  await ws.setAccess({ paid: false }); assert.equal(vault.read().scopedKeys[0].tier, 'free');
});

test('another model of a chained key works only when that key\'s own list has it', async () => {
  await ws.send({ text: 'hi', pick: { mode: 'model', keyId: K.router, model: 'other/model:free' } }); await ws.idle(); assert.equal(sent()[0].model, 'other/model:free');
  await assert.rejects(ws.send({ text: 'hi', pick: { mode: 'model', keyId: K.router, model: 'made/up' } }), /isn't available/);
  await assert.rejects(ws.send({ text: 'hi', pick: { mode: 'nope' } }), /Choose/);
});

test('stopping keeps what arrived', async () => {
  reply = () => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...sse('part').stream.slice(0, 1), ...Array(800).fill(': wait\n\n')] });
  const { id } = await ws.send({ text: 'long' }); await until(() => events.some(e => e.type === 'text')); assert.equal(ws.state().running, id);
  await assert.rejects(ws.send({ text: 'second' }), /still working/); ws.stop(); await ws.idle();
  assert.equal(last(id).text, 'part'); assert.equal(last(id).stopped, true); assert.equal(ws.state().running, null);
});

test('revoking its key stops it until the owner reconnects', async () => {
  const { id } = await ws.send({ text: 'hi' }); await ws.idle(); vault.revokeScopedKey(vault.read().scopedKeys[0].id);
  assert.equal(ws.state().access.state, 'revoked'); await assert.rejects(ws.send({ chatId: id, text: 'more' }), /revoked/); assert.equal(up.seen.length, 1);
  await ws.reconnect(); await ws.send({ chatId: id, text: 'more' }); await ws.idle(); assert.equal(last(id).text, 'Hello');
  assert.equal(vault.read().scopedKeys.length, 2, 'the revoked record stays');
});

test('locking or switching profile stops the turn, saves it in its own profile and closes the key', async () => {
  reply = () => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...sse('part').stream.slice(0, 1), ...Array(800).fill(': wait\n\n')] });
  const { id } = await ws.send({ text: 'secret' }); await until(() => events.some(e => e.type === 'text'));
  ws.stopAll(); assert.equal(last(id).stopped, true);
  const count = events.length; const other = tempHome(); profileId = 'other'; await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(ws.chats(), []); assert.equal(fs.existsSync(path.join(other, 'agent-chats')), false, 'nothing is written into the next profile'); assert.equal(events.slice(count).some(e => e.type === 'text'), false);
  process.env.INFINITYKEYS_HOME = home; fs.rmSync(other, { recursive: true, force: true });
});

test('files stay closed until a folder is chosen, then each use is asked, answered and recorded', async () => {
  const project = path.join(work, 'project'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'a.txt'), 'file body');
  let first = true; reply = body => { const done = body.messages.at(-1).role === 'tool'; return done ? sse(`got ${body.messages.at(-1).content}`) : first ? sse('no tools') : callTool('read_file', { path: 'a.txt' }); };
  const { id } = await ws.send({ text: 'read' }); await ws.idle(); assert.equal(sent()[0].tools, undefined); first = false;
  assert.throws(() => ws.setFolder(id, home)); ws.setFolder(id, project);
  await ws.send({ chatId: id, text: 'read' }); const ask = await until(() => events.find(e => e.type === 'ask'));
  assert.deepEqual([ask.tool, ask.target, ws.state().pending.length], ['read_file', 'a.txt', 1]); ws.answer({ id: ask.id, answer: 'once' }); await ws.idle();
  assert.equal(last(id).text, 'got file body'); assert.deepEqual(last(id).tools, [{ tool: 'read_file', ok: true }]);
  assert.ok(events.some(e => e.type === 'audit' && e.e.event === 'agent_tool' && e.e.tool === 'read_file')); assert.doesNotMatch(JSON.stringify(events.filter(e => e.type === 'audit')), /a\.txt|file body/);
  await ws.send({ chatId: id, text: 'read' }); await until(() => ws.state().pending.length); ws.stop(); await ws.idle(); assert.equal(ws.state().pending.length, 0, 'stopping answers no');
});

test('models that lack tools or pictures are skipped, from the catalog', async () => {
  caps = (_p, m) => ({ images: !m.startsWith('llama'), tools: true, context: 0 });
  const { id } = await ws.send({ text: 'look', files: [{ kind: 'image', name: 'a.png', mime: 'image/png', data: 'iVBORw0KGgo=' }] }); await ws.idle();
  assert.equal(last(id).served.provider, 'openrouter'); assert.equal(sent()[0].messages.at(-1).content[1].type, 'image_url');
  caps = () => ({ images: false, tools: true, context: 0 }); await ws.send({ chatId: id, text: 'and now without one' }); await ws.idle();
  assert.equal(last(id).text, 'Hello', 'an earlier picture does not block a text-only model'); assert.ok(last(id).notes.includes('images-left-out'));
});

test('settings that can\'t be enforced are refused; removing all chats clears them', async () => {
  assert.throws(() => ws.setPolicy({ run: 'allow' })); assert.throws(() => ws.setPolicy({ read: 'yes' })); assert.throws(() => ws.setPolicy({ nope: 'ask' }));
  ws.setPolicy({ write: 'off' }); assert.equal(ws.state().policy.write, 'off'); assert.deepEqual([ws.state().policy.read, ws.state().policy.run, ws.state().policy.network], ['ask', 'off', 'off']);
  await ws.send({ text: 'x' }); await ws.idle(); ws.clearChats(); assert.equal(ws.chats().length, 0);
});

test('another engine: same keys, same chat, key replaced at every start', { skip: !sandboxSupport().harness }, async () => {
  const { id } = await ws.send({ text: 'before' }); await ws.idle(); const hash = () => vault.read().scopedKeys[0].hash, one = hash(), keys = JSON.stringify(vault.read().keys.map(k => [k.id, k.provider, k.baseUrl]));
  ws.addHarness(fixture); await ws.setHarness('custom-fake');
  reply = body => sse(`echo ${body.messages[0].content}`); await ws.send({ chatId: id, text: 'after' }); await ws.idle();
  assert.match(last(id).text, /before[\s\S]*Hello[\s\S]*after/); assert.equal(last(id).engine, 'custom-fake'); assert.equal(last(id).served.provider, 'groq'); assert.notEqual(hash(), one);
  assert.equal(events.filter(e => e.type === 'text').at(-1).text.startsWith('echo'), true, 'live text comes from the gateway');
  assert.equal(JSON.stringify(vault.read().keys.map(k => [k.id, k.provider, k.baseUrl])), keys);
  ws.removeHarness('custom-fake'); assert.notEqual(ws.state().engine.active, 'custom-fake');
});

test('an engine that can\'t start hands over to the built-in chat, and the page says so', { skip: !sandboxSupport().harness }, async () => {
  const bad = path.join(work, 'bad'); fs.mkdirSync(bad); fs.writeFileSync(path.join(bad, 'x.mjs'), 'process.exit(1)');
  fs.writeFileSync(path.join(bad, 'infinitykeys-harness.json'), JSON.stringify({ apiVersion: 1, id: 'bad', name: 'Bad', protocol: 'acp', command: ['node', 'x.mjs'] }));
  ws.addHarness(bad); await ws.setHarness('custom-bad'); const { id } = await ws.send({ text: 'hi' }); await ws.idle();
  assert.equal(last(id).text, 'Hello'); assert.equal(last(id).engine, 'chat'); assert.ok(last(id).notes.includes('engine-fallback'));
});

test('the cost under an answer uses the price shown beside the model', async () => {
  await ws.setAccess({ paid: true }).catch(() => {}); const m = ws.state().models.find(x => x.keyId === K.openai); assert.ok(m.cost.in > 0, 'the picker gets a real price');
  const { id } = await ws.send({ text: 'hi', pick: { mode: 'model', keyId: K.openai, model: m.model } }); await ws.idle(); const u = last(id).usage;
  assert.ok(Math.abs(u.cost - (7 * m.cost.in + 3 * m.cost.out) / 1e6) < 1e-12);
});
