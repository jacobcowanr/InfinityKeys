// Tier keys: what a free, cheap or paid key may reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, TIER_IDS, tierAllows, tierClass } from '../src/core/tiers.js';

test('tiers map to smart-routing aliases', () => {
  assert.deepEqual(TIER_IDS, ['free', 'cheap', 'paid']);
  assert.equal(TIERS.free.alias, 'ik:free');
  assert.equal(TIERS.cheap.alias, 'ik:cheap');
  assert.equal(TIERS.paid.alias, 'ik:best');
});

test('free tier allows only free', () => {
  assert.equal(tierAllows('free', 'cheap'), false);
  assert.equal(tierAllows('free', 'free'), true);
});

test('cheap tier refuses unknown and discounted', () => {
  assert.equal(tierAllows('cheap', 'unknown'), false);
  assert.equal(tierAllows('cheap', 'discounted'), false);
  assert.equal(tierAllows('cheap', 'cheap'), true);
  assert.equal(tierAllows('cheap', 'free'), true);
});

test('paid allows unknown', () => {
  assert.equal(tierAllows('paid', 'unknown'), true);
  assert.equal(tierAllows('paid', 'full'), true);
});

test('unknown tier throws', () => {
  assert.throws(() => tierAllows('gold', 'free'), /Unknown tier/);
});

test('zero override is not free for tiers', () => {
  assert.equal(tierClass('openai', 'gpt-5', { 'gpt-5': { in: 0, out: 0 } }), 'full');
  assert.equal(tierClass('groq', 'llama-3.3-70b-versatile', {}), 'free');
  assert.equal(tierClass('openai', 'gpt-5-nano', {}), 'cheap');
});
