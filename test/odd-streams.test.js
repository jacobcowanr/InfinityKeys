// Streams from a provider that are odd or cut in awkward places: the reply goes on, and nothing else is affected.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway } = await import('../src/core/gateway.js');
const { ChatToResponsesStream } = await import('../src/core/responses.js');
const { OpenAIToGeminiStream } = await import('../src/core/gemini.js');
const { OpenAIToAnthropicStream } = await import('../src/core/translate.js');

const event = o => `data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`;
const word = content => event({ choices: [{ delta: { content } }] });
const ODD = ['null', '5', '"text"', '[]', { choices: [null] }, { choices: [{ delta: { tool_calls: [null] } }] }, { choices: [{ delta: { tool_calls: 'x' } }] }, { choices: [{ delta: { tool_calls: { a: 1 } } }] }, { choices: [{ delta: null }] }];
const ROUTES = [['/v1/responses', { model: 'auto', stream: true, input: 'x' }],
  ['/gemini/v1beta/models/auto:streamGenerateContent?alt=sse', { contents: [{ role: 'user', parts: [{ text: 'x' }] }] }],
  ['/anthropic/v1/messages', { model: 'auto', stream: true, max_tokens: 50, messages: [{ role: 'user', content: 'x' }] }]];
let gw, base, uk, server, events = [];

before(async () => {
  server = http.createServer(async (req, res) => {
    for await (const _ of req);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const e of events) { res.write(e); await new Promise(r => setTimeout(r, 10)); }
    res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const vault = new Vault().init();
  vault.setChain([{ keyId: vault.addKey({ name: 'A', provider: 'custom', secret: 'fake-a-000000000000', baseUrl: `http://127.0.0.1:${server.address().port}/v1` }).id, model: 'm' }]);
  uk = vault.getSettings().universalKey; gw = createGateway({ vault }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); server.closeAllConnections(); server.close(); });
const post = (route, body) => fetch(base + route, { method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'x-api-key': uk, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) }).then(r => r.text());

for (const [route, body] of ROUTES) {
  const strict = route.startsWith('/anthropic');   // this translator ends a garbled reply with an error, so an agent never acts on half of it
  test(`${route.split('?')[0]}: an event that makes no sense ${strict ? 'ends the reply with an error' : 'is skipped, and the rest of the reply arrives'}`, async () => {
    for (const odd of strict ? ODD.slice(0, 3) : [ODD]) {
      events = [word('before '), ...[odd].flat().map(event), word('after'), event('[DONE]')];
      const text = await post(route, body);
      assert.match(text, /before /); assert.match(text, strict ? /event: error/ : /after/);
      assert.equal((await fetch(`${base}/health`)).status, 200);
    }
  });
}

test('a reply that can’t be translated at all ends by itself, and the next request works', async () => {
  const real = ChatToResponsesStream.prototype.chunk;
  ChatToResponsesStream.prototype.chunk = () => { throw new Error('can’t be translated'); };
  events = [word('a'), word('b'), event('[DONE]')];
  const cutOff = e => { assert.notEqual(e.name, 'TimeoutError', 'the client was left waiting'); return true; };
  try { await assert.rejects(post(...ROUTES[0]), cutOff); } finally { ChatToResponsesStream.prototype.chunk = real; }
  ChatToResponsesStream.prototype.end = (end => function (...a) { ChatToResponsesStream.prototype.end = end; throw new Error('can’t be finished'); })(ChatToResponsesStream.prototype.end);
  events = [word('a')];
  await assert.rejects(post(...ROUTES[0]), cutOff);
  events = [word('fine'), event('[DONE]')];
  assert.match(await post(...ROUTES[0]), /fine/);
});

for (const [name, Translator] of [['Codex', ChatToResponsesStream], ['Gemini', OpenAIToGeminiStream], ['Anthropic', OpenAIToAnthropicStream]]) {
  test(`${name}: a character cut in two by the network arrives whole`, () => {
    const text = 'Привет 你好 🚀 café', bytes = Buffer.from(word(text) + event('[DONE]'));
    for (const size of [1, 2, 3, 5, 7]) for (const as of [b => b, b => new Uint8Array(b)]) {
      const t = new Translator('m'); let out = '';
      for (let i = 0; i < bytes.length; i += size) out += t.feed(as(bytes.subarray(i, i + size)));
      assert.ok((out + t.end()).includes(text), `${size} bytes at a time: ${out.slice(0, 400)}`);
    }
  });
}
