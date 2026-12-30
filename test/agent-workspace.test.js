// The Agent Workspace end to end without a window: real vault, real gateway, mock providers, both kinds of engine.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome, mockServer } from './helpers.js';
import { fakeOpenAI } from './fixtures/fake-openai.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/fake-harness');
let home, work, vault, gw, up, reply, ws, events, profileId, caps, chatgpt = null; const K = {};
const sse = (...parts) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...parts.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`),
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\n`, 'data: [DONE]\n\n'] });
const callTool = (name, args) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name, arguments: JSON.stringify(args) } }] } }] })}\n\n`, 'data: [DONE]\n\n'] });
const sent = () => up.seen.map(s => JSON.parse(s.body));
const until = async (f, ms = 5000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 10)); } throw new Error('timed out'); };
const last = id => ws.chat(id).messages.at(-1);

async function make(more = {}) {
  const { createAgentWorkspace } = await import('../src/main/agent-workspace.js');
  return createAgentWorkspace({ vault: () => vault, gateway: () => gw, profile: () => profileId, send: e => events.push(e), requireUnlock: async () => {}, audit: e => events.push({ type: 'audit', e }),
    balancedOrder: () => [K.router, K.groq, K.openai], capabilities: (p, m) => caps(p, m), modelsFor: async key => (key.id === K.router ? [{ id: 'openrouter/free' }, { id: 'other/model:free' }] : []), hidden: () => [home], tempDir: () => work, chatgpt, ...more });
}
beforeEach(async () => {
  home = tempHome(); work = fs.realpathSync(fs.mkdtempSync(path.join(path.dirname(home), 'ik-ws-'))); events = []; profileId = 'default'; caps = () => null; chatgpt = null;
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

test('the cost under an answer counts cached prompt tokens at the cache rate', async () => {
  reply = () => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: ['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":0,"prompt_tokens_details":{"cached_tokens":900}}}\n\n', 'data: [DONE]\n\n'] });
  ws.stopAll(); ws = await make({ priceOf: () => ({ in: 2, out: 8, cacheRead: 0.2, basis: 'list' }) }); await ws.setHarness('chat');
  const { id } = await ws.send({ text: 'hi' }); await ws.idle();
  assert.ok(Math.abs(last(id).usage.cost - (100 * 2 + 900 * 0.2) / 1e6) < 1e-12, String(last(id).usage.cost));
});

// ---- a model from the owner's own ChatGPT plan: straight to OpenAI, never through the gateway
const RESPONSES = '/v1/responses', planDone = { type: 'response.completed', response: { model: 'gpt-b', usage: { input_tokens: 12, output_tokens: 3 } } };
const planSay = t => ({ type: 'response.output_text.delta', output_index: 0, delta: t }), planFail = code => ({ type: 'response.failed', response: { error: { code, message: 'x' } } });
const planCall = (name, args) => ({ type: 'response.output_item.done', item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', namespace: 'infinitykeys', name, arguments: JSON.stringify(args) } });
const planSse = (list, signal = null) => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); for (const x of list) c.enqueue(e.encode(`data: ${JSON.stringify(x)}\n\n`)); if (signal) signal.addEventListener('abort', () => c.error(new Error('aborted'))); else c.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
/** Signed in to a fake ChatGPT account. PLAN is the pick for its model gpt-b. */
async function withPlan() {
  const { createChatgptPlan } = await import('../src/main/chatgpt-plan.js'), ai = fakeOpenAI(), x = { ai, browse: true };
  ai.on[RESPONSES] = () => planSse([planSay('Hel'), planSay('lo'), planDone]);
  chatgpt = createChatgptPlan({ vault, requireUnlock: async () => {}, audit() {}, sleep: async () => {}, fetchImpl: ai.fetch,
    openBrowser: async url => { const q = new URL(url).searchParams; ai.nonce = q.get('nonce'); if (x.browse) await fetch(`${q.get('redirect_uri')}?${new URLSearchParams({ code: 'c', state: q.get('state'), client_id: ai.clientId })}`); } });
  ws.stopAll(); ws = await make(); const list = await chatgpt.connect(); ai.forget();
  return Object.assign(x, { pick: { mode: 'plan', accountId: list[0].id, model: 'gpt-b' }, asked: () => ai.seen.filter(s => s.path === RESPONSES) });
}

test('a ChatGPT turn never touches the gateway or a provider key', async () => {
  const p = await withPlan(), { id } = await ws.send({ text: 'hi', pick: p.pick }); await ws.idle();
  assert.equal(last(id).text, 'Hello'); assert.deepEqual(last(id).served, { provider: 'chatgpt-plan', model: 'gpt-b', keyName: 'ChatGPT plan', attempts: 1 }); assert.equal(up.seen.length, 0);
  const u = last(id).usage; assert.equal(u.cost, null); assert.deepEqual([u.tokensIn, u.tokensOut, u.requests], [12, 3, 1]); assert.ok(u.firstMs >= 0 && u.totalMs >= u.firstMs);
  assert.deepEqual(events.filter(e => e.type === 'text').map(e => e.text), ['Hel', 'lo']); assert.equal(events.filter(e => e.type === 'served').length, 1);
  assert.deepEqual(ws.state().pick, p.pick); assert.equal(ws.state().chatgpt.accounts.length, 1); assert.equal(ws.state().chatgpt.connecting, false);
});

test('without ChatGPT set up, the state says so and a plan pick is refused', async () => {
  assert.deepEqual(ws.state().chatgpt, { accounts: [], connecting: false });
  await assert.rejects(ws.send({ text: 'hi', pick: { mode: 'plan', accountId: 'x', model: 'gpt-b' } }), /ChatGPT/);
});

test('a limit reached halfway keeps the text, says why, and asks nobody else', async () => {
  const p = await withPlan(); p.ai.on[RESPONSES] = () => planSse([planSay('Half an'), planFail('subscription_sharing_usage_limit_exceeded')]);
  const { id } = await ws.send({ text: 'hi', pick: p.pick }); await ws.idle();
  assert.equal(last(id).text, 'Half an'); assert.equal(last(id).error.code, 'chatgpt-limit'); assert.equal(up.seen.length, 0); assert.equal(p.asked().length, 1);
  await ws.send({ chatId: id, text: 'and now?', pick: { mode: 'auto' } }); await ws.idle(); assert.equal(last(id).served.provider, 'groq', 'the owner can go on with another model');
});

test('ChatGPT works with the gateway off and no keys at all; every other pick still needs both', async () => {
  const p = await withPlan(); vault.setChain([]);
  await assert.rejects(ws.send({ text: 'hi', pick: { mode: 'auto' } }), /Add a key/);
  await gw.stop(); await assert.rejects(ws.send({ text: 'hi', pick: { mode: 'auto' } }), /gateway is off/);
  const { id } = await ws.send({ text: 'hi', pick: p.pick }); await ws.idle(); assert.equal(last(id).text, 'Hello');
});

test('ChatGPT needs no yes for paid models, and leaves that setting alone', async () => {
  const p = await withPlan(), { id } = await ws.send({ text: 'hi', pick: p.pick }); await ws.idle();
  assert.equal(last(id).error, undefined); assert.equal(ws.state().access.paid, false);
});

test('revoking the Agent Workspace key stops ChatGPT chats too', async () => {
  const p = await withPlan(); await ws.send({ text: 'hi', pick: p.pick }); await ws.idle(); p.ai.forget();
  const key = vault.read().scopedKeys.find(s => s.client === 'agent-workspace');
  vault.updateScopedKey(key.id, { ...key, expiresAt: new Date(Date.now() - 1000).toISOString() });
  await assert.rejects(ws.send({ text: 'hi', pick: p.pick }), /expired/);
  vault.revokeScopedKey(key.id); await assert.rejects(ws.send({ text: 'hi', pick: p.pick }), /revoked/); assert.equal(p.asked().length, 0);
});

test('revoking the key during a ChatGPT answer stops its next request', async () => {
  const p = await withPlan(); fs.writeFileSync(path.join(work, 'a.txt'), 'x'); await ws.setPolicy({ read: 'allow' });
  p.ai.on[RESPONSES] = () => { vault.revokeScopedKey(vault.read().scopedKeys.find(s => s.client === 'agent-workspace').id); return planSse([planCall('read_file', { path: 'a.txt' }), planDone]); };
  const { id } = await ws.send({ text: 'read it', pick: p.pick, folder: work }); await ws.idle();
  assert.equal(p.asked().length, 1); assert.match(last(id).error.message, /revoked/);
});

test('a chosen agent engine is neither used nor changed by a ChatGPT turn', async () => {
  const p = await withPlan(); const id0 = ws.addHarness(fixture); await ws.setHarness(id0);
  const { id } = await ws.send({ text: 'hi', pick: p.pick }); await ws.idle();
  assert.equal(last(id).engine, 'chatgpt-plan'); assert.equal(last(id).notes, undefined); assert.equal(ws.state().engine.wanted, id0); assert.equal(p.asked().length, 1); assert.equal(up.seen.length, 0);
});

test('an unknown account or model is refused before anything is asked', async () => {
  const p = await withPlan();
  for (const bad of [{ ...p.pick, accountId: 'someone' }, { ...p.pick, model: 'gpt-hidden' }, { mode: 'plan' }]) await assert.rejects(ws.send({ text: 'hi', pick: bad }), /ChatGPT/);
  assert.equal(p.asked().length, 0); assert.equal(ws.chats().length, 0);
});

test('switching accounts during an answer never sends one account\'s chat with the other\'s sign-in', async () => {
  const p = await withPlan(); p.ai.subject = 'user-2'; p.ai.email = 'b@example.com'; await chatgpt.connect(); chatgpt.use(p.pick.accountId); p.ai.forget();
  const other = chatgpt.state().accounts.find(a => !a.active).id;
  fs.writeFileSync(path.join(work, 'a.txt'), 'x'); await ws.setPolicy({ read: 'allow' });
  p.ai.on[RESPONSES] = () => { chatgpt.use(other); return planSse([planCall('read_file', { path: 'a.txt' }), planDone]); };
  const { id } = await ws.send({ text: 'read it', pick: p.pick, folder: work }); await ws.idle();
  assert.equal(p.asked().length, 1); assert.ok(last(id).error);
});

test('guardrails check a ChatGPT message by the same rules as the gateway', async () => {
  const p = await withPlan(), secret = vault.getKey('groq').secret;
  vault.updateSettings({ guardrails: { secrets: 'redact' } }); await ws.send({ text: `my key is ${secret}`, pick: p.pick }); await ws.idle();
  assert.equal(p.asked().length, 1); assert.doesNotMatch(JSON.stringify(p.asked()[0].body), /fake-groq/); assert.match(JSON.stringify(p.asked()[0].body), /REDACTED groq key/);
  vault.updateSettings({ guardrails: { secrets: 'block' } }); const { id } = await ws.send({ text: `my key is ${secret}`, pick: p.pick }); await ws.idle();
  assert.equal(p.asked().length, 1); assert.equal(last(id).error.code, 'infinitykeys_guardrail'); assert.doesNotMatch(last(id).error.message, /fake-/);
});

test('each ChatGPT request is counted once, with no price; a refused one counts as an error', async () => {
  const { usageSummary } = await import('../src/core/usage.js'), p = await withPlan(); let n = 0;
  fs.writeFileSync(path.join(work, 'a.txt'), 'x'); await ws.setPolicy({ read: 'allow' });
  p.ai.on[RESPONSES] = () => planSse(n++ ? [planSay('ok'), planDone] : [planCall('read_file', { path: 'a.txt' }), planDone]);
  const { id } = await ws.send({ text: 'read it', pick: p.pick, folder: work }); await ws.idle();
  assert.equal(last(id).usage.requests, 2); assert.deepEqual(last(id).tools, [{ tool: 'read_file', ok: true }]);
  const seen = () => { const b = usageSummary('today').byProvider['chatgpt-plan']; return [b.requests, b.errors, b.tokensIn, b.cost]; };
  assert.deepEqual(seen(), [2, 0, 24, 0]); assert.equal(usageSummary('today').byAgent['agent-workspace'].requests, 2);
  p.ai.on[RESPONSES] = () => ({ status: 429, json: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }); await ws.send({ text: 'hi', pick: p.pick }); await ws.idle();
  assert.deepEqual(seen(), [3, 1, 24, 0]);
  const log = events.filter(e => e.type === 'audit' && e.e.event === 'request').map(e => e.e); assert.equal(log.length, 3); assert.deepEqual([log[0].provider, log[0].cost, log[0].ok, log[2].ok], ['chatgpt-plan', null, true, false]);
});

test('"allow for this chat" holds across ChatGPT turns, even with another of its models', async () => {
  const p = await withPlan(); let n = 0; fs.writeFileSync(path.join(work, 'a.txt'), 'x');
  p.ai.on[RESPONSES] = () => planSse(n++ % 2 ? [planSay('ok'), planDone] : [planCall('read_file', { path: 'a.txt' }), planDone]);
  const { id } = await ws.send({ text: 'read it', pick: p.pick, folder: work });
  const q = await until(() => events.find(e => e.type === 'ask')); ws.answer({ id: q.id, answer: 'chat' }); await ws.idle(); assert.equal(last(id).text, 'ok');
  await ws.send({ chatId: id, text: 'again', pick: { ...p.pick, model: 'gpt-a' } }); await ws.idle();
  assert.equal(events.filter(e => e.type === 'ask').length, 1); assert.equal(p.asked().at(-1).body.model, 'gpt-a');
});

test('stopping everything during a ChatGPT answer keeps the text, ends the request and cancels a sign-in', async () => {
  const p = await withPlan(); p.ai.on[RESPONSES] = (_b, req) => planSse([planSay('Half an')], req.signal);
  const { id } = await ws.send({ text: 'hi', pick: p.pick }); await until(() => events.some(e => e.type === 'text'));
  p.browse = false; const signing = assert.rejects(chatgpt.connect(), e => e.code === 'cancelled'); await until(() => ws.state().chatgpt.connecting);
  await ws.stopAll(); await signing;
  assert.equal(last(id).text, 'Half an'); assert.equal(last(id).stopped, true); assert.equal(p.asked()[0].signal.aborted, true); assert.equal(ws.state().chatgpt.connecting, false);
});

test('nothing about the ChatGPT sign-in reaches the page or a saved chat', async () => {
  const p = await withPlan(), { id } = await ws.send({ text: 'hi', pick: p.pick }); await ws.idle();
  const host = vault.read().chatgptPlan.hostId; assert.ok(host);
  const shown = JSON.stringify([ws.state(), events, ws.chat(id)]); assert.doesNotMatch(shown, /fake-access|fake-refresh|oaiapp_|user-1|eyJ/); assert.ok(!shown.includes(host));
});
