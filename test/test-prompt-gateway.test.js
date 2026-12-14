import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome, mockServer } from './helpers.js';

test('the explicit gateway test only tries the selected validated key, even on failure', async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway, readGatewayLog } = await import('../src/core/gateway.js');
  let failureStatus = 429, failureMessage = 'rate limited';
  const bad = await mockServer(() => ({ status: failureStatus, headers: { 'retry-after': '30' }, body: { error: { message: failureMessage } } }));
  let zeroUsage = false, emptyReply = false;
  const good = await mockServer((_req, body) => JSON.parse(body || '{}').stream ? {
    headers: { 'content-type': 'text/event-stream' }, stream: ['data: {"model":"mock-model","choices":[{"delta":{"content":"ready"},"finish_reason":null}]}\n\n', 'data: [DONE]\n\n']
  } : { body: { model: 'mock-model', choices: [{ message: { content: emptyReply ? '' : 'ready' } }], ...(zeroUsage ? { usage: { prompt_tokens: 1, completion_tokens: 0 } } : {}) } });
  const vault = new Vault().init();
  const a = vault.addKey({ name: 'first', provider: 'custom', secret: 'fixture-first-key', baseUrl: bad.url });
  const b = vault.addKey({ name: 'second', provider: 'custom', secret: 'fixture-second-key', baseUrl: good.url });
  vault.setStatus(a.id, { state: 'valid' }); vault.setStatus(b.id, { state: 'valid' });
  vault.setChain([{ keyId: a.id }, { keyId: b.id }]);
  const gateway = createGateway({ vault });
  try {
    await gateway.start(0);
    const forged = await fetch(`http://127.0.0.1:${gateway.port}/infinitykeys/test-prompt`, {
      method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json', 'x-infinitykeys-test-ticket': 'invalid' }, body: '{}'
    });
    assert.equal(forged.status, 403);
    assert.equal(bad.seen.length, 0); assert.equal(good.seen.length, 0);
    const result = await gateway.testPrompt(a.id, 'mock-model');
    assert.equal(result.status, 429); assert.equal(result.retryAfter, '30');
    assert.equal(bad.seen.length, 1); assert.equal(good.seen.length, 0);
    assert.ok(readGatewayLog(10).some(e => e.type === 'test_prompt_failed'));
    assert.ok(!JSON.stringify(readGatewayLog(10)).includes('Reply with the single word'));
    vault.updateSettings({ cache: { enabled: true, ttlSeconds: 3600, maxMb: 10 } });
    const success = await gateway.testPrompt(b.id, 'mock-model');
    assert.equal(success.reply, 'ready'); assert.equal(success.attempts, 1);
    const beforeCache = good.seen.length;
    await gateway.testPrompt(b.id, 'mock-model');
    assert.equal(good.seen.length, beforeCache + 1, 'even repeated tests bypass an enabled cache');
    assert.ok(readGatewayLog(10).some(e => e.type === 'test_prompt'));
    const session = gateway.prepareClient('opencode', b.id, 'mock-model');
    assert.equal(gateway.clientStatus(session.id).connected, false);
    const response = await fetch(session.baseUrl + '/v1/chat/completions', { method: 'POST',
      headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'fixture' }] }) });
    assert.equal(response.status, 200);
    const reply = await response.json();
    assert.equal(reply.usage, undefined);
    assert.equal(gateway.clientStatus(session.id).connected, true, 'a non-streaming reply without usage confirms the connection');
    assert.equal(gateway.clientStatus('unknown').connected, false);
    zeroUsage = true;
    const zeroSession = gateway.prepareClient('opencode', b.id, 'zero-usage-model');
    const zeroResponse = await fetch(zeroSession.baseUrl + '/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'zero-usage-model', messages: [] }) });
    assert.equal((await zeroResponse.json()).usage.completion_tokens, 0);
    assert.equal(gateway.clientStatus(zeroSession.id).connected, true, 'visible output confirms independently of zero token counts');
    zeroUsage = false;
    emptyReply = true;
    const emptySession = gateway.prepareClient('opencode', b.id, 'empty-model');
    const emptyResponse = await fetch(emptySession.baseUrl + '/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'empty-model', messages: [] }) });
    await emptyResponse.text();
    assert.equal(gateway.clientStatus(emptySession.id).connected, false, 'an empty response does not confirm solely because token usage was estimated');
    emptyReply = false;


    const streaming = gateway.prepareClient('hermes', b.id, 'mock-model');
    const streamed = await fetch(streaming.baseUrl + '/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'mock-model', stream: true, messages: [] }) });
    const reader = streamed.body.getReader(); await reader.read(); await reader.cancel();
    assert.equal(gateway.clientStatus(streaming.id).connected, true, 'streaming output confirms a client even if it closes after its reply');

    assert.equal(bad.seen.length, 1);
    const beforeInvalid = bad.seen.length;
    assert.equal((await gateway.testPrompt(a.id, 'ik:free')).modelUnavailable, true);
    assert.equal(bad.seen.length, beforeInvalid);
    for (const status of [401, 403, 402, 404]) {
      failureStatus = status; failureMessage = status === 404 ? 'model not found' : 'fixture';
      const failed = await gateway.testPrompt(a.id, 'mock-model');
      assert.equal(failed.status, status);
    }
    const { recordUsage } = await import('../src/core/usage.js');
    recordUsage({ keyId: a.id, provider: 'custom', cost: 2, ok: true, tokensIn: 1, tokensOut: 1 });
    vault.updateSettings({ caps: { dailyUsd: 1, monthlyUsd: 0, warnAtPct: 80, action: 'block', perKey: {} } });
    const beforeCap = bad.seen.length;
    assert.equal((await gateway.testPrompt(a.id, 'mock-model')).reason, 'infinitykeys_cap');
    assert.equal(bad.seen.length, beforeCap);
    vault.updateSettings({ caps: { dailyUsd: 0, monthlyUsd: 0, action: 'block', perKey: {} } });
    const { testPromptFailure } = await import('../src/core/test-prompt-result.js');
    vault.updateSettings({ caps: { dailyUsd: 0, monthlyUsd: 0, action: 'block', perKey: { [a.id]: { dailyUsd: 1 } } } });
    const beforeKeyCap = bad.seen.length;
    const keyCapped = await gateway.testPrompt(a.id, 'mock-model');
    assert.equal(keyCapped.reason, 'infinitykeys_scope');
    assert.equal(testPromptFailure(keyCapped).code, 'scope');
    assert.equal(bad.seen.length, beforeKeyCap, 'a capped key is rejected locally without an upstream attempt');
    vault.updateSettings({ caps: { dailyUsd: 0, monthlyUsd: 0, action: 'block', perKey: {} } });

    await gateway.stop();
    const restarted = createGateway({ vault });
    try {
      await restarted.start(0);
      assert.ok(restarted.listClientConnections().some(c => c.id === streaming.id));
      restarted.revokeClient(streaming.id);
      assert.ok(!restarted.listClientConnections().some(c => c.id === streaming.id));
      const revokedUrl = new URL(streaming.baseUrl); revokedUrl.port = String(restarted.port);
      const revoked = await fetch(revokedUrl.href + '/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(revoked.status, 403, 'persisted setup can be revoked after restart');

      const restoredUrl = new URL(session.baseUrl); restoredUrl.port = String(restarted.port);
      const restored = await fetch(restoredUrl.href + '/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', messages: [] }) });
      assert.equal(restored.status, 200, 'saved client connection survives a gateway restart');
      await restored.text();
    } finally { await restarted.stop(); }

  } finally { await gateway.stop(); await bad.close(); await good.close(); }
});
