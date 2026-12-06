// Anthropic <-> OpenAI translation on the /anthropic route. Fake keys and a fake OpenAI-style provider only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';
import { anthropicToOpenAIRequest, openAIToAnthropicResponse, openAIErrorToAnthropic, OpenAIToAnthropicStream, anthropicMessageToSse } from '../src/core/translate.js';

/** Parse Anthropic SSE text into [{ event, data }]. */
const events = (text) => text.split('\n\n').filter(Boolean).map(e => {
  const ev = e.match(/^event: (.+)$/m)?.[1]; const data = e.match(/^data: (.+)$/m)?.[1];
  return { event: ev, data: JSON.parse(data) };
});
/** Rebuild the message an Anthropic client would assemble from the events. */
function assemble(evs) {
  const blocks = []; let stop = null; let usage = null; let model = null;
  for (const { event, data } of evs) {
    assert.equal(event, data.type, 'event name matches its type');
    if (event === 'message_start') model = data.message.model;
    if (event === 'content_block_start') blocks[data.index] = { ...data.content_block, json: '' };
    if (event === 'content_block_delta') {
      if (data.delta.type === 'text_delta') blocks[data.index].text += data.delta.text;
      else blocks[data.index].json += data.delta.partial_json;
    }
    if (event === 'message_delta') { stop = data.delta.stop_reason; usage = data.usage; }
  }
  for (const b of blocks) if (b.type === 'tool_use') { b.input = JSON.parse(b.json || '{}'); }
  return { model, blocks: blocks.map(({ json, ...b }) => b), stop, usage, last: evs.at(-1)?.event };
}

