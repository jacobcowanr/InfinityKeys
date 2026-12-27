// Response times per key and model: what counts as the first text, what is unavailable, and what is never stored.
// Fake keys and local mock providers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome, mockServer, assertMode } from './helpers.js';
import { StreamWatch, summarize, trim, percentileOf, recordSample, readSamples, flushPerformance, performanceByModel, keyGeneration, startAttempt, P95_MIN, KEEP_PER_MODEL, STALE_MS } from '../src/core/performance.js';
import { performanceFile } from '../src/core/paths.js';
import { Vault } from '../src/core/vault.js';
import { createGateway } from '../src/core/gateway.js';

const sse = (o) => `data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`;
const say = (content, extra = {}) => sse({ model: 'reported-name', choices: [{ delta: { content, ...extra }, finish_reason: null }] });
const usage = (n, extra = {}) => sse({ choices: [], usage: { prompt_tokens: 5, completion_tokens: n, ...extra } });
const watch = (...steps) => { const w = new StreamWatch(); for (const [at, text] of steps) w.feed(Buffer.from(text), at); return w; };

test('first text skips headers, heartbeats, role notes, empty pieces, tool calls and hidden reasoning', () => {
  const w = watch([10, ': keep-alive\n\n'], [20, sse({ choices: [{ delta: { role: 'assistant', content: '' } }] })], [30, sse({ choices: [{ delta: { reasoning_content: 'hmm' } }] })],
    [40, say('')], [50, say('Rain')], [250, say(' falls')], [260, usage(60, { completion_tokens_details: { reasoning_tokens: 20 } })], [270, 'data: [DONE]\n\n']);
  assert.equal(w.first(), 50); assert.equal(w.arrivals, 2); assert.equal(w.answerTokens(), 40, 'thinking tokens are taken off');
  assert.equal(watch([10, sse({ choices: [{ delta: { tool_calls: [{ id: 'x' }] } }] })]).first(), null, 'a tool call is not text');
});
test('reasoning without its own count makes the speed unknown; so does a tool call before the text', () => {
  assert.equal(watch([1, sse({ choices: [{ delta: { reasoning: 'x' } }] })], [2, say('a')], [3, usage(50)]).answerTokens(), null);
  assert.equal(watch([1, sse({ choices: [{ delta: { tool_calls: [{}] } }] })], [2, say('a')], [3, usage(50)]).answerTokens(), null);
  assert.equal(watch([2, say('a')], [3, say('b')]).answerTokens(), null, 'no count from the provider, no estimate');
});
test('<think> written into the text is not the answer, and text that only looks like it is', () => {
  assert.equal(watch([1, say('<th')], [2, say('ink>secret')], [3, say(' plan</thi')], [4, say('nk>\n')], [5, say('Hello')]).first(), 5);
  assert.equal(watch([1, say('<')], [2, say('b>Hi')]).first(), 1);
  assert.equal(watch([1, say('<think>never ends')]).first(), null);
  assert.equal(watch([7, say('<')]).first(), 7);
});
test('Anthropic, Gemini, Responses and split chunks are read the same way', () => {
  const a = watch([1, sse({ type: 'message_start', message: { usage: { output_tokens: 1 } } })], [2, sse({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'x' } })],
    [3, sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } })], [4, sse({ type: 'message_delta', usage: { output_tokens: 30 } })]);
  assert.equal(a.first(), 3); assert.equal(a.answerTokens(), null, 'Anthropic does not say how much was thinking');
  const g = watch([1, sse({ candidates: [{ content: { parts: [{ text: 'x', thought: true }] } }] })], [2, sse({ candidates: [{ content: { parts: [{ text: 'Hi' }] } }], usageMetadata: { candidatesTokenCount: 12, thoughtsTokenCount: 90 } })]);
  assert.equal(g.first(), 2); assert.equal(g.answerTokens(), 12);
  const r = watch([1, sse({ type: 'response.created' })], [2, sse({ type: 'response.output_text.delta', delta: 'Hi' })], [3, sse({ type: 'response.completed', response: { usage: { output_tokens: 9, output_tokens_details: { reasoning_tokens: 0 } } } })]);
  assert.equal(r.first(), 2); assert.equal(r.answerTokens(), 9);
  const whole = Buffer.from(say('é')); const w = new StreamWatch(); const cut = whole.indexOf(0xc3) + 1;
  w.feed(whole.subarray(0, cut), 1); w.feed(whole.subarray(cut), 2); assert.equal(w.first(), 2);
});

