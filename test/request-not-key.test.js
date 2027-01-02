// Some requests can't work whatever key is used. The key is not to blame, and the client is told so.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import { tempHome, mockServer } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway, classifyFailure } = await import('../src/core/gateway.js');
const good = { body: { model: 'm', choices: [{ message: { role: 'assistant', content: 'ok' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } } };
const vault = new Vault().init(); const open = []; let gw, base;
async function setup(providers) {
  await gw?.stop(); vault.mutate(d => { d.keys = []; d.chain = []; });
  const chain = [];
  for (const [name, answer] of Object.entries(providers)) {
    const s = await mockServer(answer); open.push(s);
    chain.push({ keyId: vault.addKey({ name, provider: 'custom', secret: `fake-${name}-000000000000`, baseUrl: s.url }).id, model: 'm' });
  }
  vault.setChain(chain);
  gw = createGateway({ vault }); base = `http://127.0.0.1:${await gw.start(0)}`;
}
after(async () => { await gw?.stop(); for (const s of open) await s.close(); });
const post = (route, body, headers = {}) => fetch(base + route, { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const chat = (content = 'hi') => ({ model: 'auto', messages: [{ role: 'user', content }] });
const states = () => vault.read().keys.map(k => `${k.name}:${k.status?.state || 'unchecked'}`).join(' ');

test('a request that is too large, or flagged, moves on to the next key and marks none as broken', async () => {
  await setup({ Big: () => ({ status: 413, body: { error: { message: 'Request too large' } } }),
    Flag: (_q, b) => (b.includes('flagme') ? { status: 403, body: { error: { message: 'Your input was flagged by moderation' } } } : good), Good: () => good });
  const before = states();
  assert.equal((await post('/v1/chat/completions', chat('flagme'))).headers.get('x-infinitykeys-key'), 'Good');
  assert.equal(states(), before);
  assert.equal((await post('/v1/chat/completions', chat())).headers.get('x-infinitykeys-key'), 'Flag', 'the next normal prompt still goes to it');
});

test('only a refusal of the text counts as one; a flagged account or a bad key is still a bad key', () => {
  for (const s of [409, 413, 415, 431]) assert.equal(classifyFailure(s), 'request', String(s));
  for (const t of ['Your input was flagged by moderation', 'requires moderation on OpenAI. Your input was flagged for "violence"', 'Blocked by our content policy', 'rejected by the safety system']) assert.equal(classifyFailure(403, t), 'request', t);
  for (const t of ['', 'Invalid API key', 'Your account has been flagged for abuse', 'This API key was flagged and disabled for a content policy violation', 'Organization suspended by moderation']) assert.equal(classifyFailure(403, t), 'auth', t);
  assert.equal(classifyFailure(401, 'flagged'), 'auth');
});

const raw = text => new Promise(done => { let out = ''; const c = net.connect(new URL(base).port, '127.0.0.1', () => c.write(text)); c.on('data', d => { out += d; }); c.on('close', () => done(out)); setTimeout(() => c.destroy(), 500); });
const line = (method, path, extra = '') => `${method} ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${vault.getSettings().universalKey}\r\n${extra}`;

test('a HEAD request with a body, or a method no provider takes, does not count against any key', async () => {
  await setup({ A: () => good, B: () => good });
  const before = states();
  assert.match(await raw(line('HEAD', '/v1/models/x', 'Content-Length: 2\r\n\r\n{}')), /^HTTP\/1\.1 200/);
  const trace = await raw(line('TRACE', '/v1/models/x', '\r\n'));
  assert.match(trace, /^HTTP\/1\.1 405/); assert.match(trace, /^allow: .*POST/im);
  assert.equal(states(), before);
});

test('a malformed request gets 400, not 500, and reaches no provider', async () => {
  let asked = 0;
  await setup({ A: () => { asked++; return good; } });
  assert.match(await raw(line('GET', '//', '\r\n')), /^HTTP\/1\.1 400/);
  const user = content => [{ role: 'user', content }];
  const bodies = {
    '/anthropic/v1/messages': [{ messages: [null] }, { messages: ['hi'] }, { messages: user([null]) }, { messages: [[]] }, { messages: user('hi'), tools: [null] }, { messages: user('hi'), system: [null] }],
    '/v1/chat/completions': [{ messages: [null] }, { messages: [7] }, { messages: user([null]) }],
    '/v1/responses': [{ input: [null] }, { input: user([null]) }, { input: 'hi', tools: [null] }],
    '/gemini/v1beta/models/auto:generateContent': [{ contents: [null] }, { contents: [{ role: 'user', parts: [null] }] }]
  };
  for (const [route, list] of Object.entries(bodies)) for (const b of list) {
    const r = await post(route, { model: 'auto', max_tokens: 5, ...b }); const text = await r.text();
    assert.equal(r.status, 400, `${route} ${JSON.stringify(b)}: ${text}`);
    assert.doesNotMatch(text, /Cannot read|undefined/);
  }
  assert.equal(asked, 0);
});

test('odd but allowed shapes still go through, and no shape at all ends in 500', async () => {
  await setup({ A: () => good });
  for (const [route, b] of [['/v1/embeddings', { input: ['a', 'b'] }], ['/v1/embeddings', { input: [1, 2] }], ['/v1/embeddings', { input: [[1, 2], [3]] }], ['/v1/chat/completions', { messages: [{ role: 'assistant', content: null, tool_calls: [] }, { role: 'user', content: 'x' }] }],
    ['/v1/responses', { input: 'hi' }], ['/anthropic/v1/messages', { max_tokens: 5, system: 's', messages: [{ role: 'user', content: 'x' }] }]]) {
    const r = await post(route, { model: 'auto', ...b }); assert.equal(r.status, 200, `${route} ${JSON.stringify(b)}: ${await r.text()}`);
  }
  const junk = [null, 0, '', 'x', [], {}, [null], [[]], [{}], { type: 'text' }, [{ type: 'text', text: 5 }], [{ type: 'tool_use' }], [{ type: 'tool_result', content: [null] }], [{ type: 'image' }], [{ type: 'image', source: 1 }], [{ type: 'image_url', image_url: null }], [{ functionCall: null }], [{ functionResponse: { response: null } }], true];
  const bad = [];
  for (const [route, where] of [['/anthropic/v1/messages', ['messages', 'system', 'tools', 'tool_choice', 'thinking', 'stop_sequences']], ['/v1/responses', ['input', 'tools', 'tool_choice', 'text', 'reasoning', 'instructions']],
    ['/gemini/v1beta/models/auto:generateContent', ['contents', 'tools', 'systemInstruction', 'generationConfig', 'toolConfig']], ['/v1/chat/completions', ['messages', 'tools', 'n', 'stream_options']]]) for (const key of where) for (const j of junk) {
    for (const value of [j, [{ role: 'user', content: j, parts: j, type: 'message' }], [{ role: 'assistant', content: j, parts: j, tool_calls: j }], [{ type: 'function', function: j, parameters: j, name: 'f', input_schema: j, functionDeclarations: j }]]) {
      const r = await post(route, { model: 'auto', max_tokens: 5, messages: [{ role: 'user', content: 'x' }], [key]: value }); await r.arrayBuffer();
      if (r.status === 500) bad.push(`${route} ${key}=${JSON.stringify(value)}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('a key that stays rate-limited is saved once, not on every request', async t => {
  const limited = () => ({ status: 429, body: { error: { message: 'rate limit' } } });
  await setup({ A: limited, B: limited, C: limited });
  await post('/v1/chat/completions', chat()); assert.match(states(), /A:rate_limited B:rate_limited C:rate_limited/);
  const real = fs.renameSync; let writes = 0;
  t.after(() => { fs.renameSync = real; syncBuiltinESMExports(); });
  fs.renameSync = (a, b) => { if (String(b).endsWith('vault.enc')) writes++; return real(a, b); }; syncBuiltinESMExports();
  for (let i = 0; i < 3; i++) await post('/v1/chat/completions', chat());
  assert.equal(writes, 0);
  const id = vault.read().keys[0].id;
  vault.setStatus(id, { state: 'valid', checkedAt: new Date().toISOString(), message: '' }); writes = 0;
  await post('/v1/chat/completions', chat());
  assert.equal(writes, 1, 'a change is saved'); assert.match(states(), /A:rate_limited/);
});