test('request: system, text, images, tool calls, tool results and options', () => {
  const r = anthropicToOpenAIRequest({
    model: 'claude-sonnet-4-5', max_tokens: 1024, temperature: 0.2, top_k: 5, stop_sequences: ['END'], stream: true,
    system: [{ type: 'text', text: 'Be brief.' }, { type: 'text', text: 'Use tools.' }],
    tools: [{ name: 'read_file', description: 'Read a file', input_schema: { type: 'object', properties: { path: { type: 'string' } } } },
      { type: 'web_search_20250305', name: 'web_search' }],
    tool_choice: { type: 'any', disable_parallel_tool_use: true },
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Look at this' },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
        { type: 'image', source: { type: 'url', url: 'https://example.test/a.png' } }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm', signature: 'x' }, { type: 'text', text: 'Reading.' },
        { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'a.txt' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'hello' }] },
        { type: 'text', text: 'Now summarise.' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_2', name: 'read_file', input: { path: 'missing' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', is_error: true, content: 'not found' }] }
    ]
  }, 'llama-3.3-70b');
  assert.equal(r.model, 'llama-3.3-70b');
  assert.deepEqual(r.messages[0], { role: 'system', content: 'Be brief.\nUse tools.' });
  assert.deepEqual(r.messages[1].content, [{ type: 'text', text: 'Look at this' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }, { type: 'image_url', image_url: { url: 'https://example.test/a.png' } }]);
  assert.deepEqual(r.messages[2], { role: 'assistant', content: 'Reading.',
    tool_calls: [{ id: 'toolu_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] });
  assert.deepEqual(r.messages[3], { role: 'tool', tool_call_id: 'toolu_1', content: 'hello' }, 'tool result first');
  assert.deepEqual(r.messages[4], { role: 'user', content: 'Now summarise.' }, 'then the rest of the turn');
  assert.equal(r.messages[5].content, null);
  assert.deepEqual(r.messages[6], { role: 'tool', tool_call_id: 'toolu_2', content: 'Error: not found' });
  assert.equal(r.messages.length, 7);
  assert.deepEqual(r.tools, [{ type: 'function', function: { name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }],
    'server tools without a schema are left out');
  assert.equal(r.tool_choice, 'required'); assert.equal(r.parallel_tool_calls, false);
  assert.equal(r.max_tokens, 1024); assert.equal(r.temperature, 0.2); assert.equal(r.top_k, undefined);
  assert.deepEqual(r.stop, ['END']);
  assert.equal(r.stream, true); assert.deepEqual(r.stream_options, { include_usage: true });
  assert.equal(anthropicToOpenAIRequest({ messages: [], tools: r.tools && [{ name: 't', input_schema: {} }], tool_choice: { type: 'tool', name: 't' } }).tool_choice.function.name, 't');
  assert.equal(anthropicToOpenAIRequest({ messages: [{ role: 'user', content: 'hi' }] }).messages[0].content, 'hi');
});

test('response: text, tool calls, stop reasons and usage', () => {
  const a = openAIToAnthropicResponse({ choices: [{ finish_reason: 'stop', message: { content: 'Hi there' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }, 'claude-sonnet-4-5');
  assert.equal(a.type, 'message'); assert.equal(a.role, 'assistant'); assert.equal(a.model, 'claude-sonnet-4-5');
  assert.match(a.id, /^msg_/);
  assert.deepEqual(a.content, [{ type: 'text', text: 'Hi there' }]);
  assert.equal(a.stop_reason, 'end_turn'); assert.deepEqual(a.usage, { input_tokens: 12, output_tokens: 3 });
  const t = openAIToAnthropicResponse({ choices: [{ finish_reason: 'tool_calls', message: { content: null,
    tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }, { id: 'call_2', function: { name: 'x', arguments: 'not json' } }] } }] });
  assert.deepEqual(t.content, [{ type: 'tool_use', id: 'call_1', name: 'read_file', input: { path: 'a' } }, { type: 'tool_use', id: 'call_2', name: 'x', input: { raw: 'not json' } }]);
  assert.equal(t.stop_reason, 'tool_use');
  assert.equal(openAIToAnthropicResponse({ choices: [{ finish_reason: 'length', message: { content: 'cut' } }] }).stop_reason, 'max_tokens');
  assert.deepEqual(openAIErrorToAnthropic('{"error":{"message":"model not found"}}', 404), { type: 'error', error: { type: 'not_found_error', message: 'model not found' } });
  assert.equal(openAIErrorToAnthropic('{"error":"slow down"}', 429).error.type, 'rate_limit_error');
});

test('stream: text then a tool call, split at any byte, CRLF too, becomes Anthropic events', () => {
  const chunks = [
    { choices: [{ delta: { role: 'assistant', content: '' } }] },
    { choices: [{ delta: { content: 'Let me ' } }] },
    { choices: [{ delta: { content: 'check.' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_9', type: 'function', function: { name: 'read_file', arguments: '' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"pa' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 40, completion_tokens: 9 } }
  ];
  for (const nl of ['\n', '\r\n']) {
    const wire = chunks.map(c => `data: ${JSON.stringify(c)}${nl}${nl}`).join('') + `data: [DONE]${nl}${nl}`;
    for (const step of [1, 7, 64, wire.length]) {
      const s = new OpenAIToAnthropicStream('claude-sonnet-4-5');
      let out = '';
      for (let i = 0; i < wire.length; i += step) out += s.feed(Buffer.from(wire.slice(i, i + step)));
      out += s.end();
      const m = assemble(events(out));
      assert.equal(m.model, 'claude-sonnet-4-5');
      assert.deepEqual(m.blocks, [{ type: 'text', text: 'Let me check.' }, { type: 'tool_use', id: 'call_9', name: 'read_file', input: { path: 'a.txt' } }], `step ${step}`);
      assert.equal(m.stop, 'tool_use'); assert.deepEqual(m.usage, { input_tokens: 40, output_tokens: 9 });
      assert.equal(m.last, 'message_stop');
      assert.equal(events(out).filter(e => e.event === 'message_stop').length, 1, 'closed once');
    }
  }
});

test('stream: a provider that ends without [DONE] is still closed, and a mid-stream error becomes an error event', () => {
  const s = new OpenAIToAnthropicStream('m');
  const out = s.feed(`data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] })}\n\n`) + s.end();
  assert.equal(assemble(events(out)).stop, 'end_turn');
  const e = new OpenAIToAnthropicStream('m');
  const bad = e.feed(`data: ${JSON.stringify({ choices: [{ delta: { content: 'a' } }] })}\n\ndata: ${JSON.stringify({ error: { message: 'overloaded' } })}\n\n`) + e.end();
  const evs = events(bad);
  assert.equal(evs.at(-1).event, 'error'); assert.equal(evs.at(-1).data.error.message, 'overloaded');
});

test('a whole message can be sent as stream events', () => {
  const m = assemble(events(anthropicMessageToSse(openAIToAnthropicResponse({ choices: [{ finish_reason: 'tool_calls', message: { content: 'ok',
    tool_calls: [{ id: 'c1', function: { name: 'f', arguments: '{"a":1}' } }] } }], usage: { prompt_tokens: 1, completion_tokens: 2 } }, 'claude-x'))));
  assert.deepEqual(m.blocks, [{ type: 'text', text: 'ok' }, { type: 'tool_use', id: 'c1', name: 'f', input: { a: 1 } }]);
  assert.equal(m.stop, 'tool_use'); assert.equal(m.model, 'claude-x');
});

// ---- Through the gateway ----

const GROQ = 'gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0000';
const ANT = 'sk-ant-api03-FAKEANTHROPIC0000000000000000000000';
let home, v, gw, base, mock, seen = [], antStatus = 401, groqMode = 'json', groqId, antId;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  mock = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
    seen.push({ url: q.url, auth: q.headers.authorization, xkey: q.headers['x-api-key'], body: b ? JSON.parse(b) : null });
    if (q.url.startsWith('/ant/')) { res.writeHead(antStatus, { 'content-type': 'application/json' }); return res.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'); }
    if (groqMode === 'error') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"The model `claude-sonnet-4-5` does not exist"}}'); }
    const body = JSON.parse(b);
    if (body.stream && groqMode !== 'json-only') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const c of [{ choices: [{ delta: { content: 'Hello' } }] }, { choices: [{ delta: { content: ' world' }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } }]) res.write(`data: ${JSON.stringify(c)}\n\n`);
      return res.end('data: [DONE]\n\n');
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'x', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Hello world' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }));
  }); });
  const mport = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  v = new Vault().init();
  antId = v.addKey({ name: 'ANT_MAIN', provider: 'anthropic', secret: ANT, baseUrl: `http://127.0.0.1:${mport}/ant` }).id;
  groqId = v.addKey({ name: 'GROQ_MAIN', provider: 'groq', secret: GROQ, baseUrl: `http://127.0.0.1:${mport}/groq/v1` }).id;
  v.setChain([{ keyId: groqId, model: 'llama-3.3-70b-versatile' }]);
  gw = createGateway({ vault: v });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); mock.closeAllConnections(); mock.close(); fs.rmSync(home, { recursive: true, force: true }); });

