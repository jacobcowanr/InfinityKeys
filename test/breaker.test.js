// Provider circuit breaker and per-model lockout. Fake keys and a fake provider only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';
import { createResilience, modelUnavailable, circuitId, BREAKER, MODEL_LOCK_MS } from '../src/core/breaker.js';

test('a model refusal is told apart from other errors', () => {
  for (const [status, text] of [
    [404, '{"error":{"message":"The model `gpt-9` does not exist or you do not have access to it.","code":"model_not_found"}}'],
    [400, '{"error":{"message":"model llama-2 has been decommissioned"}}'],
    [400, 'unknown model'], [400, 'Invalid model: foo'], [422, 'model is not supported for this endpoint'],
    [403, '{"error":"You do not have access to the model claude-opus-x"}'], [404, 'no such model']
  ]) assert.ok(modelUnavailable(status, text), `${status} ${text}`);
  for (const [status, text] of [
    [400, 'messages: at least one message is required'], [401, 'invalid model'], [500, 'model not found'],
    [403, 'invalid api key'], [404, 'Not Found'], [429, 'Rate limit reached for model gpt-4o']
  ]) assert.ok(!modelUnavailable(status, text), `${status} ${text}`);
});

test('circuits are per provider and per address', () => {
  assert.equal(circuitId({ provider: 'groq' }), 'groq|');
  assert.equal(circuitId({ provider: 'ollama', baseUrl: 'http://10.0.0.5:11434/v1' }), 'ollama|http://10.0.0.5:11434');
  assert.notEqual(circuitId({ provider: 'ollama', baseUrl: 'http://10.0.0.5:11434/v1' }), circuitId({ provider: 'ollama', baseUrl: 'http://10.0.0.6:11434/v1' }));
  assert.equal(circuitId({ provider: 'custom', baseUrl: 'not a url' }), 'custom|not a url');
});

test('the breaker opens after repeated failures, tests with one trial, doubles, and closes on success', () => {
  let t = 0; const r = createResilience({ now: () => t });
  const k1 = { id: 'k1', provider: 'groq' }; const k2 = { id: 'k2', provider: 'groq' }; const other = { id: 'm', provider: 'mistral' };
  assert.equal(r.failure(k1).opened, false); assert.equal(r.failure(k2).opened, false);
  assert.equal(r.isOpen(k1), false, 'two failures are not enough');
  const o = r.failure(k1);
  assert.deepEqual(o, { opened: true, seconds: BREAKER.openMs / 1000, provider: 'groq' });
  assert.ok(r.isOpen(k1) && r.isOpen(k2), 'every key of the provider steps back'); assert.equal(r.isOpen(other), false);
  t += BREAKER.openMs;
  assert.equal(r.isOpen(k2), false, 'pause over: on trial');
  assert.equal(r.snapshot().circuits[0].state, 'half');
  assert.equal(r.failure(k2).seconds, (BREAKER.openMs * 2) / 1000, 'a failed trial doubles the pause');
  assert.ok(r.isOpen(k1));
  for (let i = 0; i < 6; i++) { t += BREAKER.maxOpenMs; r.isOpen(k1); r.failure(k1); }
  assert.equal(r.snapshot().circuits[0].secondsLeft, BREAKER.maxOpenMs / 1000, 'capped');
  t += BREAKER.maxOpenMs; r.isOpen(k1);
  r.success(k1, 'm');
  assert.equal(r.isOpen(k2), false); assert.deepEqual(r.snapshot().circuits, [], 'closed circuits are not listed');
  // Failures spread wider than the window don't add up.
  r.failure(k1); t += BREAKER.windowMs; r.failure(k1); t += BREAKER.windowMs; r.failure(k1);
  assert.equal(r.isOpen(k1), false);
});

test('a model lockout covers one key + model, expires, clears on success, and can be reset', () => {
  let t = 0; const r = createResilience({ now: () => t });
  const k = { id: 'k', name: 'KEY', provider: 'openai' };
  assert.equal(r.lockModel(k, '', 404), null, 'no model, nothing to lock');
  r.lockModel(k, 'GPT-9', 404);
  assert.ok(r.isLocked(k, 'gpt-9')); assert.equal(r.isLocked(k, 'gpt-4o'), false); assert.equal(r.isLocked({ id: 'k2' }, 'gpt-9'), false);
  assert.deepEqual(r.snapshot().lockouts.map(l => [l.keyName, l.model, l.status, l.secondsLeft]), [['KEY', 'GPT-9', 404, MODEL_LOCK_MS / 1000]]);
  t += MODEL_LOCK_MS; assert.equal(r.isLocked(k, 'gpt-9'), false, 'expired');
  r.lockModel(k, 'gpt-9', 404); r.success(k, 'gpt-9'); assert.equal(r.isLocked(k, 'gpt-9'), false, 'a success clears it');
  r.lockModel(k, 'gpt-9', 404); r.reset({ keyId: 'k', model: 'GPT-9' }); assert.equal(r.isLocked(k, 'gpt-9'), false);
  r.lockModel(k, 'a', 404); r.failure(k); r.failure(k); r.failure(k);
  r.reset(); assert.deepEqual(r.snapshot(), { circuits: [], lockouts: [] });
});

