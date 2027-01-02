// Synthetic regressions for Wave 2L. Fake keys and local fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatToResponsesStream } from '../src/core/responses.js';
import { SseUsage } from '../src/core/usage.js';

test('Responses stream translation fails closed when the buffer exceeds 1 MiB', () => {
  const s = new ChatToResponsesStream('m');
  const out = s.feed('x'.repeat(1024 * 1024 + 8));
  assert.match(out, /exceeded the size limit/);
});

test('SSE usage parser drops an unbounded leftover line', () => {
  const u = new SseUsage();
  u.feed(Buffer.from('x'.repeat(1024 * 1024 + 50)));
  assert.ok(u.buf.length <= 1024);
});