const ask = (path, body, key = v.getSettings().universalKey) => fetch(base + path, { method: 'POST',
  headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(body) });
const MSG = { model: 'claude-sonnet-4-5', max_tokens: 50, system: 'Be brief.', messages: [{ role: 'user', content: 'Hi' }] };

test('gateway: a dead Anthropic key fails over to a Groq key, translated both ways', async () => {
  seen = []; groqMode = 'json';
  const r = await ask('/anthropic/v1/messages?beta=true', MSG);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-provider'), 'groq'); assert.equal(r.headers.get('x-infinitykeys-translated'), 'openai');
  const j = await r.json();
  assert.equal(j.type, 'message'); assert.equal(j.model, 'claude-sonnet-4-5', 'the client sees the model it asked for');
  assert.deepEqual(j.content, [{ type: 'text', text: 'Hello world' }]);
  assert.deepEqual(j.usage, { input_tokens: 5, output_tokens: 2 });
  assert.deepEqual(seen.map(s => s.url), ['/ant/v1/messages?beta=true', '/groq/v1/chat/completions'], 'Anthropic key first, then the chain');
  assert.equal(seen[0].xkey, ANT); assert.equal(seen[1].auth, `Bearer ${GROQ}`); assert.equal(seen[1].xkey, undefined);
  assert.deepEqual(seen[1].body, { model: 'llama-3.3-70b-versatile', max_tokens: 50, messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }] });
});

test('gateway: streaming is translated into Anthropic events', async () => {
  seen = [];
  const r = await ask('/anthropic/v1/messages', { ...MSG, stream: true });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const m = assemble(events(await r.text()));
  assert.deepEqual(m.blocks, [{ type: 'text', text: 'Hello world' }]);
  assert.equal(m.stop, 'end_turn'); assert.equal(m.last, 'message_stop'); assert.equal(m.model, 'claude-sonnet-4-5');
  assert.equal(seen.at(-1).body.stream, true); assert.deepEqual(seen.at(-1).body.stream_options, { include_usage: true });
});

test('gateway: a provider that ignores stream: true still gives the client stream events', async () => {
  groqMode = 'json-only';
  try {
    const r = await ask('/anthropic/v1/messages', { ...MSG, stream: true });
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    assert.deepEqual(assemble(events(await r.text())).blocks, [{ type: 'text', text: 'Hello world' }]);
  } finally { groqMode = 'json'; }
});

test('gateway: count_tokens is estimated when only translated keys could answer', async () => {
  seen = [];
  const r = await ask('/anthropic/v1/messages/count_tokens', MSG);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(j.input_tokens > 0); assert.equal(r.headers.get('x-infinitykeys-estimate'), 'true');
  assert.ok(seen.every(s => !s.url.startsWith('/groq/')), 'nothing was sent to Groq');
});