const KEY = { id: 'k1', provider: 'custom', rotatedAt: 'x', baseUrl: '' };
const run = (steps, end = {}) => {
  let t = 0; let out = null;
  const a = startAttempt({ key: KEY, model: 'm', clock: () => t, record() {}, onSample: s => { out = s; } });
  for (const [at, text] of steps) { t = at; a.chunk(Buffer.from(text)); }
  t = end.at ?? 1000; if (end.finish) a.finish(end.finish); else a.end({ status: 200, stream: true, ...end, at: t });
  a.end({ status: 200, stream: true }); a.finish('cancelled');   // whatever comes later is ignored
  return out;
};
test('no odd sums: one burst, a zero window or a missing count gives no speed', () => {
  assert.deepEqual((({ ttft, gen, total, tok }) => ({ ttft, gen, total, tok }))(run([[200, say('a')], [600, say('b')], [700, usage(80)]], { at: 1200 })), { ttft: 200, gen: 1000, total: 1200, tok: 80 });
  assert.equal(run([[200, say('a') + usage(80)]], { at: 200 }).gen, null);
  const burst = run([[200, say('a')], [210, say('b') + usage(500)]], { at: 215 });
  assert.equal(summarize([burst]).speed.p50, null, '500 tokens in 15 ms is a buffer emptying, not a speed');
  assert.equal(run([[1, sse({ error: { message: 'sk-secret broke' } })]]).o, 'error');
  assert.equal(run([]).o, 'error', 'an empty stream is not an answer');
  assert.deepEqual([run([[5, say('a')]], { finish: 'cancelled' })].map(s => [s.o, s.ttft, s.total]), [['cancelled', null, null]]);
});
const sample = (o = {}) => ({ id: Math.random().toString(36), k: 'k1', g: 'g', p: 'p', m: 'm', s: 'passive', t: 'stream', at: Date.now(), end: Date.now(), o: 'success', h: '2xx', total: 100, ttft: 50, gen: 500, tok: 50, ...o });
test('reliability leaves out what the owner cancelled; p95 waits for enough samples; old figures say so', () => {
  const s = summarize([sample(), sample(), sample({ o: 'timeout' }), sample({ o: 'rate_limited' }), sample({ o: 'cancelled' })]);
  assert.deepEqual([s.attempts, s.ok, s.timeouts, s.rateLimited, s.cancelled, s.reliability], [4, 2, 1, 1, 1, 0.5]);
  assert.equal(s.speed.p50, 100); assert.equal(s.ttft.p95, null);
  assert.equal(summarize([sample({ o: 'cancelled' })]).reliability, null);
  assert.ok(summarize(Array.from({ length: P95_MIN }, (_, i) => sample({ ttft: i }))).ttft.p95 > 17);
  assert.equal(summarize([sample({ end: Date.now() - STALE_MS - 1 })]).stale, true);
  assert.equal(percentileOf([], 0.5), null); assert.equal(percentileOf([1, 3], 0.5), 2);
});
test('storage is bounded, drops repeats, junk and old data, and starts again from a damaged file', () => {
  tempHome();
  const many = Array.from({ length: KEEP_PER_MODEL + 30 }, (_, i) => sample({ id: `a${i}`, end: Date.now() - i }));
  assert.equal(trim([...many, ...many, sample({ s: 'benchmark' }), sample({ end: Date.now() - 40 * 86400_000 })]).length, KEEP_PER_MODEL + 1);
  fs.writeFileSync(performanceFile(), '{"v":99,"samples":"no"}');
  const g = keyGeneration(KEY);
  recordSample(sample({ g, prompt: 'PROMPT', secret: 'sk-raw', total: Infinity })); recordSample({ junk: true }); recordSample(sample({ g, o: 'nonsense' }));
  const list = readSamples([KEY]);
  assert.equal(list.length, 1); assert.equal(list[0].total, null);
  assert.doesNotMatch(fs.readFileSync(performanceFile(), 'utf8'), /PROMPT|sk-raw|secret/);
  assertMode(performanceFile(), 0o600);
  assert.deepEqual(readSamples([{ ...KEY, rotatedAt: 'later' }]), [], 'a swapped key starts a new history');
  assert.ok(!fs.existsSync(performanceFile()), 'and nothing of the old one is left behind');
});

test('a placeholder count is not a token count, and a cancel does not make old figures new', () => {
  const cut = watch([1, sse({ type: 'message_start', message: { usage: { output_tokens: 1 } } })], [2, sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } })]);
  assert.equal(cut.answerTokens(), null);
  const s = summarize([sample({ end: Date.now() - STALE_MS - 1 }), sample({ o: 'cancelled' })]);
  assert.equal(s.stale, true); assert.equal(summarize([sample({ o: 'cancelled' })]).lastAt, null);
});

