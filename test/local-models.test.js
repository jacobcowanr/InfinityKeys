import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { captionLocalImage, imageCaptionFormat, inspectLocalModel, InvalidCaptionImage, InvalidLocalModel,
  listLocalModels, LocalModelsUnavailable, localModelCompletion, validateImageCaptionInput } from '../src/core/local-models.js';

const image = readFileSync(new URL('./fixtures/screenshot.png', import.meta.url));
const qwen = 'qwen3-vl:2b';
const text = 'model:text';
const describe = (name, extras) => ({ name, model: name, size: 42, details: { format: 'gguf' }, ...extras });
function fake({ badChat, metadata, ...overrides } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:11434');
    assert.equal(options.redirect, 'error');
    assert.equal(Object.keys(options.headers).some(k => /auth|key/i.test(k)), false);
    const path = new URL(url).pathname;
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path, body });
    if (path === '/api/tags') return Response.json({ models: [describe(qwen), describe(text), describe('web:cloud'),
      describe('test:online', { remote_host: 'example.test' }), describe('stub:gguf')] });
    if (path === '/api/show') return Response.json({
      details: { format: 'gguf' },
      capabilities: body.model === qwen ? ['vision', 'tools'] : ['completion'],
      model_info: { 'general.architecture': 'qwen', 'general.parameter_count': 2_000_000_000 },
      ...(body.model === 'stub:gguf' && { remote_model: 'stub' }),
      ...metadata
    });
    if (path === '/api/chat') return Response.json(badChat ?? { model: qwen, done: true, message: { role: 'assistant', content: 'A document screenshot.' } });
    if (path === '/v1/chat/completions') return Response.json({ model: text, choices: [{ message: { role: 'assistant', content: 'Done.' } }] });
    assert.fail('unexpected path');
  };
  return { calls, options: { fetchImpl, ...overrides } };
}

test('Ollama discovery returns exact local GGUF names with tools and vision, excluding all cloud metadata', async () => {
  const { calls, options } = fake();
  assert.deepEqual(await listLocalModels(options), [{ name: text, sizeBytes: 42, vision: false, tools: false },
    { name: qwen, sizeBytes: 42, vision: true, tools: true }]);
  assert.deepEqual(await inspectLocalModel(text, options), { name: text, sizeBytes: 42, vision: false, tools: false });
  for (const model of ['qwen3-vl', 'web:cloud', 'test:online', 'stub:gguf', 'localhost:11434/model:tag', 'https://example.test/my:tag'])
    await assert.rejects(inspectLocalModel(model, options), InvalidLocalModel);
  assert.ok(calls.filter(c => c.path === '/api/show').every(c => c.body.model !== 'web:cloud'));
});

test('caption sends only bounded image bytes to native local chat for a verified vision tag', async () => {
  const { calls, options } = fake();
  assert.equal(imageCaptionFormat('image/png'), 'png');
  assert.equal(validateImageCaptionInput(image, 'png'), true);
  assert.equal(validateImageCaptionInput(image.subarray(0, -1), 'png'), false);
  const giant = Buffer.from(image); giant.writeUInt32BE(4097, 16);
  assert.equal(validateImageCaptionInput(giant, 'png'), false);
  await assert.rejects(captionLocalImage(giant, { ...options, model: qwen, format: 'png' }), InvalidCaptionImage);
  assert.equal(calls.length, 0);
  await assert.rejects(captionLocalImage(image, { ...options, model: text, format: 'png' }), InvalidLocalModel);
  assert.equal(calls.some(c => c.path === '/api/chat'), false);
  assert.deepEqual(await captionLocalImage(image, { ...options, model: qwen, format: 'png' }), { model: qwen, caption: 'A document screenshot.' });
  const chat = calls.at(-1);
  assert.equal(chat.path, '/api/chat');
  assert.equal(chat.body.stream, false);
  assert.deepEqual(Buffer.from(chat.body.messages[0].images[0], 'base64'), image);
});

test('captions fail closed on cloud/substituted results, oversized output, or cleanup cancellation', async () => {
  for (const badChat of [{ model: 'different:tag', done: true, message: { role: 'assistant', content: 'no' } },
    { model: qwen, done: true, message: { role: 'assistant', content: 'a'.repeat(9000) } },
    { model: qwen, done: true, message: { role: 'assistant', content: 'a'.repeat(40000) } }]) {
    const { options } = fake({ badChat });
    await assert.rejects(captionLocalImage(image, { ...options, model: qwen, format: 'png' }), LocalModelsUnavailable);
  }
  const { calls, options } = fake();
  const c = new AbortController();
  c.abort();
  await assert.rejects(captionLocalImage(image, { ...options, model: qwen, format: 'png', signal: c.signal }), { name: 'AbortError' });
  assert.equal(calls.length, 0);
});

test('local DSH hop accepts a verified text model and forbids remote multimodal references', async () => {
  const { calls, options } = fake();
  const payload = { model: text, messages: [{ role: 'user', content: 'Say done.' }] };
  assert.equal((await localModelCompletion(payload, options)).choices[0].message.content, 'Done.');
  assert.equal(calls.at(-1).body.stream, false);
  await assert.rejects(localModelCompletion({ ...payload, messages: [
    { role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.test/private.jpg' } }] }
  ] }, options), InvalidLocalModel);
  assert.equal(calls.filter(c => c.path === '/v1/chat/completions').length, 1);
});
