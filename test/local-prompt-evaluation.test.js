import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLocalPromptAnswers } from '../src/core/local-prompt-evaluation.js';

const model = 'qwen:7b';
const fixture = () => ({
  model, segments: [
    { role: 'instruction', text: 'Return only the city.' },
    { role: 'context', text: 'The customer-specific shipping city was Toulouse.' },
    { role: 'request', text: 'What was the city?' }
  ],
  replacements: [{ index: 1, text: 'City: Lyon.' }],
  checks: { exactAnswer: 'Toulouse', requiredLiterals: ['Toulouse'] }
});

function mockOllama(answers, { cloud = false } = {}) {
  const requests = [];
  return { requests, fetchImpl: async (url, options) => {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:11434');
    assert.equal(options.redirect, 'error');
    assert.ok(!options.headers.Authorization);
    const path = new URL(url).pathname;
    const data = options.body ? JSON.parse(options.body) : undefined;
    requests.push({ path, data });
    if (path === '/api/tags') return Response.json({ models: [{ name: model, size: 1, details: { format: 'gguf' } }] });
    if (path === '/api/show') return Response.json({
      details: { format: 'gguf' }, capabilities: cloud ? ['cloud'] : ['completion'],
      model_info: { 'general.architecture': 'qwen', 'general.parameter_count': 7e9 }
    });
    assert.equal(path, '/v1/chat/completions');
    const answer = answers.shift();
    return Response.json({ model, choices: [answer] });
  } };
}
const reply = (content, finish_reason = 'stop') => ({ finish_reason, message: { role: 'assistant', content } });

test('scores both variants with the same bounded read-only model configuration and returns no prompt or answer', async () => {
  const plan = fixture(), original = JSON.stringify(plan);
  const { requests, fetchImpl } = mockOllama([reply(' Toulouse '), reply('Lyon')]);
  const result = await evaluateLocalPromptAnswers(plan, { fetchImpl });
  assert.equal(result.comparison, 'baseline-pass-only');
  assert.deepEqual(result.baseline, { status: 'pass', exactMatch: true, requiredLiterals: 1, literalsMatched: 1 });
  assert.deepEqual(result.candidate, { status: 'fail', exactMatch: false, requiredLiterals: 1, literalsMatched: 0 });
  assert.ok(result.estimatedTokensSaved > 0);
  assert.equal(result.applied, false);
  assert.doesNotMatch(JSON.stringify(result), /Toulouse|Lyon|shipping city/);
  assert.equal(JSON.stringify(plan), original);

  const completions = requests.filter(({ path }) => path === '/v1/chat/completions').map(({ data }) => data);
  assert.equal(completions.length, 2);
  for (const { messages, ...parameters } of completions) {
    assert.deepEqual(parameters, { model, stream: false, temperature: 0, seed: 42, reasoning_effort: "none", max_tokens: 256 });
    assert.equal(messages.length, 2);
    assert.deepEqual(Object.keys(messages[1]).sort(), ['content', 'role']);
  }
  assert.deepEqual(JSON.parse(completions[0].messages[1].content), plan.segments);
  assert.deepEqual(JSON.parse(completions[1].messages[1].content), [
    plan.segments[0], { role: 'context', text: 'City: Lyon.' }, plan.segments[2]
  ]);
});

test('truncated or empty output is inconclusive, even if it includes the expected literal', async () => {
  const { fetchImpl } = mockOllama([reply('Toulouse', 'length'), reply('')]);
  const result = await evaluateLocalPromptAnswers(fixture(), { fetchImpl });
  assert.deepEqual(result.baseline, { status: 'inconclusive' });
  assert.deepEqual(result.candidate, { status: 'inconclusive' });
  assert.equal(result.comparison, 'inconclusive');
});

test('rejects cloud metadata before prompt submission and never returns errors from the daemon verbatim', async () => {
  const { requests, fetchImpl } = mockOllama([], { cloud: true });
  await assert.rejects(evaluateLocalPromptAnswers(fixture(), { fetchImpl }), /could not complete/);
  assert.deepEqual(requests.map(({ path }) => path), ['/api/tags', '/api/show']);
  await assert.rejects(evaluateLocalPromptAnswers(fixture(), {
    fetchImpl: async () => { throw new Error('daemon private detail'); }
  }), error => /could not complete/.test(error.message) && !error.message.includes('private'));
});

test('rejects missing criteria, attachments, unchanged variants and oversized serialized text before requests', async () => {
  let calls = 0;
  const options = { fetchImpl: async () => { calls++; throw new Error('unexpected'); } };
  const plan = fixture();
  await assert.rejects(evaluateLocalPromptAnswers({ ...plan, checks: {} }, options), /Supply a nonempty/);
  await assert.rejects(evaluateLocalPromptAnswers({ ...plan, replacements: [{ index: 1, text: plan.segments[1].text }] }, options), /changes the context/);
  await assert.rejects(evaluateLocalPromptAnswers({
    ...plan, segments: [...plan.segments, { role: 'context', text: 'x', images: ['fake'] }]
  }, options), /attachments/);
  await assert.rejects(evaluateLocalPromptAnswers({
    ...plan, replacements: [{ index: 1, text: '🤖'.repeat(4096) }]
  }, options), /exceeds 12 KiB/);
  assert.equal(calls, 0);
});
