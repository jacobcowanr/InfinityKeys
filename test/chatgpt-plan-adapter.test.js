// Talking to a ChatGPT plan model: what is sent, what counts as an answer, and what is never tried twice.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeOpenAI } from './fixtures/fake-openai.js';
import { HarnessError } from '../src/agent-workspace/harness-error.js';
import { chatgptPlanAdapter } from '../src/agent-workspace/adapters/chatgpt-plan.js';
import { createHarnesses } from '../src/agent-workspace/harness.js';

const RESPONSES = '/v1/responses', usage = { input_tokens: 12, output_tokens: 3 };
const say = (t, output_index = 0) => ({ type: 'response.output_text.delta', output_index, delta: t });
const item = i => ({ type: 'response.output_item.done', item: i });
const DONE = { type: 'response.completed', response: { model: 'gpt-b', usage } };
const sse = (events, { end = null, headers = {} } = {}) => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); for (const x of events) c.enqueue(e.encode(`event: ${x.type}\ndata: ${JSON.stringify(x)}\n\n`)); if (end) end(c); else c.close(); } }), { headers: { 'content-type': 'text/event-stream', ...headers } });
const code = (c, more = () => {}) => e => { assert.ok(e instanceof HarnessError, String(e)); assert.equal(e.code, c); more(e); return true; };

let ai, answers, events, ran, forced, seenUsage, served, defs, guard;
beforeEach(() => {
  ai = fakeOpenAI(); events = []; ran = []; forced = 0; seenUsage = []; served = []; guard = b => b; answers = [() => sse([say('Hello'), DONE])];
  defs = [{ name: 'read_file', description: 'Read a file', inputSchema: { type: 'object', properties: { path: { type: 'string' }, from: { type: 'number' } }, required: ['path'], additionalProperties: false } }];
  let n = 0; ai.on[RESPONSES] = () => answers[Math.min(n++, answers.length - 1)]();
});
const start = () => chatgptPlanAdapter().start({ model: 'gpt-b', fetchImpl: ai.fetch, guard: b => guard(b), onUsage: u => seenUsage.push(u), onServed: s => served.push(s),
  token: async ({ force } = {}) => { if (force) forced++; return { accountId: 'a', accessToken: forced ? 'fake-access-2' : 'fake-access-1' }; },
  broker: { definitions: () => defs, call: async (name, args) => { ran.push([name, args]); return { text: 'the file text' }; } } });
const ask = async (text = 'hi', o = {}) => (await start()).prompt({ history: [], text, system: 'Be helpful.', emit: e => events.push(e), ...o });
const sent = (i = 0) => ai.seen.filter(s => s.path === RESPONSES)[i], said = () => events.filter(e => e.type === 'text').map(e => e.text).join('');

test('the request is only what the preview accepts', async () => {
  const r = await ask(), b = sent().body; assert.deepEqual(r, { text: 'Hello', stopped: false }); assert.equal(said(), 'Hello');
  assert.deepEqual(Object.keys(b).sort(), ['input', 'instructions', 'model', 'store', 'stream', 'tools']);
  assert.equal(b.store, false); assert.equal(b.stream, true); assert.equal(b.model, 'gpt-b'); assert.equal(b.instructions, 'Be helpful.'); assert.deepEqual(b.input, [{ role: 'user', content: 'hi' }]);
  assert.deepEqual(b.tools, [{ type: 'namespace', name: 'infinitykeys', description: b.tools[0].description, tools: [{ type: 'function', name: 'read_file', description: 'Read a file', parameters: defs[0].inputSchema, strict: false }] }]);
  assert.ok(b.tools[0].description); assert.equal(sent().host, 'api.openai.com'); assert.equal(sent().method, 'POST'); assert.equal(sent().redirect, 'error'); assert.equal(sent().headers.authorization, 'Bearer fake-access-1');
});

test('no folder open means no tools field; no system text means no instructions', async () => {
  defs = []; await ask('hi', { system: '' }); assert.deepEqual(Object.keys(sent().body).sort(), ['input', 'model', 'store', 'stream']);
});

