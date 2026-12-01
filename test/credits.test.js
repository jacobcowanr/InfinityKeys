// Out of tokens / credits / quota: the gateway fails over to the next key in the SAME request,
// across different providers, and parks the empty key. Mocked fetch, fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let Vault, createGateway, classifyFailure, vault, gw, base, uk, clock = 5_000_000;
const calls = [];
const behaviour = {};   // host -> () => Response
const jsonRes = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

async function fakeFetch(url) {
  const host = new URL(url).host; calls.push(host);
  return (behaviour[host] || (() => jsonRes(500, { error: 'no behaviour' })))();
}
const post = () => fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }) });
const ids = {};
const OK = () => jsonRes(200, { id: 'ok', choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway, classifyFailure } = await import('../src/core/gateway.js'));
  vault = new Vault().init();
  const add = (name, provider, baseUrl) => (ids[name] = vault.addKey({ name, provider, secret: `fake-${name}-000000000000`, baseUrl }).id);
  add('openai', 'openai', 'https://openai.fake/v1');
  add('groq', 'groq', 'https://groq.fake/v1');
  add('openrouter', 'openrouter', 'https://openrouter.fake/v1');
  add('deepseek', 'deepseek', 'https://deepseek.fake/v1');
  add('anthropic', 'anthropic', 'https://anthropic.fake/v1');
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault, fetchImpl: fakeFetch, now: () => clock });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(() => gw.stop());

const reset = () => { calls.length = 0; clock += 3_600_000; for (const k of vault.read().keys) vault.setStatus(k.id, { state: 'unchecked' }); };

test('OpenAI 429 insufficient_quota → Groq answers the same request; OpenAI is parked as out of credits', async () => {
  reset();
  vault.setChain([{ keyId: ids.openai, model: 'gpt-4o-mini' }, { keyId: ids.groq, model: 'llama-3.3-70b-versatile' }]);
  behaviour['openai.fake'] = () => jsonRes(429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } });
  behaviour['groq.fake'] = OK;
  const r = await post();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-provider'), 'groq');
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
  assert.deepEqual(calls, ['openai.fake', 'groq.fake']);
  assert.equal(vault.getKey(ids.openai).status.state, 'no_credits');
  // next request skips the empty key while it is parked
  calls.length = 0;
  clock += 60_000;
  assert.equal((await post()).headers.get('x-infinitykeys-provider'), 'groq');
  assert.deepEqual(calls, ['groq.fake']);
});

test('OpenRouter 402 → DeepSeek; DeepSeek "Insufficient Balance" → Groq', async () => {
  reset();
  vault.setChain([{ keyId: ids.openrouter }, { keyId: ids.deepseek, model: 'deepseek-chat' }, { keyId: ids.groq, model: 'llama' }]);
  behaviour['openrouter.fake'] = () => jsonRes(402, { error: { message: 'Insufficient credits. Add more using https://openrouter.ai/credits', code: 402 } });
  behaviour['deepseek.fake'] = () => jsonRes(402, { error: { message: 'Insufficient Balance', type: 'unknown_error' } });
  behaviour['groq.fake'] = OK;
  const r = await post();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-provider'), 'groq');
  assert.deepEqual(calls, ['openrouter.fake', 'deepseek.fake', 'groq.fake']);
  assert.equal(vault.getKey(ids.openrouter).status.state, 'no_credits');
  assert.equal(vault.getKey(ids.deepseek).status.state, 'no_credits');
});

test('Anthropic 400 "credit balance is too low" and 403 billing errors fail over and are not marked invalid', async () => {
  reset();
  vault.setChain([{ keyId: ids.anthropic, model: 'claude-haiku-4-5' }, { keyId: ids.openai, model: 'gpt-4o-mini' }, { keyId: ids.groq, model: 'llama' }]);
  behaviour['anthropic.fake'] = () => jsonRes(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } });
  behaviour['openai.fake'] = () => jsonRes(403, { error: { message: 'Billing hard limit has been reached', type: 'billing_error' } });
  behaviour['groq.fake'] = OK;
  const r = await post();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-provider'), 'groq');
  assert.deepEqual(calls, ['anthropic.fake', 'openai.fake', 'groq.fake']);
  assert.equal(vault.getKey(ids.anthropic).status.state, 'no_credits');
  assert.equal(vault.getKey(ids.openai).status.state, 'no_credits', '403 billing is out of credits, not a bad key');
});

test('every provider out of credits returns the last error with the attempt count', async () => {
  reset();
  vault.setChain([{ keyId: ids.openai, model: 'm' }, { keyId: ids.openrouter, model: 'm' }]);
  behaviour['openai.fake'] = () => jsonRes(429, { error: { code: 'insufficient_quota', message: 'quota' } });
  behaviour['openrouter.fake'] = () => jsonRes(402, { error: { message: 'Insufficient credits' } });
  const r = await post();
  assert.equal(r.status, 402);
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
});

test('failure classification', () => {
  assert.equal(classifyFailure(402, ''), 'no_credits');
  assert.equal(classifyFailure(429, '{"error":{"code":"insufficient_quota"}}'), 'no_credits');
  assert.equal(classifyFailure(429, '{"error":"Rate limit reached for requests"}'), 'rate_limited');
  assert.equal(classifyFailure(400, 'Your credit balance is too low to access the Anthropic API'), 'no_credits');
  assert.equal(classifyFailure(400, 'unknown model'), 'request');
  assert.equal(classifyFailure(403, 'billing_not_active'), 'no_credits');
  assert.equal(classifyFailure(403, 'invalid api key'), 'auth');
  assert.equal(classifyFailure(401, 'out of credits'), 'auth');
  assert.equal(classifyFailure(503, ''), 'server');
});
