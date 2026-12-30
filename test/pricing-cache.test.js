// Cached prompt tokens are priced at the model's cache rates, and a lost cache has a known extra cost or none is claimed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as pricing from '../src/core/pricing.js';
import { shownPrice, costAt } from '../src/core/shown-price.js';

const { estimateCost, useCatalog } = pricing;
const rebuildCost = (...a) => pricing.rebuildCost(...a);
const PRICE = { in: 3, out: 15, cacheRead: 0.3, cacheWrite: 3.75, source: 'catalog list price' };
before(() => useCatalog({ price: () => ({ ...PRICE }) }));
after(() => useCatalog(null));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const m = { provider: 'anthropic', model: 'claude-x' };

test('cached tokens use the cache rates', () => {
  near(estimateCost({ ...m, tokensIn: 100_000, cacheRead: 90_000, cacheWrite: 5_000, tokensOut: 1_000 }), 0.07575);
  near(estimateCost({ ...m, tokensIn: 100_000, tokensOut: 1_000 }), 0.315);   // nothing reported: as before
});

test('an override with no cache price bills cached tokens at its input rate', () =>
  near(estimateCost({ ...m, tokensIn: 100_000, cacheRead: 90_000 }, { 'claude-x': { in: 2, out: 4 } }), 0.2));

test('more cached tokens than input never makes a negative cost', () => {
  near(estimateCost({ ...m, tokensIn: 10, cacheRead: 50 }), 10 * 0.3 / 1e6);
  near(estimateCost({ ...m, tokensIn: 10, cacheRead: 8, cacheWrite: 50 }), (8 * 0.3 + 2 * 3.75) / 1e6);
});

test('rebuild cost is the extra over a warm cache', () => {
  near(rebuildCost({ ...m, rebuilt: 80_000, tokensIn: 85_000, cacheRead: 0, cacheWrite: 80_000 }), 80_000 * (315_000 / 85_000 - 0.3) / 1e6);
  assert.equal(rebuildCost({ ...m, rebuilt: 0, tokensIn: 85_000, cacheRead: 85_000 }), 0);
});

test('rebuild cost is unknown without a cache price, and nothing for a free model', () => {
  const lost = { ...m, rebuilt: 80_000, tokensIn: 85_000, cacheRead: 0 };
  assert.equal(rebuildCost(lost, { 'claude-x': { in: 2, out: 4 } }), null);
  assert.equal(rebuildCost({ ...lost, rebuilt: null }), null);
  assert.equal(rebuildCost({ ...lost, rebuilt: 0 }, { 'claude-x': { in: 2, out: 4 } }), 0, 'nothing lost costs nothing, whatever the price');
  assert.equal(rebuildCost(lost, { 'claude-x': { in: 0, out: 0 } }), 0);
});

test('the cost under an answer uses the cache rates too', () => {
  near(costAt(PRICE, 100_000, 1_000, { cacheRead: 90_000, cacheWrite: 5_000 }), 0.07575);
  near(costAt({ in: 2, out: 10 }, 100_000, 0, { cacheRead: 90_000 }), 0.2);
  assert.equal(costAt(null, 5, 5, { cacheRead: 5 }), null);
});

test('a shown price keeps the catalog cache rates, but beside a live price only when both agree on the input rate', () => {
  const at = live => shownPrice({ provider: 'openrouter', model: 'a/b', catalog: { price: () => ({ ...PRICE }) }, live });
  assert.deepEqual(at(null), { in: 3, out: 15, cacheRead: 0.3, cacheWrite: 3.75, basis: 'list' });
  assert.deepEqual(at({ input: 3, output: 15 }), { in: 3, out: 15, cacheRead: 0.3, cacheWrite: 3.75, basis: 'list' });
  assert.deepEqual(at({ input: 2, output: 15 }), { in: 2, out: 15, basis: 'list' });
});