test('earlier turns and pictures are sent in OpenAI\'s shape', async () => {
  await ask('and this?', { history: [{ role: 'user', text: 'look', images: [{ mime: 'image/png', data: 'AAAA' }] }, { role: 'assistant', text: 'A cat.' }, { role: 'assistant', text: '' }] });
  assert.deepEqual(sent().body.input, [{ role: 'user', content: [{ type: 'input_text', text: 'look' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] }, { role: 'assistant', content: 'A cat.' }, { role: 'user', content: 'and this?' }]);
});

test('a tool round trip sends everything back unchanged, thinking included', async () => {
  const think = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'opaque' }, call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', namespace: 'infinitykeys', name: 'read_file', arguments: '{"path":"a.txt"}', status: 'completed' };
  answers = [() => sse([item(think), say('Reading.'), item(call), DONE]), () => sse([say('It says hi.'), DONE])];
  const r = await ask(); assert.deepEqual(ran, [['read_file', { path: 'a.txt' }]]); assert.equal(r.text, 'Reading.\n\nIt says hi.');
  assert.deepEqual(sent(1).body.input, [{ role: 'user', content: 'hi' }, think, call, { type: 'function_call_output', call_id: 'call_1', output: 'the file text' }]);
  assert.deepEqual(seenUsage, [{ tokensIn: 12, tokensOut: 3 }, { tokensIn: 12, tokensOut: 3 }]); assert.equal(served[0].model, 'gpt-b');
});

test('output listed only at the end still counts', async () => {
  const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', namespace: 'infinitykeys', name: 'read_file', arguments: '{"path":"a.txt"}' };
  answers = [() => sse([{ type: 'response.completed', response: { usage, output: [call] } }]), () => sse([say('Done.'), DONE])];
  await ask(); assert.equal(ran.length, 1); assert.deepEqual(sent(1).body.input[1], call);
});

test('a call that is not to InfinityKeys\' own tools never runs', async () => {
  for (const other of [{ namespace: 'shell' }, {}]) {
    answers = [() => sse([item({ type: 'function_call', call_id: 'c', name: 'read_file', arguments: '{}', ...other }), DONE])];
    await assert.rejects(ask(), code('chatgpt-error'));
  }
  defs = []; answers = [() => sse([item({ type: 'function_call', call_id: 'c', namespace: 'infinitykeys', name: 'read_file', arguments: '{}' }), DONE])];
  await assert.rejects(ask(), code('chatgpt-error')); assert.deepEqual(ran, []);
});

test('separate messages in one answer don\'t run together', async () => { answers = [() => sse([say('One.', 0), say('Two', 1), say('.', 1), DONE])]; assert.equal((await ask()).text, 'One.\n\nTwo.'); });
test('a refusal is shown as the answer', async () => { answers = [() => sse([{ type: 'response.refusal.delta', output_index: 0, delta: 'I can\'t.' }, DONE])]; assert.equal((await ask()).text, 'I can\'t.'); });

test('only a completed answer counts, and a partial one is never asked for again', async () => {
  for (const last of [{ type: 'response.failed', response: { error: { code: 'server_error', message: 'secret detail' } } }, { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }, { type: 'error', code: 'server_error', message: 'secret detail' }, null]) {
    ai.forget(); events = []; answers = [() => sse([say('Half'), ...(last ? [last] : [])])];
    await assert.rejects(ask(), code('chatgpt-error', e => assert.doesNotMatch(e.message, /secret/)), String(last?.type)); assert.equal(said(), 'Half'); assert.equal(ai.count(RESPONSES), 1);
  }
  ai.forget(); answers = [() => sse([say('Half')], { end: c => setTimeout(() => c.error(new TypeError('terminated')), 5) })];
  await assert.rejects(ask(), code('chatgpt-error')); assert.equal(ai.count(RESPONSES), 1);
});

test('the limit reached halfway keeps the text and asks nothing else', async () => {
  answers = [() => sse([say('Half'), { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }], { headers: { 'openai-request-id': 'req_1' } })];
  await assert.rejects(ask(), code('chatgpt-limit', e => { assert.equal(e.requestId, 'req_1'); assert.equal(e.openai, 'subscription_sharing_usage_limit_exceeded'); }));
  assert.equal(said(), 'Half'); assert.equal(ai.count(RESPONSES), 1); assert.equal(forced, 0);
});

