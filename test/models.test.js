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
  assert.deepEqual(models.filter(m => m.free), [{ id: 'zero-price', free: true, price: null }]);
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
