import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IMAGE_LABELS_MAX_BYTES, imageLabelsFormat, validateImageLabelsInput, validImageLabelsResult,
  recognizeLocalImageLabels } from '../src/core/local-image-labels.js';

const png = readFileSync(new URL('./fixtures/screenshot.png', import.meta.url));
const valid = labels => validImageLabelsResult({ width: 1200, height: 420, labels });
const item = (label, score = 0.8) => ({ label, score });

test('image labels allow only bounded PNG and JPEG raster signatures', () => {
  assert.equal(imageLabelsFormat(' Image/PNG '), 'png');
  assert.equal(imageLabelsFormat('image/jpeg'), 'jpeg');
  for (const mime of ['image/svg+xml', 'image/gif', 'text/uri-list', 'image/png; external=true', 'constructor'])
    assert.equal(imageLabelsFormat(mime), null);
  assert.equal(validateImageLabelsInput(png, 'png'), true);
  assert.equal(validateImageLabelsInput(png, 'jpeg'), false);
  assert.equal(validateImageLabelsInput(Buffer.from('https://example.test/a.png'), 'png'), false);
  assert.equal(validateImageLabelsInput(Buffer.alloc(IMAGE_LABELS_MAX_BYTES + 1), 'png'), false);
});

test('image labels validate dimensions, concise identifiers and descending finite scores', () => {
  assert.equal(valid([]), true);
  assert.equal(valid([item('document'), item('printed_page', 0.15)]), true);
  for (const labels of [[item('')], [item(' ')], [item('bad\nlabel')], [item('bad\u202Elabel')], [item('é'.repeat(65))],
    [item('invalid', Infinity)], [item('invalid', 1.01)], [item('invalid', 0.149)], [item('low', 0.5), item('high')],
    [item('duplicate'), item('duplicate')], Array.from({ length: 9 }, (_, i) => item(String(i)))])
    assert.equal(valid(labels), false);
  assert.equal(validImageLabelsResult({ width: 4096, height: 4096, labels: [] }), false);
  assert.equal(validImageLabelsResult({ width: 1600, height: 900, labels: 'document' }), false);
});

test('a canceled image labeling request never starts the native helper', { skip: process.platform !== 'darwin' }, async () => {
  const c = new AbortController();
  c.abort();
  await assert.rejects(recognizeLocalImageLabels(png, { format: 'png', signal: c.signal }), { name: 'AbortError' });
});
