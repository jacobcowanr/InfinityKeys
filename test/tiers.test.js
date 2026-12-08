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

test('a free-tier provider counts only its default or the owner-chosen model as free', () => {
  assert.equal(tierClass('google', 'gemini-2.5-flash'), 'free');
  assert.equal(tierClass('google', 'gemini-2.5-pro'), 'full');
  assert.equal(tierClass('requesty', 'anthropic/claude-opus-4'), 'full');
  assert.equal(tierClass('github', 'openai/gpt-5'), 'full');
  assert.equal(tierClass('mistral', 'mistral-large-latest'), 'full');
  assert.equal(tierClass('google', 'gemini-2.5-pro', {}, { trustedModel: 'gemini-2.5-pro' }), 'free');
});

test('a longer model id does not inherit a cheaper parent price', () => {
  assert.equal(tierClass('xai', 'grok-3-mini-fast'), 'unknown');
  assert.equal(tierClass('openai', 'gpt-4o-mini-search-preview'), 'unknown');
  assert.equal(tierClass('openai', 'gpt-4o-mini-2024-07-18'), 'cheap');
  assert.equal(tierClass('anthropic', 'claude-sonnet-4-20250514'), 'full');
});

test('a price override only tightens a listed model', () => {
  assert.equal(tierClass('xai', 'grok-4', { 'grok-4': { in: 0.003, out: 0.015 } }), 'full');
  assert.notEqual(tierClass('openai', 'gpt-5-nano', { 'gpt-5-nano': { in: -1, out: -1 } }), 'cheap');
  assert.equal(tierClass('openai', 'gpt-4o-mini', { 'gpt-4o-mini': { in: 5, out: 20 } }), 'full');
  assert.equal(tierClass('acme', 'brand-new', { 'brand-new': { in: 0.1, out: 0.2 } }), 'cheap');
  assert.equal(tierClass('acme', 'brand-new', { 'brand-new': { in: 0, out: 0 } }), 'unknown');
});
