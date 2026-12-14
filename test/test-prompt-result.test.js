import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testPromptFailure } from '../src/core/test-prompt-result.js';

test('test prompt failures give safe fixes for each supported condition', () => {
  for (const [input, code] of [
    [{ locked: true }, 'locked'], [{ sealed: true }, 'locked'],
    [{ gatewayStatus: 'stopped' }, 'stopped'], [{ gatewayStatus: 'port_in_use' }, 'port_in_use'],
    [{ gatewayStatus: 'unreachable' }, 'unreachable'], [{ status: 401 }, 'key_rejected'],
    [{ status: 403 }, 'key_rejected'], [{ status: 402 }, 'no_credits'],
    [{ status: 429 }, 'rate_limited'], [{ modelUnavailable: true }, 'model_unavailable'],
    [{ status: 500 }, 'error']
  ]) assert.equal(testPromptFailure(input).code, code);
  assert.equal(testPromptFailure({ status: 403, modelUnavailable: true }).code, 'model_unavailable');
  assert.match(testPromptFailure({ status: 429, retryAfter: '30' }).message, /30 seconds/);
  assert.doesNotMatch(testPromptFailure({ status: 429, retryAfter: 'secret input' }).message, /secret input/);
});
