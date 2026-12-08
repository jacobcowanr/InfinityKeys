// Model pickers group a provider's models by price label.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupModels, GROUP_LABELS, GROUP_ORDER } from '../src/renderer/model-groups.js';
import { PRICE_CLASSES } from '../src/core/price-class.js';

test('renderer group order matches the core price labels', () => {
  assert.deepEqual(GROUP_ORDER, PRICE_CLASSES);
  assert.deepEqual(GROUP_LABELS, { free: 'Free', cheap: 'Cheap', discounted: 'Discounted', full: 'Full price', unknown: 'Price unknown' });
});

test('groups in price order, drops empties', () => {
  const groups = groupModels([
    { id: 'a', priceClass: 'full' }, { id: 'b', priceClass: 'free' },
    { id: 'c', priceClass: 'unknown' }, { id: 'd', priceClass: 'free' }
  ]);
  assert.deepEqual(groups.map(g => g.label), ['Free', 'Full price', 'Price unknown']);
  assert.deepEqual(groups[0].models.map(m => m.id), ['b', 'd']);
  assert.equal(groups[0].priceClass, 'free');
});

test('a model without a label counts as price unknown', () => {
  assert.deepEqual(groupModels([{ id: 'x' }]).map(g => g.priceClass), ['unknown']);
});

test('group labels and picker messages have Spanish', async () => {
  const { translate } = await import('../src/renderer/i18n.js');
  for (const s of [...Object.values(GROUP_LABELS), '{n} model(s), newest first',
    "Provider rates: input / output per 1M tokens. Labels do not enforce a spending limit; tier keys use InfinityKeys' own price list.",
    'Newest first. Without provider rates, labels use approximate list prices and do not enforce a spending limit.']) {
    assert.notEqual(translate('es', s), s, s);
  }
});