// ---- Through the gateway ----

let home, v, gw, base, mock, seen = [], reply = {}, clock = 1_000_000, ids = {};
const ok = (res, model) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'x', model, choices: [{ message: { role: 'assistant', content: 'ok' } }] })); };

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  mock = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
    const body = b ? JSON.parse(b) : {}; const who = q.url.split('/')[1]; seen.push(`${who}:${body.model}`);
    const f = reply[who]; if (f) return f(res, body); ok(res, body.model);
  }); });
  const port = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  v = new Vault().init();
  for (const [name, provider] of [['a1', 'openai'], ['a2', 'openai'], ['b', 'mistral']]) {
    ids[name] = v.addKey({ name, provider, secret: `test-fake-${name}-000000000000000000`, baseUrl: `http://127.0.0.1:${port}/${name}/v1` }).id;
  }
  const { createGateway } = await import('../src/core/gateway.js');
  gw = createGateway({ vault: v, now: () => clock });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); mock.closeAllConnections(); mock.close(); fs.rmSync(home, { recursive: true, force: true }); });

const chat = async (model = 'auto') => {
  const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${v.getSettings().universalKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] }) });
  await r.text(); return r;
};
const fresh = () => { gw.resetResilience(); clock += 3_600_000; seen = []; reply = {}; for (const id of Object.values(ids)) v.setStatus(id, { state: 'valid' }); };
const down = (res) => { res.writeHead(503, { 'content-type': 'application/json' }); res.end('{"error":{"message":"overloaded"}}'); };

test('gateway: a failing provider is paused for all its keys, then tried again', async () => {
  fresh();
  v.setChain([{ keyId: ids.a1, model: 'm1' }, { keyId: ids.a2, model: 'm2' }, { keyId: ids.b, model: 'mb' }]);
  reply.a1 = down; reply.a2 = down;
  assert.equal((await chat()).status, 200);
  assert.deepEqual(seen, ['a1:m1', 'a2:m2', 'b:mb'], 'two failures: not paused yet');
  clock += 20_000; seen = [];   // the per-key cooldown (15 s) is over, the breaker window (60 s) is not
  await chat();
  assert.deepEqual(seen, ['a1:m1', 'a2:m2', 'b:mb'], 'third failure opens the circuit');
  assert.deepEqual(gw.resilience().circuits.map(c => [c.provider, c.state]), [['openai', 'open']]);
  assert.ok((await (await fetch(`${base}/infinitykeys/stats`, { headers: { authorization: `Bearer ${v.getSettings().universalKey}` } })).json()).circuits.length);
  clock += 20_000; seen = [];
  await chat();
  assert.deepEqual(seen, ['b:mb'], 'paused provider: its keys go last, so the healthy one answers first');
  clock += 20_000; seen = []; reply = {};
  await chat();
  assert.deepEqual(seen, ['a1:m1'], 'pause over: a trial request goes through and closes the circuit');
  assert.deepEqual(gw.resilience().circuits, []);
});

test('gateway: a model refusal locks out that key + model only, and never marks the key invalid', async () => {
  fresh();
  v.setChain([{ keyId: ids.a1, model: '' }, { keyId: ids.b, model: 'mb' }]);   // a1 gets the model the client asks for
  reply.a1 = (res, body) => {
    if (body.model !== 'gone-model') return ok(res, body.model);
    res.writeHead(403, { 'content-type': 'application/json' }); res.end('{"error":{"message":"You do not have access to the model gone-model"}}');
  };
  assert.equal((await chat('gone-model')).status, 200);
  assert.deepEqual(seen, ['a1:gone-model', 'b:mb']);
  assert.equal(v.read().keys.find(k => k.id === ids.a1).status.state, 'valid', 'a 403 about the model is not a bad key');
  assert.deepEqual(gw.resilience().lockouts.map(l => [l.keyName, l.model, l.status]), [['a1', 'gone-model', 403]]);
  seen = [];
  await chat('gone-model');
  assert.deepEqual(seen, ['b:mb'], 'locked key + model goes last');
  seen = [];
  await chat('other-model');
  assert.equal(seen[0], 'a1:other-model', 'the same key with another model is untouched');
  const log = (await import('../src/core/gateway.js')).readGatewayLog(50);
  assert.ok(log.some(e => e.type === 'model_locked' && e.model === 'gone-model'));
  assert.ok(log.some(e => e.type === 'circuit_open' && e.provider === 'openai'));
});
