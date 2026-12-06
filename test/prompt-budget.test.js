import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PROMPT_BYTES, previewPromptBudget } from '../src/core/prompt-budget.js';

const chunk = (role, text) => ({ role, text });

test('estimates plain text and reserved output; never echoes supplied text', () => {
  const report = previewPromptBudget({
    segments: [chunk('instruction', 'private instruction'), chunk('request', '🤖')],
    contextWindow: 10, reservedOutput: 5
  });
  assert.equal(report.estimatedInputTokens, 6);
  assert.equal(report.byRole.request.estimatedTokens, 1);
  assert.equal(report.estimatedTokensRemaining, -1);
  assert.equal(report.estimatedOverBudget, true);
  assert.deepEqual(report.compression, { mode: 'none' });
  assert.ok(!JSON.stringify(report).includes('private instruction'));
});

test('compression is opt-in and previews only adjacent exact context duplicates', () => {
  const segments = [
    chunk('context', '1234'), chunk('context', '1234'), chunk('context', '1234 '),
    chunk('instruction', '1234'), chunk('instruction', '1234'),
    chunk('context', '1234'), chunk('request', '1234'), chunk('context', '1234')
  ];
  const original = JSON.stringify(segments);
  const report = previewPromptBudget({ segments, compression: 'adjacent-context-duplicates', contextWindow: 8 });
  assert.equal(report.estimatedInputTokens, 9);
  assert.equal(report.compression.duplicateSegments, 1);
  assert.equal(report.compression.estimatedTokensSaved, 1);
  assert.equal(report.compression.estimatedInputTokensAfter, 8);
  assert.equal(report.compression.estimatedOverBudget, false);
  assert.equal(report.applied, false);
  assert.equal(JSON.stringify(segments), original);
});

test('rejects excess UTF-8 input, including aggregate overflow and invalid roles', () => {
  assert.throws(() => previewPromptBudget({ segments: [chunk('context', '🤖'.repeat(MAX_PROMPT_BYTES / 2))] }), /256 KiB/);
  assert.throws(() => previewPromptBudget({ segments: [
    chunk('context', 'x'.repeat(MAX_PROMPT_BYTES)), chunk('context', 'y')
  ] }), /256 KiB/);
  assert.throws(() => previewPromptBudget({ segments: [chunk('invalid', 'x')] }), /supported role/);
});
