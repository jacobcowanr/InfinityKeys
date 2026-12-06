import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PROMPT_BYTES, evaluatePromptCandidate, previewPromptBudget } from '../src/core/prompt-budget.js';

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

test('candidate preview estimates saved tokens and headroom without outputting or mutating prompt text', () => {
  const segments = [chunk('instruction', 'Keep constraints.'), chunk('context', 'Brand Example will launch in eight weeks, not earlier. Branding follows.')];
  const replacements = [{ index: 1, text: 'Brand Example launches in eight weeks, not earlier.', preserve: ['not earlier'] }];
  const args = { segments, replacements, contextWindow: 21, reservedOutput: 2 };
  const original = JSON.stringify(args);
  const report = evaluatePromptCandidate(args);
  assert.ok(report.estimatedTokensSaved > 0);
  assert.equal(report.estimatedOverBudgetBefore, true);
  assert.equal(report.estimatedOverBudgetAfter, false);
  assert.equal(report.flagged, false);
  assert.equal(report.reviewRequired, true);
  assert.equal(report.applied, false);
  assert.equal(JSON.stringify(args), original);
  assert.doesNotMatch(JSON.stringify(report), /Brand Example|not earlier|Keep constraints/);
});

test('candidate flags altered numbers and URLs, reduced preserve-anchor occurrences, and fenced code edits', () => {
  const source = 'secret secret: 12.5% https://example.org/a\n```js\nping()\n```';
  const text = 'secret: 13% https://example.org/b';
  const report = evaluatePromptCandidate({ segments: [chunk('context', source)], replacements: [{ index: 0, text, preserve: ['secret'] }] });
  assert.deepEqual(report.changes, [{
    index: 0, changed: true, anchorsChecked: 1, missingOrReducedAnchors: 1, numbers: { missing: 1, added: 1 },
    urls: { missing: 1, added: 1 }, codeFenceRisk: true
  }]);
  assert.equal(report.flagged, true);
  assert.doesNotMatch(JSON.stringify(report), /secret|example\.org|ping/);
});

test('candidate requires explicit valid replacement slots and never treats non-context roles or attributed context as editable', () => {
  const segments = [chunk('instruction', 'forbidden'), { ...chunk('context', 'meta'), attachment: true }, chunk('context', 'plain')];
  const proposal = { index: 2, text: 'short' };
  for (const replacements of [[{ index: 0, text: 'edit' }], [{ index: 1, text: 'edit' }]]) {
    assert.throws(() => evaluatePromptCandidate({ segments, replacements }), /Only plain context/);
  }
  for (const replacements of [[proposal, proposal], [{ index: 3, text: 'edit' }]]) {
    assert.throws(() => evaluatePromptCandidate({ segments, replacements }), /indexes/);
  }
  assert.throws(() => evaluatePromptCandidate({ segments }), /explicit context replacements/);
  assert.throws(() => evaluatePromptCandidate({
    segments, replacements: [{ ...proposal, preserve: ['candidate-only'] }]
  }), /occur in its source/);
  assert.throws(() => evaluatePromptCandidate({ segments, replacements: [{ ...proposal, text: '🤖'.repeat(MAX_PROMPT_BYTES / 2) }] }), /256 KiB/);
});

test('candidate reports negative savings and makes no guarantees for unflagged semantic reversals', () => {
  const report = evaluatePromptCandidate({
    segments: [chunk('context', 'Do it.')],
    replacements: [{ index: 0, text: 'Do not do the requested thing.' }]
  });
  assert.ok(report.estimatedTokensSaved < 0);
  assert.equal(report.flagged, false);
  assert.equal(report.reviewRequired, true);
  assert.match(report.limitations, /do not verify meaning/);
});
