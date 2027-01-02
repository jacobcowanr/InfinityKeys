// The /gemini route: Gemini API requests, sent as they are to Google keys and translated for every other key. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome, mockServer } from './helpers.js';

let home, gm, usage;
before(async () => {
  home = tempHome();
  gm = await import('../src/core/gemini.js');
  usage = await import('../src/core/usage.js');
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

// ---- Paths ----

test('Gemini paths: model, method and streaming come from the path; a key in the URL is dropped', () => {
  const g = gm.parseGeminiPath('/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse&key=SECRET');
  assert.deepEqual([g.model, g.method, g.stream, g.sse, g.translatable, g.query], ['gemini-2.5-flash', 'streamGenerateContent', true, true, true, 'alt=sse']);
  assert.equal(gm.geminiPathFor(g, 'gemini-2.5-pro'), '/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse');
  assert.equal(gm.parseGeminiPath('/v1beta/models/gemini-2.5-flash:generateContent').stream, false);
  assert.equal(gm.parseGeminiPath('/v1beta/models/text-embedding-004:embedContent').translatable, false);
  assert.equal(gm.parseGeminiPath('/v1beta/models'), null);
  assert.equal(gm.parseGeminiPath('/v1beta/files/abc'), null);
  assert.equal(gm.withoutKeyParam('/v1beta/models?key=SECRET&pageSize=5'), '/v1beta/models?pageSize=5');
  assert.equal(gm.withoutKeyParam('/v1beta/models?key=SECRET'), '/v1beta/models');
});

// ---- Request translation ----

test('a Gemini request becomes Chat Completions: system, turns, images, function calls and their results', () => {
  const body = {
    systemInstruction: { parts: [{ text: 'Be brief.' }] },
    contents: [
      { role: 'user', parts: [{ text: 'What is in this picture, and the weather?' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }] },
      { role: 'model', parts: [{ text: 'thinking…', thought: true }, { text: 'Let me check.' },
        { functionCall: { name: 'weather', args: { city: 'Oslo' } } }, { functionCall: { id: 'g1', name: 'time', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'g1', name: 'time', response: { output: '12:00' } } },
        { functionResponse: { name: 'weather', response: { temp: 3, sky: 'clear' } } }] }
    ],
    tools: [{ functionDeclarations: [{ name: 'weather', description: 'Weather now', parameters: { type: 'OBJECT', properties: { city: { type: 'STRING', nullable: true } }, required: ['city'], propertyOrdering: ['city'] } },
      { name: 'time', parametersJsonSchema: { type: 'object', properties: {} } }] }, { googleSearch: {} }],
    toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['weather'] } },
    generationConfig: { temperature: 0.2, topP: 0.9, maxOutputTokens: 100, stopSequences: ['END'], responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', properties: { a: { type: 'INTEGER' } } }, thinkingConfig: { thinkingBudget: 0 } }
  };
  const r = gm.geminiToOpenAIRequest(body, 'llama-3.3-70b', { stream: true });
  assert.equal(r.model, 'llama-3.3-70b');
  assert.deepEqual(r.messages[0], { role: 'system', content: 'Be brief.' });
  assert.equal(r.messages[1].role, 'user');
  assert.deepEqual(r.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
  const a = r.messages[2];
  assert.equal(a.role, 'assistant'); assert.equal(a.content, 'Let me check.', 'thought parts are not sent');
  assert.deepEqual(a.tool_calls.map(c => [c.function.name, c.function.arguments]), [['weather', '{"city":"Oslo"}'], ['time', '{}']]);
  assert.equal(a.tool_calls[1].id, 'g1', 'a Gemini call id is kept');
  // Results: by id, then by name to the open call of that name.
  assert.deepEqual(r.messages.slice(3).map(m => [m.role, m.tool_call_id, m.content]),
    [['tool', 'g1', '12:00'], ['tool', a.tool_calls[0].id, '{"temp":3,"sky":"clear"}']]);
  assert.deepEqual(r.tools.map(t => t.function.name), ['weather'], 'Google Search is left out and the allowlist is kept');
  assert.deepEqual(r.tools[0].function.parameters, { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] });
  assert.deepEqual(r.tool_choice, { type: 'function', function: { name: 'weather' } });
  assert.deepEqual([r.temperature, r.top_p, r.max_tokens, r.stop], [0.2, 0.9, 100, ['END']]);
  assert.deepEqual(r.response_format, { type: 'json_schema', json_schema: { name: 'response', schema: { type: 'object', properties: { a: { type: 'integer' } } } } });
  assert.equal(r.stream, true); assert.deepEqual(r.stream_options, { include_usage: true });
  assert.equal(JSON.stringify(r).includes('thinking'), false);
});

test('tool choice, JSON mode and plain text', () => {
  const tools = [{ functionDeclarations: [{ name: 'f' }] }];
  assert.equal(gm.geminiToOpenAIRequest({ contents: [], tools, toolConfig: { functionCallingConfig: { mode: 'NONE' } } }, 'm').tool_choice, 'none');
  assert.equal(gm.geminiToOpenAIRequest({ contents: [], tools, toolConfig: { functionCallingConfig: { mode: 'ANY' } } }, 'm').tool_choice, 'required');
  assert.equal(gm.geminiToOpenAIRequest({ contents: [], tools }, 'm').tool_choice, undefined);
  assert.deepEqual(gm.geminiToOpenAIRequest({ contents: [], generationConfig: { responseMimeType: 'application/json' } }, 'm').response_format, { type: 'json_object' });
  const r = gm.geminiToOpenAIRequest({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, 'm');
  assert.deepEqual(r, { model: 'm', messages: [{ role: 'user', content: 'hi' }] });
});

// ---- Response translation ----

test('a chat reply becomes a Gemini reply: text, function calls, finish reason and token counts', () => {
  const g = gm.openAIToGeminiResponse({ choices: [{ message: { content: 'Hi', tool_calls: [{ id: 'c1', function: { name: 'f', arguments: '{"x":1}' } }] }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 5, completion_tokens: 7 } }, 'gemini-2.5-flash');
  assert.deepEqual(g.candidates[0].content, { role: 'model', parts: [{ text: 'Hi' }, { functionCall: { id: 'c1', name: 'f', args: { x: 1 } } }] });
  assert.equal(g.candidates[0].finishReason, 'STOP');
  assert.deepEqual(g.usageMetadata, { promptTokenCount: 5, candidatesTokenCount: 7, totalTokenCount: 12 });
  assert.equal(g.modelVersion, 'gemini-2.5-flash');
  assert.equal(gm.openAIToGeminiResponse({ choices: [{ message: { content: 'x' }, finish_reason: 'length' }] }).candidates[0].finishReason, 'MAX_TOKENS');
  assert.deepEqual(gm.openAIErrorToGemini('{"error":{"message":"bad model"}}', 400), { error: { code: 400, message: 'bad model', status: 'INVALID_ARGUMENT' } });
  assert.equal(gm.openAIErrorToGemini('', 429).error.status, 'RESOURCE_EXHAUSTED');
});

const events = (text) => text.split(/\r?\n\r?\n/).filter(Boolean).map(e => JSON.parse(e.replace(/^data:\s*/, '')));

test('streaming: text as it comes, each function call whole at the end, with token counts', () => {
  const s = new gm.OpenAIToGeminiStream('gemini-2.5-flash');
  const ev = (o) => `data: ${JSON.stringify(o)}\n\n`;
  let out = s.feed(ev({ choices: [{ delta: { content: 'Hel' } }] }) + ev({ choices: [{ delta: { content: 'lo' } }] }));
  out += s.feed(ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'f', arguments: '{"a"' } }] } }] }));
  out += s.feed(ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':2}' } }] }, finish_reason: 'tool_calls' }] }));
  out += s.feed(ev({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 4 } }) + 'data: [DONE]\n\n');
  const e = events(out);
  assert.deepEqual(e.slice(0, 2).map(x => x.candidates[0].content.parts[0].text), ['Hel', 'lo']);
  const last = e.at(-1);
  assert.deepEqual(last.candidates[0].content.parts, [{ functionCall: { id: 'c1', name: 'f', args: { a: 2 } } }]);
  assert.equal(last.candidates[0].finishReason, 'STOP');
  assert.deepEqual(last.usageMetadata, { promptTokenCount: 3, candidatesTokenCount: 4, totalTokenCount: 7 });
  assert.equal(s.end(), '', 'ends once');
  // An empty answer still ends with one chunk a client can read.
  const empty = new gm.OpenAIToGeminiStream('m');
  assert.deepEqual(events(empty.feed('data: [DONE]\n\n'))[0].candidates[0].content.parts, [{ text: '' }]);
});

