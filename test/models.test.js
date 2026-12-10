import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listModels } from '../src/core/models.js';

test('model discovery uses the saved credential and marks only explicit zero catalog prices', async () => {
  const free = { prompt: '0', completion: '0.000', request: 0 };
  const key = { provider: 'custom', baseUrl: 'https://fixture.invalid/v1/', secret: 'fake-key' };
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://fixture.invalid/v1/models');
    assert.equal(options.headers.Authorization, 'Bearer fake-key');
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.cache, 'no-store');
    return Response.json({ data: [
      { id: 'zero-price', pricing: free },
      { id: 'paid:free', pricing: { ...free, request: '0.01' } },
      { id: 'unknown:free' },
      { id: 'missing-field', pricing: { prompt: '0' } },
      { id: 'missing-price', pricing: { prompt: '0', completion: null } },
      { id: 'duplicate', pricing: free }, { id: 'duplicate' },
      'string-id', null, {}
    ] });
  };
  const models = await listModels(key, { fetchImpl, withPricing: true });
  assert.deepEqual(models.filter(m => m.free), [{ id: 'zero-price', free: true, price: null, priceClass: 'free', listPrice: null, created: null, moderation: 'unknown' }]);
  assert.equal(models[0].id, 'zero-price');
  assert.equal(models.length, 7);
  assert.deepEqual((await listModels(key, { fetchImpl })).slice(0, 2), ['paid:free', 'unknown:free']);
});

test('official token pricing marks low cost only when both rates are low and there is no request fee', async () => {
  const fetchImpl = async () => Response.json({ data: [
    { id: 'budget', pricing: { prompt: '0.0000005', completion: '0.000002', input_cache_read: '0.00000005' } },
    { id: 'expensive-output', pricing: { prompt: '0.00000001', completion: '0.0000021' } },
    { id: 'request-fee', pricing: { prompt: '0.00000002', completion: '0.0000004', request: '0.01' } },
    { id: 'free', pricing: { prompt: '0', completion: '0' } },
    { id: 'missing-completion', pricing: { prompt: '0.00000004' } },
    { id: 'bad-pricing', pricing: { prompt: '0.00000004', completion: '' } }
  ] });
  for (const provider of ['openrouter', 'nous']) {
    const choices = await listModels({ provider, secret: 'fake' }, { fetchImpl, withPricing: true });
    assert.deepEqual(choices.slice(0, 2).map(m => m.id), ['free', 'budget']);
    assert.deepEqual(choices[1].price, { input: 0.5, output: 2, lowCost: true });
    for (const id of ['expensive-output', 'request-fee']) assert.equal(choices.find(m => m.id === id).price.lowCost, false);
    for (const id of ['missing-completion', 'bad-pricing']) assert.equal(choices.find(m => m.id === id).price, null);
  }
  const proxy = await listModels({ provider: 'openrouter', baseUrl: 'https://fixture.invalid/v1', secret: 'fake' }, { fetchImpl, withPricing: true });
  assert.equal(proxy.find(m => m.id === 'budget').price, null, 'a proxy has no known currency or units');
});

const openaiKey = { provider: 'openai', secret: 'fixture-key', baseUrl: 'https://api.openai.com/v1' };
const listing = data => async () => Response.json({ data });

test('newest first within a price group', async () => {
  const models = await listModels(openaiKey, { withPricing: true, fetchImpl: listing([
    { id: 'gpt-5', created: 100 }, { id: 'gpt-5-2025-08-07', created: 200 }
  ]) });
  assert.deepEqual(models.map(m => m.id), ['gpt-5-2025-08-07', 'gpt-5']);
  assert.equal(models[0].created, 200_000);
  assert.ok(models.every(m => m.priceClass === 'full'));
});

test('undated after dated', async () => {
  const models = await listModels(openaiKey, { withPricing: true, fetchImpl: listing([
    { id: 'gpt-5-a' }, { id: 'gpt-5-b', created: 50 }
  ]) });
  assert.deepEqual(models.map(m => m.id), ['gpt-5-b', 'gpt-5-a']);
  assert.equal(models[1].created, null);
});

