import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkClientConnection } from '../src/core/connection-check.js';

const gateway = { port: 19287, running: true };
const settings = { universalKey: 'ik-fixture-not-a-real-secret', gatewayPort: 8790 };
const key = { id: 'fixture', provider: 'groq', status: { state: 'valid' } };
const data = { settings, keys: [key], chain: [{ keyId: key.id }] };
const models = () => Response.json({ data: [{ id: 'auto' }] });

test('local check uses the actual listener, reads only the authenticated models endpoint, and emits no secrets', async () => {
  const result = await checkClientConnection({ gateway, data, fetchImpl: async (url, request) => {
    assert.equal(url, 'http://127.0.0.1:19287/v1/models');
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers.Authorization, 'Bearer ' + settings.universalKey);
    assert.equal(request.method, undefined, 'only an HTTP GET');
    assert.equal(request.body, undefined, 'no prompt or provider request');
    return models();
  } });
  assert.deepEqual(result, { status: 'ready' });
});

test('the local check distinguishes stopped, port collision, key rejection, missing model, and chain issues', async () => {
  const noNetwork = () => assert.fail('must not fetch without a running local gateway');
  for (const portBusy of [false, true]) {
    assert.deepEqual(await checkClientConnection({ data, portBusy, fetchImpl: noNetwork }), { status: portBusy ? 'port_in_use' : 'stopped' });
  }
  for (const [fetchImpl, status] of [
    [async () => new Response(null, { status: 401 }), 'key_rejected'],
    [async () => new Response(null, { status: 500 }), 'unreachable'],
    [async () => { throw new Error('internal detail'); }, 'unreachable'],
    [async () => Response.json({ data: [{ id: 'other-model' }] }), 'model_missing'],
  ]) assert.deepEqual(await checkClientConnection({ gateway, data, fetchImpl }), { status });
  const status = next => checkClientConnection({ gateway, data: next, fetchImpl: async () => models() });
  assert.deepEqual(await status({ ...data, chain: [] }), { status: 'no_targets' });
  assert.deepEqual(await status({ ...data, keys: [{ ...key, lifecycle: 'revoked' }] }), { status: 'no_targets' });
  assert.deepEqual(await status({ ...data, keys: [{ ...key, status: { state: 'unchecked' } }] }), { status: 'none_verified' });
});