test('a rejected token is renewed once', async () => {
  const no = () => Response.json({ detail: 'nope' }, { status: 401 }); answers = [no, () => sse([say('Hello'), DONE])];
  assert.equal((await ask()).text, 'Hello'); assert.equal(forced, 1); assert.equal(sent(1).headers.authorization, 'Bearer fake-access-2');
  ai.forget(); forced = 0; answers = [no]; await assert.rejects(ask(), code('chatgpt-signin')); assert.equal(ai.count(RESPONSES), 2); assert.equal(forced, 1);
});

test('refusals before the answer are explained and never retried', async () => {
  const bad = (status, body) => () => Response.json(body, { status, headers: { 'x-request-id': 'req_2' } });
  for (const [status, body, want] of [
    [429, { error: { code: 'subscription_sharing_usage_limit_exceeded' } }, 'chatgpt-limit'], [403, { error: { code: 'subscription_sharing_user_not_eligible' } }, 'chatgpt-not-eligible'],
    [503, { error: { code: 'subscription_sharing_usage_unavailable' } }, 'chatgpt-busy'], [503, { detail: 'later' }, 'chatgpt-busy'], [400, { error: { code: 'subscription_sharing_unsupported_capability', param: 'tools' } }, 'chatgpt-unsupported'],
    [403, { error: { code: 'chatpass_v2_scope_not_authorized' } }, 'chatgpt-refused'], [403, { detail: 'secret detail' }, 'chatgpt-refused'], [500, 'oops', 'chatgpt-error'], [429, {}, 'chatgpt-error'],
  ]) {
    ai.forget(); answers = [bad(status, body)];
    await assert.rejects(ask(), code(want, e => { assert.equal(e.requestId, 'req_2'); assert.doesNotMatch(e.message, /secret/); }), `${status} ${JSON.stringify(body)}`); assert.equal(ai.count(RESPONSES), 1);
  }
});

test('no connection, or a sign-in that ended, is said plainly', async () => {
  answers = [() => new TypeError('fetch failed')]; await assert.rejects(ask(), code('chatgpt-error', e => assert.match(e.message, /could not be reached/)));
  const s = await chatgptPlanAdapter().start({ model: 'm', fetchImpl: ai.fetch, guard: b => b, broker: { definitions: () => [] }, token: async () => { throw Object.assign(new Error('Sign in to ChatGPT again.'), { name: 'PlanError', code: 'signin-again' }); } });
  await assert.rejects(s.prompt({ history: [], text: 'hi', emit() {} }), code('chatgpt-signin'));
});

test('every request is checked before it leaves, tool results included', async () => {
  const checked = []; guard = b => { checked.push(structuredClone(b)); return JSON.parse(JSON.stringify(b).replaceAll('the file text', '[removed]')); };
  answers = [() => sse([item({ type: 'function_call', call_id: 'c', namespace: 'infinitykeys', name: 'read_file', arguments: '{"path":"a"}' }), DONE]), () => sse([say('ok'), DONE])];
  await ask(); assert.equal(checked.length, 2); assert.equal(checked[1].input.at(-1).output, 'the file text'); assert.equal(sent(1).body.input.at(-1).output, '[removed]');
  ai.forget(); guard = () => { throw new HarnessError('infinitykeys_guardrail', 'Blocked.'); }; await assert.rejects(ask(), code('infinitykeys_guardrail')); assert.equal(ai.seen.length, 0);
});

test('stopping keeps what arrived', async () => {
  const stop = new AbortController(); answers = [() => { const s = sse([say('Half')], { end: c => stop.signal.addEventListener('abort', () => c.error(stop.signal.reason)) }); setTimeout(() => stop.abort(), 20); return s; }];
  assert.deepEqual(await ask('hi', { signal: stop.signal }), { text: 'Half', stopped: true }); assert.equal(ai.count(RESPONSES), 1); assert.deepEqual(ran, []);
});

test('it can\'t be chosen as a separate engine', () => { const h = createHarnesses(); assert.equal(h.get('chatgpt-plan'), null); assert.ok(h.list().every(a => !/chatgpt/i.test(a.id + a.name))); });