// ---- through the gateway
const settle = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail('not in time'); };
async function setup(handlers) {
  const home = tempHome();
  const vault = new Vault().init(); const servers = []; const keys = [];
  for (const [i, h] of handlers.entries()) {
    const s = await mockServer(h); servers.push(s);
    const k = vault.addKey({ name: `key ${i}`, provider: 'custom', secret: `sk-fake-secret-${i}-000000`, baseUrl: s.url }); vault.setStatus(k.id, { state: 'valid' }); keys.push(k.id);
  }
  vault.setChain(keys.map((keyId, i) => ({ keyId, model: `model-${i}` })));
  const gw = createGateway({ vault }); await gw.start(0);
  const ask = (body = {}, init = {}) => fetch(`http://127.0.0.1:${gw.port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'MY-PRIVATE-PROMPT' }], ...body }), ...init });
  return { home, vault, gw, servers, keys, ask, read: () => readSamples(vault.read().keys), close: async () => { await gw.stop(); for (const s of servers) await s.close(); } };
}
const okStream = () => ({ headers: { 'content-type': 'text/event-stream' }, stream: [sse({ choices: [{ delta: { role: 'assistant' } }] }), say('PRIVATE'), say('-ANSWER'), usage(40), 'data: [DONE]\n\n'] });

test('a failover counts one try for each key that was really asked, under its own model', async () => {
  const t = await setup([() => ({ status: 429, body: { error: { message: 'slow down sk-leak' } } }), okStream]);
  try {
    const body = await (await t.ask({ stream: true })).text();
    assert.match(body, /PRIVATE/); assert.match(body, /\[DONE\]/);
    await settle(() => t.read().length === 2);
    const s = t.read().sort((a, b) => a.m.localeCompare(b.m));
    assert.deepEqual(s.map(x => [x.k, x.m, x.o, x.h, x.s]), [[t.keys[0], 'model-0', 'rate_limited', '4xx', 'passive'], [t.keys[1], 'model-1', 'success', '2xx', 'passive']]);
    assert.ok(s[1].ttft > 0 && s[1].total >= s[1].ttft); assert.equal(s[1].tok, 40);
    assert.equal(t.servers[0].seen.length + t.servers[1].seen.length, 2, 'measuring sends nothing of its own');
    const raw = fs.readFileSync(performanceFile(), 'utf8');
    assert.doesNotMatch(raw, /sk-|PRIVATE|ANSWER|slow down|Bearer|key 0|127\.0\.0\.1/);
  } finally { await t.close(); }
});
test('a plain reply has a total time only; two models on one key stay apart; other endpoints are not timed', async () => {
  const t = await setup([() => ({ body: { model: 'x', choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 1, completion_tokens: 3 } } })]);
  try {
    await (await t.ask()).text();
    t.vault.setChainModel(t.keys[0], 'other-model'); await (await t.ask()).text();
    await fetch(`http://127.0.0.1:${t.gw.port}/v1/embeddings`, { method: 'POST', headers: { Authorization: `Bearer ${t.vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: '{"model":"auto","input":"x"}' }).then(r => r.text());
    const by = performanceByModel(t.read(), t.keys[0]);
    assert.deepEqual(by.map(x => x.model).sort(), ['model-0', 'other-model']);
    for (const m of by) { assert.equal(m.passive.total.n, 1); assert.equal(m.passive.ttft.n, 0); assert.equal(m.passive.speed.p50, null); assert.equal(m.benchmark, null); }
  } finally { await t.close(); }
});
test('leaving mid-answer is a cancel, counted once, and never a failure of the key', async () => {
  const slow = () => ({ headers: { 'content-type': 'text/event-stream' }, stream: Array.from({ length: 200 }, () => say('x')) });
  const t = await setup([slow]);
  try {
    const ctl = new AbortController(); const res = await t.ask({ stream: true }, { signal: ctl.signal });
    await res.body.getReader().read(); ctl.abort();
    await settle(() => t.read().length === 1);
    await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(t.read().map(s => s.o), ['cancelled']);
  } finally { await t.close(); }
});
test('a broken measurement store changes nothing about the answer', async () => {
  const t = await setup([okStream]);
  try {
    fs.mkdirSync(performanceFile());   // the file can't be written or read
    const res = await t.ask({ stream: true }); assert.equal(res.status, 200); assert.match(await res.text(), /\[DONE\]/);
    await new Promise(r => setTimeout(r, 50)); flushPerformance();
    assert.deepEqual(t.read(), []);
  } finally { fs.rmSync(performanceFile(), { recursive: true, force: true }); await t.close(); }
});
test('deleting a key, wiping the vault or deleting a profile leaves no figures behind', async () => {
  const t = await setup([okStream]);
  try {
    await (await t.ask({ stream: true })).text(); await settle(() => t.read().length === 1);
    const { removeAllData, CONFIRM_PHRASE } = await import('../src/core/wipe.js');
    removeAllData(t.vault, { confirm: CONFIRM_PHRASE }); assert.ok(!fs.existsSync(performanceFile()));
    const { createProfile, deleteProfile } = await import('../src/core/profiles.js');
    const p = createProfile('Second'); const dir = path.join(t.home, 'profiles', p.id); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'performance.json'), '{}');
    assert.ok(!fs.existsSync(path.join(deleteProfile(p.id).movedTo, 'performance.json')));
  } finally { await t.close(); }
});
