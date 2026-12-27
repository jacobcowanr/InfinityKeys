// The price shown beside a model, and the cost under an answer, come from one rule that never makes a paid model look free.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shownPrice, costAt } from '../src/core/shown-price.js';
import { estimateCost, isFree, priceFor, useCatalog } from '../src/core/pricing.js';
import { resolveAlias } from '../src/core/routing.js';
import { createComboState } from '../src/core/combos.js';

const catalog = { price: (p, m) => ({ 'openrouter x-ai/grok-4.3': { in: 1.25, out: 2.5 }, 'openai gpt-4o': { in: 2.4, out: 9 }, 'google gemini-2.5-pro': { in: 1.25, out: 10 }, 'groq llama-3.3-70b-versatile': { in: 0.59, out: 0.79 } })[`${p} ${m}`] || null };
const at = (provider, model, more = {}) => shownPrice({ provider, model, catalog, ...more });

test('the exact list price beats the rough built-in one, and the provider\'s own live price beats both', () => {
  assert.deepEqual(at('openrouter', 'x-ai/grok-4.3'), { in: 1.25, out: 2.5, basis: 'list' });
  assert.deepEqual(at('openrouter', 'x-ai/grok-4.3', { live: { input: 1.5, output: 3 } }), { in: 1.5, out: 3, basis: 'list' });
  assert.equal(shownPrice({ provider: 'openai', model: 'gpt-4o', catalog: null }).basis, 'about');
});
test('free only where the free-only rule says free; a paid model beside a free tier keeps its price', () => {
  assert.deepEqual(at('groq', 'llama-3.3-70b-versatile'), { in: 0, out: 0, basis: 'free', list: { in: 0.59, out: 0.79 } });
  assert.deepEqual(at('google', 'gemini-2.5-pro'), { in: 1.25, out: 10, basis: 'list', maybeFree: true });
  assert.equal(at('openrouter', 'a/b:free').basis, 'free');
});
test('your own price wins; unknown stays unknown, also for a listed zero', () => {
  assert.deepEqual(at('openai', 'gpt-4o', { overrides: { 'gpt-4o': { in: 1, out: 2 } } }), { in: 1, out: 2, basis: 'yours' });
  assert.equal(at('nous', 'who/knows'), null); assert.equal(at('nous', 'who/knows', { live: { input: 0, output: 0 } }), null);
});
test('a key at a custom address gets no list price from the company it is named after', () => assert.equal(at('openai', 'gpt-4o', { official: false }).basis, 'about'));
test('cost is price times tokens, or unknown', () => { assert.equal(costAt({ in: 2, out: 10 }, 500_000, 100_000), 2); assert.equal(costAt(null, 5, 5), null); });
test('usage estimates use the exact list price before the rough one; free tiers and your prices are unchanged', t => {
  useCatalog(catalog); t.after(() => useCatalog(null)); const cost = (provider, model, o) => estimateCost({ provider, model, tokensIn: 1e6, tokensOut: 0 }, o);
  assert.equal(cost('openrouter', 'x-ai/grok-4.3'), 1.25); assert.equal(cost('groq', 'llama-3.3-70b-versatile'), 0); assert.equal(cost('openai', 'gpt-4o', { 'gpt-4o': { in: 7, out: 7 } }), 7);
});

test('a paid model on a provider with a free tier is priced, not counted as $0', t => {
  useCatalog(catalog); t.after(() => useCatalog(null)); const cost = (provider, model, o) => estimateCost({ provider, model, tokensIn: 1e6, tokensOut: 0 }, o);
  assert.equal(cost('google', 'gemini-2.5-pro'), 1.25); assert.ok(priceFor('google', 'gemini-2.5-pro').in > 0, 'budgets see a price too');
  assert.equal(cost('google', 'gemini-2.5-flash'), 0, 'the free tier\'s own model stays free');
  assert.equal(cost('google', 'gemini-2.5-pro', { 'gemini-2.5-pro': { in: 0, out: 0 } }), 0, 'your own price still wins');
  assert.equal(cost('groq', 'who/knows'), null, 'no list price is unknown, not free');
});
test('free means known to be free, for ik:free too', () => {
  assert.equal(isFree('google', 'gemini-2.5-flash'), true); assert.equal(isFree('openrouter', 'a/b:free'), true);
  assert.equal(isFree('google', 'gemini-2.5-pro'), false); assert.equal(isFree('groq', 'who/knows'), false);
  const zero = { in: 0, out: 0 }; assert.equal(isFree('groq', 'who/knows', { 'groq/who/knows': zero }), true, 'a $0 price you set yourself');
  assert.equal(isFree('groq', 'who/knows', { 'groq/': zero }), true, 'for every model of one provider'); assert.equal(isFree('google', 'gemini-2.5-pro', { 'groq/': zero }), false, 'and only that one');
});
test('ik:free leaves out models not known to be free, also from your own list', () => {
  const key = (id, provider) => ({ id, provider, name: id, secret: 'fake-' + id, status: { state: 'valid' } });
  const keys = [key('pro', 'google'), key('gq', 'groq'), key('oa', 'openai')], chain = [{ keyId: 'pro', model: 'gemini-2.5-pro' }];
  const ids = (routes = {}, o) => resolveAlias('ik:free', { keys, chain, settings: { routes } }, o).map(c => `${c.key.id}:${c.model}`);
  assert.deepEqual(ids(), ['gq:llama-3.3-70b-versatile']);
  assert.deepEqual(ids({}, { 'gemini-2.5-pro': { in: 0, out: 0 } }), ['pro:gemini-2.5-pro', 'gq:llama-3.3-70b-versatile'], 'a $0 price lets it back in');
  const mine = { 'ik:free': [{ provider: 'openai', model: 'gpt-4o' }, { provider: 'google', model: 'gemini-2.5-flash' }, { provider: 'google', model: 'gemini-2.5-pro' }] };
  assert.deepEqual(ids(mine), ['pro:gemini-2.5-flash']);
  assert.deepEqual(resolveAlias('ik:best', { keys, chain, settings: { routes: { 'ik:best': mine['ik:free'] } } }).length, 3, 'other lists are used as you wrote them');
});
test('Cheapest ranks by list price: free first, then lowest, unknown last', t => {
  useCatalog(catalog); t.after(() => useCatalog(null));
  const key = (id, provider) => ({ id, provider, name: id, secret: 'fake-' + id, status: { state: 'valid' } });
  const keys = [key('pro', 'google'), key('odd', 'cerebras'), key('or', 'openrouter'), key('gq', 'groq')];
  const chain = [['pro', 'gemini-2.5-pro'], ['odd', 'who/knows'], ['or', 'x-ai/grok-4.3'], ['gq', 'llama-3.3-70b-versatile']].map(([keyId, model]) => ({ keyId, model }));
  const ids = a => resolveAlias(a, { keys, chain, settings: {} }).map(c => c.key.id);
  assert.deepEqual(ids('ik:cheap'), ['gq', 'or', 'pro', 'odd']);
  const list = chain.map(c => ({ key: keys.find(k => k.id === c.keyId), model: c.model }));
  assert.deepEqual(createComboState().order({ name: 'c', strategy: 'cost-optimized' }, list, { overrides: {} }).map(c => c.key.id), ['gq', 'or', 'pro', 'odd'], 'the same order in a combo');
});