test('usage is read from Gemini replies, streams and JSON-array streams', () => {
  const r = { candidates: [{ content: { parts: [{ text: 'abc' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 2 }, modelVersion: 'gemini-2.5-pro' };
  assert.deepEqual(usage.usageFromJson(r), { tokensIn: 10, tokensOut: 6, model: 'gemini-2.5-pro' });
  assert.deepEqual(usage.usageFromJson([{ candidates: [] }, r]), { tokensIn: 10, tokensOut: 6, model: 'gemini-2.5-pro' });
  const s = new usage.SseUsage();
  s.feed(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hello' }] } }], modelVersion: 'gemini-2.5-flash' })}\r\n\r\n`);
  assert.deepEqual(s.result(8), { tokensIn: 2, tokensOut: 2, model: 'gemini-2.5-flash', estimated: true });
  s.feed(`data: ${JSON.stringify(r)}\r\n\r\n`);
  assert.equal(s.result().tokensOut, 6);
  assert.equal(usage.promptChars({ systemInstruction: { parts: [{ text: 'abcd' }] }, contents: [{ parts: [{ text: '123456' }] }] }), 10);
});

// ---- Through the gateway ----

async function setup(handler) {
  const mock = await mockServer(handler);
  const { Vault } = await import('../src/core/vault.js');
  const v = new Vault().init();
  for (const k of v.read().keys) v.removeKey(k.id);   // each test starts with only its own two keys
  const google = v.addKey({ name: 'gem', provider: 'google', secret: 'test-fake-gemini-google-00000000000', baseUrl: `${mock.url}/v1beta/openai` });
  const groq = v.addKey({ name: 'groq', provider: 'groq', secret: 'test-fake-gemini-groq-000000000000', baseUrl: `${mock.url}/v1` });
  const { createGateway } = await import('../src/core/gateway.js');
  const gw = createGateway({ vault: v });
  const base = `http://127.0.0.1:${await gw.start(0)}`;
  const uk = v.getSettings().universalKey;
  const call = (path, body, { key = uk, method = 'POST' } = {}) => fetch(`${base}/gemini${path}`, { method,
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { mock, v, google, groq, gw, call, uk, stop: async () => { await gw.stop(); await mock.close(); } };
}

const native = { candidates: [{ content: { role: 'model', parts: [{ text: 'from google' }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 }, modelVersion: 'gemini-2.5-pro' };
const chat = (text) => ({ model: 'llama-3.3-70b-versatile', choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2 } });
const ask = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] };

test('gateway: a Google key gets the Gemini request as sent, with its own key and never the caller\'s', async () => {
  const t = await setup(async (req) => (req.url.startsWith('/v1beta/models/') ? { body: native } : { status: 500, body: {} }));
  try {
    t.v.setChain([{ keyId: t.google.id, model: 'gemini-2.5-flash' }, { keyId: t.groq.id, model: 'llama-3.3-70b-versatile' }]);
    let r = await t.call('/v1beta/models/gemini-2.5-pro:generateContent?key=leaked', ask);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), native);
    assert.equal(r.headers.get('x-infinitykeys-provider'), 'google');
    const seen = t.mock.seen.at(-1);
    assert.equal(seen.url, '/v1beta/models/gemini-2.5-pro:generateContent', 'the model asked for, no key in the URL');
    assert.equal(seen.headers['x-goog-api-key'], 'test-fake-gemini-google-00000000000');
    assert.equal(seen.headers.authorization, undefined);
    assert.deepEqual(JSON.parse(seen.body), ask);
    // auto: the chain's model for that key
    r = await t.call('/v1beta/models/auto:streamGenerateContent?alt=sse', ask);
    await r.text();
    assert.equal(t.mock.seen.at(-1).url, '/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    // The universal key goes in x-goog-api-key; a wrong one is refused.
    assert.equal((await t.call('/v1beta/models/gemini-2.5-pro:generateContent', ask, { key: 'nope' })).status, 401);
  } finally { await t.stop(); }
});

test('gateway: other keys get it translated, and a failing Google key falls over to them', async () => {
  const t = await setup(async (req, body) => {
    if (req.url.startsWith('/v1beta/models/')) return { status: 429, body: { error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } } };
    const b = JSON.parse(body);
    if (b.stream) {
      const ev = (o) => `data: ${JSON.stringify(o)}\n\n`;
      return { headers: { 'Content-Type': 'text/event-stream' }, stream: [ev({ choices: [{ delta: { content: 'str' } }] }), ev({ choices: [{ delta: { content: 'eamed' }, finish_reason: 'stop' }] }),
        ev({ choices: [], usage: { prompt_tokens: 4, completion_tokens: 2 } }), 'data: [DONE]\n\n'] };
    }
    return { body: chat(`model=${b.model} turns=${b.messages.length}`) };
  });
  try {
    t.v.setChain([{ keyId: t.google.id, model: 'gemini-2.5-flash' }, { keyId: t.groq.id, model: 'llama-3.3-70b-versatile' }]);
    let r = await t.call('/v1beta/models/gemini-2.5-pro:generateContent', ask);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-infinitykeys-provider'), 'groq');
    assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
    assert.equal(r.headers.get('x-infinitykeys-translated'), 'openai');
    const g = await r.json();
    assert.equal(g.candidates[0].content.parts[0].text, 'model=llama-3.3-70b-versatile turns=1');
    assert.equal(g.modelVersion, 'gemini-2.5-pro', 'named as the client asked');
    assert.equal(t.mock.seen.at(-1).url, '/v1/chat/completions');
    assert.equal(t.mock.seen.at(-1).headers.authorization, 'Bearer test-fake-gemini-groq-000000000000');

    // Streamed as Gemini events (alt=sse)…
    r = await t.call('/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse', ask);
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const e = events(await r.text());
    assert.equal(e.map(x => x.candidates[0].content.parts.map(p => p.text).join('')).join(''), 'streamed');
    assert.equal(e.at(-1).candidates[0].finishReason, 'STOP');
    assert.equal(e.at(-1).usageMetadata.totalTokenCount, 6);
    // …or, without alt=sse, as one JSON array, as Google does.
    r = await t.call('/v1beta/models/gemini-2.5-pro:streamGenerateContent', ask);
    const arr = await r.json();
    assert.ok(Array.isArray(arr)); assert.match(arr[0].candidates[0].content.parts[0].text, /^model=llama/);

    // countTokens with no Google key left to ask: estimated here.
    t.v.setChain([{ keyId: t.groq.id, model: 'llama-3.3-70b-versatile' }]);
    const before = t.mock.seen.length;
    r = await t.call('/v1beta/models/gemini-2.5-pro:countTokens', ask);
    assert.equal(r.headers.get('x-infinitykeys-estimate'), 'true');
    assert.ok((await r.json()).totalTokens > 0);
    // Only the Google keys (the one in the chain is gone, but saved Google keys are still tried first).
    assert.equal(t.mock.seen.slice(before).every(s => s.url.startsWith('/v1beta/models/')), true);
  } finally { await t.stop(); }
});

test('gateway: a translated provider error comes back in Gemini\'s error shape; embeddings are not translated', async () => {
  const t = await setup(async (req) => (req.url.startsWith('/v1beta/') ? { status: 503, body: {} } : { status: 400, body: { error: { message: 'no such model' } } }));
  try {
    t.v.setChain([{ keyId: t.groq.id, model: 'llama-3.3-70b-versatile' }]);
    const r = await t.call('/v1beta/models/gemini-2.5-pro:generateContent', ask);
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: { code: 400, message: 'no such model', status: 'INVALID_ARGUMENT' } });
    const r2 = await t.call('/v1beta/models/text-embedding-004:embedContent', { content: { parts: [{ text: 'x' }] } });
    assert.notEqual(r2.status, 200);
    assert.equal(t.mock.seen.some(s => s.url === '/v1/chat/completions' && s.body.includes('embed')), false);
  } finally { await t.stop(); }
});

test('gateway: the Gemini model list, and what a unique key may do there', async () => {
  const t = await setup(async () => ({ body: native }));
  try {
    t.v.setChain([{ keyId: t.groq.id, model: 'llama-3.3-70b-versatile' }]);
    const r = await t.call('/v1beta/models', null, { method: 'GET' });
    const names = (await r.json()).models.map(m => m.name);
    assert.ok(names.includes('models/auto') && names.includes('models/llama-3.3-70b-versatile'));
    assert.equal(t.mock.seen.length, 0, 'answered by the gateway');
    const { key } = t.v.createScopedKey({ label: 'agent' });
    const ok = await t.call('/v1beta/models/gemini-2.5-pro:generateContent', ask, { key });
    assert.equal(ok.status, 200);
    const no = await t.call('/v1beta/models/gemini-2.5-pro', null, { key, method: 'GET' });
    assert.equal(no.status, 403, 'a unique key only sends model requests');
  } finally { await t.stop(); }
});

test('run gemini: base URL and key in the environment, Google sign-in switches cleared', async () => {
  const { launchPlan, toolId } = await import('../src/core/agent-setup.js');
  assert.equal(toolId('gemini-cli'), 'gemini');
  const p = launchPlan('gemini', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-test', model: 'auto', args: ['-p', 'hi'] });
  assert.equal(p.bin, 'gemini');
  assert.equal(p.env.set.GOOGLE_GEMINI_BASE_URL, 'http://127.0.0.1:8790/gemini');
  assert.equal(p.env.set.GEMINI_API_KEY, 'ik-test');
  assert.deepEqual(p.env.unset, ['GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_GCA', 'GOOGLE_GENAI_USE_VERTEXAI'], 'Gemini CLI would prefer GOOGLE_API_KEY');
  assert.deepEqual(p.args, ['-p', 'hi'], 'auto leaves the model to Gemini CLI');
  assert.deepEqual(launchPlan('gemini', { baseUrl: 'http://x', key: 'k', model: 'ik:fast' }).args, ['-m', 'ik:fast']);
  const { agentSnippet } = await import('../src/core/agents.js');
  assert.match(agentSnippet('gemini-cli', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-test' }).text, /GOOGLE_GEMINI_BASE_URL=http:\/\/127\.0\.0\.1:8790\/gemini/);
});

test('configure gemini: only the sign-in choice, kept beside the user\'s settings; run checks it first', async () => {
  const { configChange, geminiSignIn, configPath } = await import('../src/core/agent-setup.js');
  const dir = fs.mkdtempSync(path.join(home, 'gemhome-'));
  const env = { HOME: dir };
  const file = configPath('gemini', env);
  assert.equal(file, path.join(dir, '.gemini', 'settings.json'));
  assert.equal(configPath('gemini', { HOME: dir, GEMINI_CLI_HOME: path.join(dir, 'g') }), path.join(dir, 'g', '.gemini', 'settings.json'));
  assert.match(geminiSignIn(env), /infinitykeys configure gemini/, 'no settings yet: not ready');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify({ ui: { theme: 'Dark' }, security: { auth: { selectedType: 'oauth-personal' } } }));
  assert.match(geminiSignIn(env), /"oauth-personal"/);
  const c = configChange('gemini', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-secret', env });
  assert.equal(c.file, file);
  assert.deepEqual(JSON.parse(c.content), { ui: { theme: 'Dark' }, security: { auth: { selectedType: 'gemini-api-key' } } });
  assert.equal(c.content.includes('ik-secret'), false, 'the key is not written');
  fs.writeFileSync(file, c.content);
  assert.equal(geminiSignIn(env), null);
  assert.deepEqual(JSON.parse(configChange('gemini', { baseUrl: 'x', key: 'k', remove: true, env }).content), { ui: { theme: 'Dark' } });
  fs.writeFileSync(file, '{ // comment\n}');
  assert.throws(() => configChange('gemini', { baseUrl: 'x', key: 'k', env }), /configure gemini --print/);
});

test('Antigravity CLI setup uses the Gemini gateway with the IK key', async () => {
  const { agentSnippet, agentSnippets } = await import('../src/core/agents.js');
  const options = { baseUrl: 'http://127.0.0.1:8790', key: 'ik-fixture-1234567890' };
  const snippet = agentSnippet('agy', options);
  assert.match(snippet.text, /GOOGLE_GEMINI_BASE_URL=.*8790\/gemini/);
  assert.match(snippet.text, /GEMINI_API_KEY=.*ik-fixture/);
  assert.match(snippet.text, /\bagy$/);
  assert.match(snippet.note, /modelProvider/);
  const card = agentSnippets(options).find(item => item.id === 'agy');
  assert.equal(card.name, 'Antigravity CLI (agy)');
  assert.ok(!card.text.includes(options.key));
  assert.ok(!agentSnippets(options).some(item => item.id === 'aider'));
  assert.match(agentSnippet('aider', options).text, /^aider /, 'existing Aider setup remains available');
});
