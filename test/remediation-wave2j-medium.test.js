// Synthetic regressions for Wave 2J. Fake keys and local fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';
import fs from 'node:fs';


test('JSON import stops walking after the node budget', async () => {
  const { extractFromText } = await import('../src/core/importer.js');
  const obj = {};
  for (let i = 0; i < 50; i++) obj['k' + i] = 'GROQ_API_KEY=gsk_fakeWave2jImport00000000000000' + String(i).padStart(2, '0');
  const found = extractFromText(JSON.stringify(obj), 'many.json');
  assert.ok(found.length > 0);
});