test('anthropic created_at parsed', async () => {
  const [m] = await listModels({ provider: 'acme', secret: 'fixture-key', baseUrl: 'https://fixture.invalid/v1' },
    { withPricing: true, fetchImpl: listing([{ id: 'claude-x', created_at: '2026-11-01T00:00:00Z' }]) });
  assert.equal(m.created, Date.parse('2026-11-01T00:00:00Z'));
});

test('labels come from priceClassFor', async () => {
  const models = await listModels(openaiKey, { withPricing: true, fetchImpl: listing([
    { id: 'brand-new-model-x', created: 300 }, { id: 'gpt-5-nano', created: 1 }, { id: 'gpt-5', created: 2 }
  ]) });
  assert.deepEqual(models.map(m => [m.id, m.priceClass]), [['gpt-5-nano', 'cheap'], ['gpt-5', 'full'], ['brand-new-model-x', 'unknown']]);
  const discounted = await listModels(openaiKey, { withPricing: true, overrides: { 'gpt-5': { in: 1, out: 8 } },
    fetchImpl: listing([{ id: 'gpt-5' }]) });
  assert.equal(discounted[0].priceClass, 'discounted');
});

test('ids only without withPricing', async () => {
  const ids = await listModels(openaiKey, { fetchImpl: listing([{ id: 'gpt-5', created: 1 }, { id: 'gpt-5-nano', created: 2 }]) });
  assert.ok(ids.every(id => typeof id === 'string'));
  assert.deepEqual(ids, ['gpt-5', 'gpt-5-nano']);
});

test('catalog providers are not labelled from name suffixes', async () => {
  const models = await listModels({ provider: 'openrouter', secret: 'fixture-key' }, { withPricing: true,
    fetchImpl: listing([{ id: 'vendor/x:free' }, { id: 'vendor/y', pricing: { prompt: '0', completion: '0' } }]) });
  assert.deepEqual(models.map(m => [m.id, m.priceClass]), [['vendor/y', 'free'], ['vendor/x:free', 'unknown']]);
});

test('picker does not label every model of a free-tier provider as free', async () => {
  const models = await listModels({ provider: 'google', secret: 'fixture-key', baseUrl: 'https://fixture.invalid/v1' }, { withPricing: true,
    fetchImpl: listing([{ id: 'gemini-2.5-flash' }, { id: 'gemini-2.5-pro' }]) });
  assert.deepEqual(models.map(m => [m.id, m.priceClass]), [['gemini-2.5-flash', 'free'], ['gemini-2.5-pro', 'full']]);
});


test('moderation comes from official OpenRouter top-provider metadata, never from names or unverified endpoints', async () => {
  const key = { provider: 'openrouter', secret: 'fixture-key' };
  const fetchImpl = listing([
    { id: 'a', top_provider: { is_moderated: true } },
    { id: 'b', top_provider: { is_moderated: false } },
    { id: 'c-uncensored' },
    { id: 'd', top_provider: { is_moderated: 'false' } },
    { id: 'e', top_provider: { is_moderated: true } }, { id: 'e', top_provider: { is_moderated: false } },
    { id: 'f', top_provider: { is_moderated: false } }, { id: 'f' },
    'g'
  ]);
  const rows = await listModels(key, { withPricing: true, fetchImpl });
  assert.deepEqual(Object.fromEntries(rows.map(m => [m.id, m.moderation])), {
    a: 'top-moderated', b: 'top-not-moderated', 'c-uncensored': 'unknown',
    d: 'unknown', e: 'unknown', f: 'unknown', g: 'unknown'
  });
  for (const baseUrl of ['https://example.invalid/api/v1', 'https://openrouter.ai/custom/v1']) {
    const rows = await listModels({ ...key, baseUrl }, { withPricing: true, fetchImpl });
    assert.ok(rows.every(m => m.moderation === 'unknown'));
  }
});
