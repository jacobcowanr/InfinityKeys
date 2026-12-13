import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentSnippet, agentSnippets } from '../src/core/agents.js';
import { clientBrand } from '../src/renderer/client-brands.js';

const key = 'fixture-universal-key-00000001';
const baseUrl = 'http://127.0.0.1:8790';

test('OpenClaw setup registers a single OpenAI-compatible provider without replacing defaults', () => {
  const snippet = agentSnippet('openclaw', { baseUrl, key });
  const config = JSON.parse(snippet.text);
  assert.deepEqual(Object.keys(config), ['models']);
  assert.deepEqual(Object.keys(config.models.providers), ['infinitykeys']);
  const provider = config.models.providers.infinitykeys;
  assert.equal(provider.baseUrl, baseUrl + '/v1');
  assert.equal(provider.api, 'openai-completions');
  assert.equal(provider.apiKey, key);
  assert.equal(provider.models[0].id, 'auto');
  assert.ok(!('cost' in provider.models[0]), 'do not claim that requests routed by InfinityKeys are free');
  assert.match(snippet.note, /infinitykeys\/auto/);
});

test('OpenClaw is listed as an agent with its local logo and a masked key', () => {
  const card = agentSnippets({ baseUrl, key }).find(entry => entry.id === 'openclaw');
  assert.ok(card, 'OpenClaw appears in the agent list');
  assert.equal(card.name, 'OpenClaw');
  assert.equal(clientBrand(card.id).src, 'assets/clients/openclaw.png');
  assert.ok(!card.text.includes(key));
  assert.match(JSON.parse(card.text).models.providers.infinitykeys.apiKey, /…/);
});
