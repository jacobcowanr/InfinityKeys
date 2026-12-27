// The Vault's Response Performance section: it never guesses a model, never fills in a figure and says every state in words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { costLine, durationText, figures, modelChoices, pickModel, pickSource, reliabilityText, responsePerformance, speedText, spread, testStatus } from '../src/renderer/response-performance.js';
import { translate } from '../src/renderer/i18n.js';

const m = (p50, n = 3, p95 = null) => ({ n, p50, p95 });
const summary = (over = {}) => ({ attempts: 4, ok: 3, reliability: 0.75, lastAt: 1000, stale: false, ttft: m(420), total: m(1840), speed: m(62.4), ...over });
const data = (over = {}) => ({ models: [{ model: 'new', passive: summary(), benchmark: null, lastAt: 1000 }, { model: 'old', passive: summary(), benchmark: null, lastAt: 1 }],
  routed: ['set'], known: ['new', 'old', 'set', 'default'], testable: true, tests: [], ...over });
const esc = (s) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const draw = (p) => responsePerformance(p, { esc, tr: s => s, when: () => 'today' });

test('figures are worded plainly and missing ones stay missing', () => {
  assert.deepEqual([0, 12.4, 999.4, 999.6, 1840, 12345].map(durationText), ['0 ms', '12 ms', '999 ms', '1.00 s', '1.84 s', '12.3 s']);
  for (const bad of [null, undefined, NaN, Infinity, -1, '5']) assert.equal(durationText(bad), '–');
  assert.equal(speedText(8.25), '8.3 tokens/s'); assert.equal(speedText(62.4), '62 tokens/s'); assert.equal(speedText(0), '–');
  assert.deepEqual([1, 0.999, 0.001, 0, null].map(reliabilityText), ['100%', '99%', '1%', '0%', '–']);
  assert.deepEqual(figures(null).map(f => [f.value, f.note]), Array(4).fill(['–', 'Not measured']));
  const part = figures(summary({ ttft: m(null, 0), speed: m(null, 0) }));
  assert.deepEqual(part.map(f => f.value), ['–', '–', '1.84 s', '75%']);
  assert.equal(part[3].note, '3 of 4 worked');
  assert.equal(figures(summary({ attempts: 0, ok: 0, reliability: null }))[3].value, '–', 'only cancelled requests: no reliability');
});

test('the model shown is yours, the newest seen, or one you set. A provider default is never chosen for you', () => {
  assert.equal(pickModel(data(), 'old'), 'old');
  assert.equal(pickModel(data(), 'gone'), 'new');
  assert.equal(pickModel(data({ models: [] })), 'set');
  const fresh = data({ models: [], routed: [], known: ['default'] });
  assert.equal(pickModel(fresh), ''); assert.deepEqual(modelChoices(fresh), ['default']);
  assert.match(draw({ data: fresh }), /<option value="" selected>Choose a model/);
  assert.match(draw({ data: fresh }), /data-act="rpTest" disabled/);
  assert.equal(pickModel(null), '');
});

test('normal requests and speed tests are shown apart, the newer one first', () => {
  const row = { passive: summary({ lastAt: 5 }), benchmark: summary({ lastAt: 9 }) };
  assert.equal(pickSource(row), 'benchmark'); assert.equal(pickSource(row, 'passive'), 'passive');
  assert.equal(pickSource({ passive: summary(), benchmark: null }, 'benchmark'), 'passive'); assert.equal(pickSource(undefined), '');
});

test('p95 shows only when the samples support it', () => {
  assert.deepEqual(spread(summary()), []);
  assert.deepEqual(spread(summary({ total: m(1000, 20, 4000) })).map(r => [r.id, r.p50, r.p95]), [['total', '1.00 s', '4.00 s']]);
});

test('every test state has its own words, in English and Spanish', () => {
  const es = s => translate('es', s);
  const runs = [['running', '', 1], ['completed', '', 3], ['partial', 'timeout', 1], ['partial', '', 3], ['cancelled', '', 1], ['rate_limited', 'rate_limited', 0], ['failed', 'error', 0], ['unavailable', 'gateway_stopped', 0]];
  const seen = new Set();
  for (const [state, reason, done] of runs) {
    const d = data({ tests: [{ model: 'new', state, reason, done, total: 3 }] });
    const s = testStatus(d, 'new');
    assert.equal(s.state, state); assert.ok(s.text.length > 8 && !/[{}]/.test(s.text), s.text); assert.equal(s.busy, state === 'running');
    assert.notEqual(testStatus(d, 'new', {}, es).text, s.text, `${state} has Spanish text`);
    assert.ok(draw({ data: d }).includes(s.text)); seen.add(s.text);
    assert.equal(testStatus(d, 'old').state, 'idle', 'a run belongs to its own model');
  }
  assert.equal(seen.size, runs.length);
  assert.equal(testStatus(data(), 'new', { reviewing: true }).state, 'reviewing');
  assert.equal(testStatus(data({ testable: false }), 'new').state, 'unavailable');
});

test('costs are only given when the price is known', () => {
  assert.equal(costLine({ priceKind: 'paid', maxUsd: 0.00078 }), 'This test may cost up to $0.00078.');
  for (const priceKind of ['free', 'allowance', 'unknown']) assert.doesNotMatch(costLine({ priceKind, maxUsd: null }), /\$/);
  assert.match(costLine({ priceKind: 'unknown' }), /unknown.*may charge/i);
});

test('model names are escaped and stale figures are marked in words', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = draw({ data: data({ models: [{ model: evil, passive: summary({ stale: true }), benchmark: null, lastAt: 1 }], routed: [], known: [evil] }) });
  assert.ok(!html.includes('<img')); assert.match(html, /Out of date/);
  assert.match(draw({ data: null }), /Loading/); assert.match(draw({ data: null, error: true }), /Could not load/);
});
