import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { localDshPath, parseLocalDshPath, planLocalDsh, runLocalDsh } from '../src/core/local-dsh.js';
const name = 'qwen3.5:4b-q4_K_M';
const fixed = 'http://127.0.0.1:11434';
const messages = [{ role: 'user', content: 'Open only the synthetic test fixture.' }];
const tools = [{ name: 'read', input_schema: { type: 'object', properties: { path: { type: 'string' } } } }];
function fixture(calls, { toolName = 'read', available = true } = {}) {
  return async (url, init) => {
    assert.equal(new URL(url).origin, fixed);
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, undefined);
    calls.push(new URL(url).pathname);
    if (url.endsWith('/api/tags')) return Response.json({ models: available ? [{ name, model: name, size: 123, details: { format: 'gguf' } }] : [] });
    const req = JSON.parse(init.body);
    assert.equal(req.model, name);
    if (url.endsWith('/api/show')) return Response.json({ details: { format: 'gguf' }, model_info: { 'general.architecture': 'qwen35', 'general.parameter_count': 5 }, capabilities: ['tools', 'vision'] });
    assert.equal(url, fixed + '/v1/chat/completions');
    assert.equal(req.stream, false);
    assert.equal(req.max_tokens, 1024);
    return Response.json({ model: name, choices: [{ finish_reason: 'tool_calls', message: {
      role: 'assistant', content: null, tool_calls: [{ id: 'tool1', function: { name: toolName, arguments: '{"path":"fixture.txt"}' } }]
    } }] });
  };
}
test('local DSH path round trips and never forwards the client-selected model or attachments', () => {
  const path = localDshPath(name) + '/v1/messages';
  assert.deepEqual(parseLocalDshPath(path), { model: name, countTokens: false });
  assert.equal(parseLocalDshPath(path + '/count_tokens').countTokens, true);
  assert.equal(parseLocalDshPath(path + '/files'), null);
  assert.throws(() => localDshPath('cloud-model:latest'));
  assert.throws(() => planLocalDsh({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'https://example.test/' } }] }] }, name));
  assert.deepEqual(planLocalDsh({ model: 'not-used', messages, stream: true, max_tokens: 999999 }, name), {
    messages, model: name, max_tokens: 1024, reasoning_effort: 'none'
  });
});

test('local DSH checks the installed tag and refuses unknown returned tools', async () => {
  const plan = planLocalDsh({ messages, tools }, name);
  const calls = [];
  const answer = await runLocalDsh(plan, { fetchImpl: fixture(calls) });
  assert.deepEqual(calls, ['/api/tags', '/api/show', '/v1/chat/completions']);
  assert.deepEqual(answer.content[0], { type: 'tool_use', id: 'tool1', name: 'read', input: { path: 'fixture.txt' } });
  const missing = [];
  await assert.rejects(runLocalDsh(plan, { fetchImpl: fixture(missing, { available: false }) }));
  assert.deepEqual(missing, ['/api/tags']);
  await assert.rejects(runLocalDsh(plan, { fetchImpl: fixture([], { toolName: 'not-in-request' }) }), /unknown or invalid/);
});

test('local DSH gateway rejects scoped/browser requests and never calls a configured fallback', async t => {
  const home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  const v = new Vault().init();
  const key = v.getSettings().universalKey;
  const scoped = v.createScopedKey({ label: 'No local DSH' }).key;
  let external = 0;
  const local = [];
  const gw = createGateway({ vault: v, fetchImpl: async () => { external++; return Response.json({}); }, localFetchImpl: fixture(local) });
  const origin = `http://127.0.0.1:${await gw.start(0)}`;
  t.after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const send = (token, headers = {}, overrides = {}, suffix = '') => fetch(origin + localDshPath(name) + '/v1/messages' + suffix,
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': token, ...headers },
      body: JSON.stringify({ model: 'deepseek-v4-pro', messages, tools, max_tokens: 32000, ...overrides }) });
  for (const r of [await send(scoped), await send(key, { Origin: origin })]) {
    assert.equal(r.status, 403); await r.text();
  }
  const secretInPrompt = await send(key, {}, { messages: [{ role: 'user', content: key }] });
  assert.equal(secretInPrompt.status, 400);
  assert.match(await secretInPrompt.text(), /saved credential/);
  const count = await send(key, {}, {}, '/count_tokens');
  assert.equal(count.headers.get('x-infinitykeys-estimate'), 'true');
  assert.ok((await count.json()).input_tokens > 0);
  assert.deepEqual(local, []);
  const r = await send(key, {}, { stream: true });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  assert.match(await r.text(), /"stop_reason":"tool_use"/);
  assert.deepEqual(local, ['/api/tags', '/api/show', '/v1/chat/completions']);
  assert.equal(external, 0);
});
