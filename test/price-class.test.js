// Price labels shown in model pickers and used by tier keys: free, cheap, discounted, full, unknown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPrice, priceClassFor, PRICE_CLASSES, DISCOUNT_MIN, LOW_COST_PER_MILLION } from '../src/core/price-class.js';
import { listPriceFor } from '../src/core/pricing.js';

test('constants match the plan', () => {
  assert.deepEqual(PRICE_CLASSES, ['free', 'cheap', 'discounted', 'full', 'unknown']);
  assert.equal(DISCOUNT_MIN, 0.10);
  assert.deepEqual(LOW_COST_PER_MILLION, { input: 0.50, output: 2.00 });
});

test('free when catalog or free tier says 0', () => {
  assert.equal(classifyPrice({ free: true, price: { input: 0, output: 0 }, list: null }), 'free');
  assert.equal(priceClassFor('groq', 'llama-3.3-70b-versatile').priceClass, 'free');
  assert.equal(priceClassFor('openrouter', 'acme/model-x', {}, { input: 0, output: 0 }).priceClass, 'free');
});

test('cheap at the threshold', () => {
  assert.equal(classifyPrice({ free: false, price: { input: 0.50, output: 2.00 }, list: null }), 'cheap');
  assert.notEqual(classifyPrice({ free: false, price: { input: 0.51, output: 2.00 }, list: null }), 'cheap');
  assert.notEqual(classifyPrice({ free: false, price: { input: 0.10, output: 0.40 }, list: null, perRequest: true }), 'cheap');
  assert.equal(priceClassFor('openai', 'gpt-5-nano').priceClass, 'cheap');
});

test('discounted needs 10% off list', () => {
  const list = { input: 1.25, output: 10 };
  assert.equal(classifyPrice({ free: false, price: { input: 1.00, output: 8.00 }, list }), 'discounted');
  assert.equal(classifyPrice({ free: false, price: { input: 1.20, output: 9.60 }, list }), 'full');
  const fromCatalog = priceClassFor('openrouter', 'openai/gpt-5', {}, { input: 1.00, output: 8.00 });
  assert.equal(fromCatalog.priceClass, 'discounted');
  assert.equal(fromCatalog.source, 'catalog');
  assert.deepEqual(fromCatalog.listPrice, list);
  const fromOverride = priceClassFor('openai', 'gpt-5', { 'gpt-5': { in: 1.00, out: 8.00 } });
  assert.equal(fromOverride.priceClass, 'discounted');
  assert.equal(fromOverride.source, 'override');
});

test('full at list price', () => {
  const r = priceClassFor('openai', 'gpt-5');
  assert.equal(r.priceClass, 'full');
  assert.deepEqual(r.price, { input: 1.25, output: 10 });
});

test('unknown when no price', () => {
  const r = priceClassFor('acme', 'brand-new-model-x');
  assert.equal(r.priceClass, 'unknown');
  assert.equal(r.price, null);
});

test('listPriceFor strips :free', () => {
  assert.deepEqual(listPriceFor('gpt-5-mini:free'), { in: 0.25, out: 2 });
  assert.equal(listPriceFor('brand-new-model-x'), null);
});
