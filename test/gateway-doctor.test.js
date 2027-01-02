import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { gatewayDoctor } from '../src/core/gateway-doctor.js';

test('doctor probes loopback only, summarizes chain state, and never returns private labels or credentials', async t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const snapshot = {
    settings: { gatewayPort: 8877 },
    keys: [
      { id: 'private-id', name: 'private-label', provider: 'openai', secret: 'private-fixture-secret', status: { state: 'valid' } },
      { id: 'other', provider: 'openai', status: { state: 'no_credits' } },
      { id: 'waiting', provider: 'openai' }
    ],
    chain: [{ keyId: 'private-id' }, { keyId: 'other' }, { keyId: 'waiting' }, { keyId: 'missing' }]
  };
  const seen = [];
  const result = await gatewayDoctor({ read: () => snapshot }, { fetchImpl: async (url, init) => {
    seen.push(url);
    assert.equal(init.headers, undefined);
    assert.equal(init.redirect, 'manual');
    return Response.json({ ok: true, data: 'raw details are not returned' });
  } });
  assert.deepEqual(seen, ['http://127.0.0.1:8877/health']);
  assert.deepEqual(result.chain, { total: 4, valid: 1, unchecked: 1, limited: 1, unusable: 1 });
  assert.equal(result.gateway, 'responding');
  assert.match(result.next, /verified target/);
  assert.doesNotMatch(JSON.stringify(result), /private|raw details|openai|8877/);
  const down = await gatewayDoctor({ read: () => snapshot }, { fetchImpl: async () => { throw Error('private error'); } });
  assert.equal(down.gateway, 'unreachable');
  assert.doesNotMatch(JSON.stringify(down), /private/);
});