test('gateway: when every key fails, the Anthropic client gets an Anthropic-format error', async () => {
  groqMode = 'error';
  v.setStatus(antId, { state: 'valid' });   // Anthropic first (401), then Groq (404): the final error is Groq's, translated
  try {
    const r = await ask('/anthropic/v1/messages', MSG);
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { type: 'error', error: { type: 'not_found_error', message: 'The model `claude-sonnet-4-5` does not exist' } });
  } finally { groqMode = 'json'; }
});

test('gateway: a working Anthropic key is still used directly, untranslated', async () => {
  antStatus = 200; seen = [];
  v.setStatus(antId, { state: 'valid' });   // the earlier 401s marked it invalid, which puts it last
  try {
    const r = await ask('/anthropic/v1/messages', MSG);
    assert.equal(r.status, 200); assert.equal(r.headers.get('x-infinitykeys-provider'), 'anthropic');
    assert.equal(r.headers.get('x-infinitykeys-translated'), null);
    assert.deepEqual(seen.map(s => s.url), ['/ant/v1/messages']);
  } finally { antStatus = 401; }
});

test('gateway: ik:* aliases on the Anthropic route use the alias keys through translation', async () => {
  seen = [];
  const r = await ask('/anthropic/v1/messages', { ...MSG, model: 'ik:fast' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-provider'), 'groq');
  assert.equal((await r.json()).model, 'ik:fast');
  const groq = seen.filter(s => s.url.startsWith('/groq/'));
  assert.equal(groq.length, 1, 'served by the alias key through translation');
  assert.notEqual(groq[0].body.model, 'ik:fast', 'the alias was resolved to a real Groq model');
  for (const a of seen.filter(s => s.url.startsWith('/ant/'))) assert.match(a.body.model, /^claude-/, 'the Anthropic key got the alias\'s Anthropic model');
});

const eventWire = chunks => chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('');
const streamDelta = (delta, finish_reason) => ({ choices: [{ delta, finish_reason }] });

test('stream: interleaved tools keep distinct UTF-8 arguments, IDs and ordered Messages blocks', () => {
  const pieces = [
    streamDelta({ content: 'Checking café and 茶.' }),
    streamDelta({ tool_calls: [{ index: 0, id: 'first', function: { name: 'read', arguments: '{"path":"ca' } }] }),
    streamDelta({ tool_calls: [{ index: 1, id: 'second', function: { name: 'read', arguments: '{"path":"茶' } }] }),
    streamDelta({ tool_calls: [{ index: 0, function: { arguments: 'fé.txt"}' } }, { index: 1, function: { arguments: '.txt"}' } }] }),
    streamDelta({}, 'tool_calls')
  ];
  const bytes = Buffer.from(eventWire(pieces) + 'data: [DONE]\n\n');
  const tr = new OpenAIToAnthropicStream('deepseek-v4');
  let wire = '';
  for (let i = 0; i < bytes.length; i++) wire += tr.feed(bytes.subarray(i, i + 1));
  const parsed = assemble(events(wire + tr.end()));
  assert.deepEqual(parsed.blocks, [
    { type: 'text', text: 'Checking café and 茶.' },
    { type: 'tool_use', id: 'first', name: 'read', input: { path: 'café.txt' } },
    { type: 'tool_use', id: 'second', name: 'read', input: { path: '茶.txt' } }
  ]);
  assert.equal(parsed.stop, 'tool_use');
  assert.equal(parsed.last, 'message_stop');
});

test('stream: invalid, truncated or oversized tool batches cannot dispatch even the first tool', () => {
  const first = streamDelta({ tool_calls: [{ index: 0, id: 'first', function: { name: 'read', arguments: '{}' } }] });
  const second = (args, id = 'second', index = 1) =>
    streamDelta({ tool_calls: [{ index, id, function: { name: 'read', arguments: args } }] });
  const stop = streamDelta({}, 'tool_calls');
  for (const chunks of [
    [first, second('{"path":'), stop],
    [first, second('[]'), stop],
    [first, second('{}', 'first'), stop],
    [first, second('{}', 'second', 500), stop],
    [first, second(JSON.stringify({ a: 'x'.repeat(512 * 1024) })), stop],
    [first, second('{}')],
    [first, second('{}'), streamDelta({}, 'length')],
  ]) {
    const tr = new OpenAIToAnthropicStream('deepseek-v4');
    const got = tr.feed(Buffer.from(eventWire(chunks))) + tr.end();
    assert.equal(events(got).at(-1).event, 'error');
    assert.doesNotMatch(got, /"type":"tool_use"|event: message_stop/);
  }
});
