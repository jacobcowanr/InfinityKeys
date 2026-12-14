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

test('IK scope and stopped-server denials do not accuse the provider key', () => {
  for (const [reason, status, code] of [['infinitykeys_scope', 403, 'scope'], ['infinitykeys_server_stopped', 503, 'server_stopped']]) {
    const result = testPromptFailure({ reason, status });
    assert.equal(result.code, code);
    assert.doesNotMatch(result.message, /provider rejected/);
  }
});
