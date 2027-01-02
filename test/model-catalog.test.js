// Model metadata from Models.dev, OpenRouter, OpenCode, Nous and Hermes: information only, never permission.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempHome, mockServer } from './helpers.js';
import { SOURCES, createCatalog, accessibleModels, fetchJsonBounded } from '../src/core/model-catalog.js';
import { estimateCost, priceFor } from '../src/core/pricing.js';
import { tierClass } from '../src/core/tiers.js';

const md = models => ({ groq: { id: 'groq', name: 'Groq', models }, ...Object.fromEntries(['openai', 'mistral', 'cohere', 'xai', 'cerebras', 'deepseek', 'google', 'anthropic', 'openrouter'].map(id => [id, { id, name: id, models: { [`${id}-m`]: { id: `${id}-m`, name: id } } }])) });
const M = (id, extra = {}) => ({ id, name: id.toUpperCase(), tool_call: true, reasoning: false, modalities: { input: ['text', 'image'], output: ['text'] }, limit: { context: 1000, output: 100 }, cost: { input: 1, output: 2, cache_read: 0.1 }, last_updated: '2026-12-01', ...extra });
const OR = [{ id: 'a/b:free', name: 'B', context_length: 5000, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools', 'reasoning'], top_provider: { max_completion_tokens: 50 }, created: 1797646072 },
  { id: 'openrouter/free', pricing: { prompt: '0', completion: '0' } }, { id: 'openrouter/auto-code', name: 'Auto Code', pricing: { prompt: '-1', completion: '-1' } }, { id: 'c/paid', pricing: { prompt: '0.000001', completion: '0.000002', input_cache_read: '0.0000001' }, supported_parameters: [] }, { id: 'google/lyria', architecture: { output_modalities: ['audio'] }, pricing: { prompt: '0', completion: '0' } }];
const OC = [{ id: 'big-pickle', type: 'chat', cost: { text: { input: { price: 0 }, output: { price: 0 } } }, api: { 'chat-completions': {} } }, { id: 'kimi-k3', type: 'chat', limit: { context: 9, output: 5 }, capabilities: { tools: { supported: true }, reasoning: { supported: true } }, modalities: { input: ['text', 'image/png'] }, cost: { text: { input: { price: 1, cache: { read: 0.1 } }, output: { price: 3 } } }, api: { 'chat-completions': {} } }, { id: 'claude-x', type: 'chat', cost: { text: { input: { price: 3 }, output: { price: 9 } } }, api: { messages: {} } }];
const HERMES = { version: 1, updated_at: '2026-12-21T20:05:50Z', providers: { openrouter: { models: [{ id: 'c/paid', description: 'recommended' }, { id: 'gone/model' }] }, nous: { models: [{ id: 'n/one', default: true }] } } };
function world(t, over = {}) {
  const home = tempHome(); t.after(() => fs.rmSync(home, { recursive: true, force: true })); const asked = [];
  const body = { 'models.dev': md({ g1: M('g1') }), openrouter: { data: OR }, opencode: { data: OC }, 'opencode-go': { data: [OC[1]] }, nous: { data: [{ id: 'n/one', pricing: { prompt: '0.000002', completion: '0.000004' }, context_length: 7 }] }, hermes: HERMES, ...over };
  const fetchImpl = async (url, o) => { const s = Object.entries(SOURCES).find(([, v]) => v.url === url)?.[0]; asked.push({ s, url, o }); const b = body[s]; if (b instanceof Error) throw b; if (b instanceof Response) return b; return new Response(typeof b === 'string' ? b : JSON.stringify(b), { headers: { etag: '"1"' } }); };
  const file = path.join(home, 'model-catalog.json'), make = () => createCatalog({ cacheFile: () => file, fetchImpl });
  return { body, asked, file, make, c: make() };
}

test('the app starts with its built-in copy: every provider in it is one InfinityKeys knows', () => {
  const c = createCatalog({ cacheFile: () => '/nonexistent/x.json' }), known = new Set(JSON.parse(fs.readFileSync('data/providers.json', 'utf8')).providers.map(p => p.id)), s = c.status();
  assert.ok(s.models > 500); assert.ok(s.sources.every(x => x.bundled && Date.parse(x.at))); for (const p of c.providers()) assert.ok(known.has(p), p);
  assert.ok(!c.providers().includes('freemodel'), 'same name, different company'); assert.ok(!/https?:/.test(fs.readFileSync('data/models-catalog.json', 'utf8').replace(/"(url|notice)":"[^"]*"/g, '')), 'no addresses are taken from a catalog');
});

test('a refresh asks only the fixed public lists: no key, no redirect, no model request', async t => {
  const x = world(t), r = await x.c.refresh();
  assert.deepEqual(r.failed, []); assert.deepEqual(x.asked.map(a => a.s).sort(), Object.keys(SOURCES).sort());
  for (const a of x.asked) { assert.equal(a.o.redirect, 'error'); assert.equal(a.o.method ?? 'GET', 'GET'); assert.doesNotMatch(JSON.stringify(a.o.headers), /authorization|api-key/i); }
  const g = x.c.lookup('groq', 'g1'); assert.deepEqual([g.context, g.output, g.tools, g.images, g.reasoning, g.price.in, g.price.out, g.price.cacheRead, g.source, g.updated], [1000, 100, true, true, false, 1, 2, 0.1, 'models.dev', '2026-12-01']);
  assert.equal(x.make().lookup('groq', 'g1').context, 1000, 'kept for the next start');
  assert.equal(x.c.price('groq', 'g1').cacheRead, 0.1, 'estimates get the cache rate');
  assert.equal('cacheWrite' in x.c.price('groq', 'g1'), false, 'and none is made up');
});

test('OpenRouter: free models, the free router and routers that can charge are told apart', async t => {
  const x = world(t); await x.c.refresh(); const l = id => x.c.lookup('openrouter', id);
  assert.equal(l('a/b:free').free, true); assert.equal(l('a/b:free').tools, true); assert.equal(l('a/b:free').images, false); assert.equal(l('openrouter/free').free, true);
  assert.deepEqual([l('openrouter/auto-code').router, l('openrouter/auto-code').price, l('openrouter/auto-code').free], [true, null, false]);
  assert.equal(l('c/paid').price.in, 1); assert.equal(l('c/paid').tools, false); assert.equal(l('google/lyria').chat, false); assert.equal(l('google/lyria').free, false);
  assert.equal(l('c/paid').recommended, true); assert.equal(l('gone/model'), null, 'a recommendation alone does not make a model exist');
  assert.equal(x.c.lookup('nous', 'n/one').recommended, true); assert.equal(x.c.lookup('nous', 'n/one').price.out, 4);
});

test('OpenCode: models that only work inside OpenCode, or over another protocol, are marked unusable', async t => {
  const x = world(t); await x.c.refresh(); const l = id => x.c.lookup('opencode', id);
  assert.equal(l('big-pickle').unusable, 'opencode-only'); assert.equal(l('big-pickle').free, false); assert.equal(l('claude-x').unusable, 'protocol'); assert.equal(l('kimi-k3').unusable, undefined);
  assert.deepEqual([l('kimi-k3').images, l('kimi-k3').tools, l('kimi-k3').price.cacheRead], [true, true, 0.1]); assert.ok(x.c.lookup('opencode-go', 'kimi-k3'));
});

test('a failed, oversized, malformed or shrunken download keeps the copy it had', async t => {
  const x = world(t); await x.c.refresh(); const before = fs.readFileSync(x.file, 'utf8');
  for (const [bad, why] of [[new Error('offline'), 'offline'], ['<html>', 'not JSON'], [{ groq: { models: { g1: M('g1') } } }, 'nearly empty'], [new Response('x', { status: 500 }), '500'], [new Response('{}', { headers: { 'content-length': '99999999999' } }), 'huge']]) {
    x.body['models.dev'] = bad; const r = await x.c.refresh(); assert.deepEqual(r.failed.map(f => f.source), ['models.dev'], why); assert.equal(x.c.lookup('groq', 'g1').context, 1000, why);
  }
  assert.equal(JSON.parse(before).v, 1); fs.writeFileSync(x.file, '{broken'); assert.ok(x.make().status().models > 500, 'a damaged cache falls back to the built-in copy');
  x.body['models.dev'] = new Response(null, { status: 304 }); assert.ok(!(await x.c.refresh()).failed.some(f => f.source === 'openrouter'));
});

test('hostile values are dropped, not trusted', async t => {
  const x = world(t, { 'models.dev': md({ ok: M('ok'), neg: M('neg', { cost: { input: -5, output: 1 } }), nan: M('nan', { limit: { context: 'lots' } }), ['__proto__x']: M('__proto__'), long: M('x'.repeat(500)), ctl: M('a\nb'), script: M('s', { name: '<img src=x onerror=1>\u0000' }) }) });
  await x.c.refresh(); assert.equal(x.c.lookup('groq', 'neg').price, null); assert.equal(x.c.lookup('groq', 'nan').context, null); assert.equal(x.c.lookup('groq', '__proto__'), null); assert.equal(x.c.lookup('groq', 'a\nb'), null); assert.equal(x.c.lookup('groq', 's').name.includes('\0'), false); assert.equal({}.polluted, undefined);
});

test('a catalog price fills an estimate but never makes a model free, cheap or within a limit', async t => {
  const x = world(t, { 'models.dev': md({}) }), { useCatalog } = await import('../src/core/pricing.js'); await x.c.refresh(); useCatalog(x.c); t.after(() => useCatalog(null));
  assert.equal(priceFor('nous', 'n/one'), null, 'limits still see an unknown price'); assert.equal(estimateCost({ provider: 'nous', model: 'n/one', tokensIn: 1e6, tokensOut: 0 }), 2);
  assert.equal(estimateCost({ provider: 'opencode', model: 'big-pickle', tokensIn: 5, tokensOut: 5 }), null, 'a listed zero is not proof of free'); assert.equal(estimateCost({ provider: 'nous', model: 'who/knows', tokensIn: 5 }), null);
  assert.equal(estimateCost({ provider: 'nous', model: 'n/one', tokensIn: 1e6 }, { 'nous/n/one': { in: 9, out: 9 } }), 9, 'the owner\'s own price wins'); assert.equal(tierClass('opencode', 'big-pickle'), tierClass('opencode', 'big-pickle-x'));
});

test('only models the key can really use are offered', async t => {
  const x = world(t); await x.c.refresh(); const seen = [];
  const fetchImpl = async (url, o) => { seen.push([url, o.headers.Authorization]); return new Response(JSON.stringify({ data: /opencode/.test(url) ? OC : [OR[0], OR[2]] })); };
  const or = await accessibleModels({ id: 'k', provider: 'openrouter', secret: 's' }, { catalog: x.c, fetchImpl }); assert.equal(seen[0][0], 'https://openrouter.ai/api/v1/models/user');
  assert.deepEqual(or.map(m => [m.id, m.priceClass, m.router || false]), [['a/b:free', 'free', false], ['openrouter/auto-code', 'unknown', true]]);
  assert.deepEqual((await accessibleModels({ id: 'k', provider: 'opencode', secret: 's' }, { catalog: x.c, fetchImpl })).map(m => m.id), ['kimi-k3']);
  await assert.rejects(accessibleModels({ id: 'k', provider: 'openrouter', secret: 's' }, { catalog: x.c, fetchImpl: async () => new Response('{}', { status: 401 }) }), /401/);
  const up = await mockServer(() => ({ body: { data: [{ id: 'mine' }] } })); t.after(() => up.close());
  const own = await accessibleModels({ id: 'k', provider: 'openrouter', secret: 's', baseUrl: up.url }, { catalog: x.c }); assert.deepEqual([own.map(m => m.id), own[0].context], [['mine'], undefined], 'a custom address is asked itself and gets no catalog facts');
});

test('a list the provider shows to anyone is marked, because it doesn\'t prove access', async () => {
  const catalog = createCatalog({ cacheFile: () => path.join(os.tmpdir(), 'ik-none', 'none.json'), fetchImpl: async () => { throw new Error('offline'); } });
  const fetchImpl = async () => new Response(JSON.stringify({ data: [{ id: 'some-model' }] }), { headers: { 'Content-Type': 'application/json' } });
  const unproven = async provider => (await accessibleModels({ provider, secret: 'fake', status: {} }, { catalog, fetchImpl })).map(m => !!m.unproven);
  assert.deepEqual(await unproven('nous'), [true]); assert.deepEqual(await unproven('groq'), [false]);
});

test('the catalog can be searched: your providers first, unusable models left out, every word must match', async t => {
  const x = world(t); await x.c.refresh(); const ids = r => r.items.map(m => `${m.provider} ${m.id}`);
  const all = x.c.search('', { mine: ['openrouter'] }); assert.ok(all.items.length && all.items.every(m => m.provider === 'openrouter'), 'no words: only the providers you have');
  assert.deepEqual(ids(x.c.search('paid', { mine: [] })), ['openrouter c/paid']); assert.deepEqual(ids(x.c.search('PICKLE')), [], 'OpenCode-only models are not offered');
  assert.deepEqual(ids(x.c.search('groq g1', { mine: ['openrouter'] })), ['groq g1']); const cut = x.c.search('', { mine: ['openrouter'], limit: 1 }); assert.equal(cut.items.length, 1); assert.ok(cut.total > 1);
});

test('estimates find a dated model name, and leave out cache prices that cannot be right', async t => {
  const cost = (i, o, r, w) => ({ cost: { input: i, output: o, cache_read: r, cache_write: w } });
  const x = world(t, { 'models.dev': { ...md({}), openai: { id: 'openai', name: 'OpenAI', models: Object.fromEntries(Object.entries({
    'gpt-q': cost(2, 8, 0.5), 'gpt-q-mini': cost(1, 4, 0.1), 'zero-write': cost(2, 8, 0.2, 0), 'low-write': cost(2, 8, 0.2, 0.375), 'zero-read': cost(2, 8, 0), 'high-read': cost(2, 8, 3), dear: cost(2, 8, 0.2, 2.5)
  }).map(([id, e]) => [id, M(id, e)])) } } });
  await x.c.refresh(); const p = id => { const r = x.c.price('openai', id); return r && [r.in, r.cacheRead, r.cacheWrite]; };
  assert.deepEqual(p('gpt-q-2026-04-14'), [2, 0.5, undefined]); assert.deepEqual(p('gpt-q-20260414'), [2, 0.5, undefined]);
  assert.deepEqual(p('gpt-q-mini-2026-04-14'), [1, 0.1, undefined], 'its own family');
  assert.equal(p('gpt-q-max'), null, 'another model is not a dated one'); assert.equal(p('gpt-q-0613'), null, 'nor is a bare number');
  assert.deepEqual(p('zero-write'), [2, 0.2, 2]); assert.deepEqual(p('low-write'), [2, 0.2, 2]); assert.deepEqual(p('dear'), [2, 0.2, 2.5]);
  assert.deepEqual(p('zero-read'), [2, undefined, undefined]); assert.deepEqual(p('high-read'), [2, undefined, undefined]);
});

test('fetchJsonBounded enforces byte limits and timeout without buffering unbounded responses', async () => {
  await assert.rejects(
    fetchJsonBounded('https://example.invalid/big.json', {
      maxBytes: 10,
      fetchImpl: async () => new Response('{"data":"this-is-more-than-10-bytes"}')
    }),
    /too large/
  );
  const ok = await fetchJsonBounded('https://example.invalid/ok.json', {
    maxBytes: 64,
    fetchImpl: async () => new Response('{"ok":true}')
  });
  assert.deepEqual(ok.json, { ok: true });
});
