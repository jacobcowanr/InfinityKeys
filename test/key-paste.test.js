import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeKeyPaste } from '../src/core/importer.js';

const generic = 'sk-' + 'q7'.repeat(23);
test('pasted key detection uses explicit provider labels and ignores ambiguous bare keys', () => {
  assert.equal(normalizeKeyPaste(generic).provider, null);
  for (const label of ['OPENCODE_API_KEY', 'OPENCODE_ZEN_API_KEY']) {
    const n = normalizeKeyPaste(`export ${label}="${generic}"`);
    assert.equal(n.value, generic);
    assert.equal(n.provider, 'opencode');
  }
  assert.equal(normalizeKeyPaste(`$env:NOUS_API_KEY="${generic}"`).provider, 'nous');
  assert.equal(normalizeKeyPaste(`OPENCODE_GO_API_KEY=${generic}`).provider, null);
  assert.equal(normalizeKeyPaste(`SERVICE_API_KEY=${generic}`).provider, null);
  assert.equal(normalizeKeyPaste('OPENCODE_API_KEY=your_api_key_here').provider, null);
});

test('a strong secret shape overrides a misleading pasted label', () => {
  const n = normalizeKeyPaste('OPENCODE_API_KEY=sk-or-v1-' + '7'.repeat(45));
  assert.equal(n.fromLabel, 'opencode');
  assert.equal(n.fromShape, 'openrouter');
  assert.equal(n.provider, 'openrouter');
});
