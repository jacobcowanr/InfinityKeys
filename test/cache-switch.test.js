// Noticing that a conversation moved to another key or model, and how much of its prompt cache was lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSwitchTracker, CACHE_WARM_MS } from '../src/core/cache-switch.js';

const A = { keyId: 'a', keyName: 'key-a', provider: 'anthropic', model: 'claude-x' };
const B = { keyId: 'b', keyName: 'key-b', provider: 'openai', model: 'gpt-x' };
const CACHED = { tokensIn: 82_000, cacheRead: 70_000, cacheWrite: 10_000 };
const body = (n, more = {}) => ({ system: 'be brief', messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i}` })), ...more });
function setup(options = {}) {
  let t = 1_000_000;
  const tracker = createSwitchTracker({ now: () => t, ...options });
  const turn = (n, target, usage = CACHED, more = {}) => tracker.observe({ agent: 'me', session: '', body: body(n), target, usage, failover: false, ...more });
  return { turn, wait: ms => { t += ms; } };
}

test('the same key and model is not a switch', () => {
  const { turn } = setup(); const one = turn(1, A), two = turn(3, A);
  assert.equal(one.switched, false); assert.equal(two.switched, false);
  assert.match(one.run, /^[0-9a-f]{16}$/); assert.equal(two.run, one.run);
});

test('a failover counts the cache it lost', () => {
  const { turn } = setup(); const { run } = turn(1, A);
  assert.deepEqual(turn(3, B, { tokensIn: 85_000, cacheRead: 0 }, { failover: true }),
    { run, switched: 'failover', from: { provider: 'anthropic', key: 'key-a', model: 'claude-x' }, rebuilt: 80_000 });
});

test('a new provider that was already warm rebuilds only the rest', () => {
  const { turn } = setup(); turn(1, A);
  assert.equal(turn(3, B, { tokensIn: 85_000, cacheRead: 60_000 }).rebuilt, 20_000);
  assert.equal(turn(5, A, { tokensIn: 90_000, cacheRead: 88_000 }).rebuilt, 0, 'the way back found its cache');
});

test('a shorter prompt caps the loss', () => {
  const { turn } = setup(); turn(1, A);
  assert.equal(turn(3, B, { tokensIn: 30_000, cacheRead: 0 }).rebuilt, 30_000);
});

test('changing only the model is a switch', () => {
  const { turn } = setup(); turn(1, A);
  const r = turn(3, { ...A, model: 'claude-y' }, { tokensIn: 85_000, cacheRead: 0 });
  assert.equal(r.switched, 'route'); assert.equal(r.rebuilt, 80_000);
});

test('unreported cache is unknown, not zero', () => {
  const one = setup(); one.turn(1, A, { tokensIn: 82_000 });
  assert.deepEqual([one.turn(3, B, { tokensIn: 85_000, cacheRead: 0 })].map(r => [r.switched, r.rebuilt]), [['route', null]], 'the old provider said nothing');
  const two = setup(); two.turn(1, A);
  assert.equal(two.turn(3, B, { tokensIn: 85_000 }).rebuilt, null, 'the new provider said nothing');
});

test('after five minutes the old cache may be gone anyway, so the loss is unknown', () => {
  const inTime = setup(); inTime.turn(1, A); inTime.wait(CACHE_WARM_MS);
  assert.equal(inTime.turn(3, B, { tokensIn: 85_000, cacheRead: 0 }).rebuilt, 80_000);
  const late = setup(); late.turn(1, A); late.wait(CACHE_WARM_MS + 1);
  const r = late.turn(3, B, { tokensIn: 85_000, cacheRead: 0 });
  assert.equal(r.switched, 'route'); assert.equal(r.rebuilt, null);
});

test('a moved cache marker is the same conversation', () => {
  const { turn } = setup(); const mark = { cache_control: { type: 'ephemeral' } };
  const first = turn(1, A, CACHED, { body: { system: [{ type: 'text', text: 'be brief', ...mark }], messages: [{ role: 'user', content: [{ type: 'text', text: 'message 0', ...mark }] }] } });
  assert.equal(turn(3, A).run, first.run);
});

test('a client line that changes on every request does not start a new conversation', () => {
  const { turn } = setup(); const system = n => [{ type: 'text', text: `x-anthropic-billing-header: cch=${n};` }, { type: 'text', text: 'be brief' }];
  assert.equal(turn(3, A, CACHED, { body: body(3, { system: system(2) }) }).run, turn(5, A, CACHED, { body: body(5, { system: system(3) }) }).run);
});

test('a request with no new turns is ignored', () => {
  const { turn } = setup(); const { run } = turn(5, A);
  assert.equal(turn(5, B, { tokensIn: 85_000, cacheRead: 0 }), null);
  const r = turn(7, B, { tokensIn: 85_000, cacheRead: 0 });
  assert.equal(r.run, run); assert.equal(r.from.provider, 'anthropic', 'still compared with the last counted turn');
});

test('another agent, session, system prompt or opening message is another conversation', () => {
  const { turn } = setup(); const { run } = turn(1, A);
  for (const more of [{ agent: 'you' }, { session: 's1' }, { body: body(3, { system: 'write a title' }) }, { body: { system: 'be brief', messages: [{ role: 'user', content: 'other' }, {}, {}] } }]) {
    const r = turn(3, B, CACHED, more);
    assert.equal(r.switched, false); assert.notEqual(r.run, run);
  }
});

test('OpenAI, Responses and Gemini conversations are followed too', () => {
  const shapes = {
    openai: n => ({ messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'q' }, ...Array(n).fill({ role: 'assistant', content: 'x' })] }),
    responses: n => ({ instructions: 's', input: [{ role: 'user', content: [{ type: 'input_text', text: 'q' }] }, ...Array(n).fill({ type: 'function_call_output', output: 'x' })] }),
    gemini: n => ({ systemInstruction: { parts: [{ text: 's' }] }, contents: [{ role: 'user', parts: [{ text: 'q' }] }, ...Array(n).fill({ role: 'model', parts: [{ text: 'x' }] })] })
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const { turn } = setup(); const { run } = turn(0, A, CACHED, { body: shape(0) });
    const r = turn(0, B, { tokensIn: 85_000, cacheRead: 0 }, { body: shape(2) });
    assert.deepEqual([r.run, r.rebuilt], [run, 80_000], name);
  }
});

test('requests that cannot be compared are left out', () => {
  const { turn } = setup();
  assert.equal(turn(1, A, null), null);
  assert.equal(turn(1, A, { ...CACHED, estimated: true }), null);
  assert.equal(turn(1, A, CACHED, { body: { previous_response_id: 'r', input: 'more' } }), null, 'the history is with the provider');
  for (const odd of [null, 'text', {}, { messages: 'x' }, { messages: [null, { role: 'assistant', content: 'x' }] }]) assert.equal(turn(1, A, CACHED, { body: odd }), null);
});

test('the oldest conversations are dropped', () => {
  const { turn } = setup({ max: 2 }); const open = (name, n) => turn(n, A, CACHED, { session: name }).run;
  const one = open('one', 1), two = open('two', 1);
  assert.equal(open('one', 3), one, 'used again, so two is now the oldest'); open('three', 1);
  assert.equal(open('one', 5), one); assert.notEqual(open('two', 3), two);
});

test('a provider that reports reads but not writes proves nothing with a zero', () => {
  const cold = setup(); cold.turn(1, A, { tokensIn: 80_000, cacheRead: 0 });
  assert.equal(cold.turn(3, B, { tokensIn: 85_000, cacheRead: 0 }).rebuilt, null, 'it may have cached the whole prompt just now');
  const warm = setup(); warm.turn(1, A, { tokensIn: 80_000, cacheRead: 60_000 });
  assert.equal(warm.turn(3, B, { tokensIn: 85_000, cacheRead: 0 }).rebuilt, 60_000, 'at least what it read');
  const off = setup(); off.turn(1, A, { tokensIn: 80_000, cacheRead: 0, cacheWrite: 0 });
  assert.equal(off.turn(3, B, { tokensIn: 85_000, cacheRead: 0 }).rebuilt, 0, 'Anthropic reports every write: nothing was cached');
  // Seen live on 2026-12-30: OpenRouter answered 0 read, 0 written, and the next turn read 4,480 tokens from the cache.
  const router = setup(); router.turn(1, { keyId: 'r', keyName: 'key-r', provider: 'openrouter', model: 'openai/gpt-x' }, { tokensIn: 4708, cacheRead: 0, cacheWrite: 0 });
  assert.equal(router.turn(3, B, { tokensIn: 4764, cacheRead: 0 }).rebuilt, null, 'caching the provider does by itself is reported as 0 written');
});
