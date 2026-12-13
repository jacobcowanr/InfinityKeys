import test from 'node:test';
import assert from 'node:assert/strict';
import { ZAI_MCP_SERVICES, jsonSchemaToZod, resolveZaiKey, zaiToolName } from '../src/core/zai.js';

test('Z.ai MCP exposes its three official services with fixed HTTPS endpoints', () => {
  assert.deepEqual(ZAI_MCP_SERVICES.map(s => s.id), ['web_search', 'web_reader', 'vision']);
  assert.equal(ZAI_MCP_SERVICES[0].url, 'https://api.z.ai/api/mcp/web_search_prime/mcp');
  assert.equal(ZAI_MCP_SERVICES[1].url, 'https://api.z.ai/api/mcp/web_reader/mcp');
  assert.equal(ZAI_MCP_SERVICES[2].transport, 'stdio');
});

test('Z.ai key selection only uses active Z.ai provider keys and requires an explicit choice when multiple exist', () => {
  const keys = [
    { id: 'z1', provider: 'zhipu', secret: 'one' },
    { id: 'z2', provider: 'zhipu', secret: 'two' },
    { id: 'old', provider: 'zhipu', secret: 'old', lifecycle: 'superseded' },
    { id: 'other', provider: 'openai', secret: 'other' }
  ];
  assert.equal(resolveZaiKey(keys), null);
  assert.equal(resolveZaiKey(keys, 'z2')?.secret, 'two');
  assert.equal(resolveZaiKey(keys, 'old'), null);
  assert.equal(resolveZaiKey([keys[0]])?.id, 'z1');
});

test('Z.ai MCP tool names are namespaced and sanitized', () => {
  assert.equal(zaiToolName('web_search', 'webSearchPrime'), 'zai_web_search_websearchprime');
  assert.equal(zaiToolName('vision', 'read/path !'), 'zai_vision_read_path__');
});

test('remote tool JSON Schema becomes a validating Zod object schema', () => {
  const schema = jsonSchemaToZod({ type: 'object', required: ['toolkit'], properties: {
    toolkit: { type: 'string', enum: ['gmail', 'slack'] },
    limit: { type: 'integer', minimum: 1, maximum: 10 }
  } });
  assert.deepEqual(schema.parse({ toolkit: 'gmail', limit: 3 }), { toolkit: 'gmail', limit: 3 });
  assert.deepEqual(schema.parse({ toolkit: 'slack' }), { toolkit: 'slack' });
  assert.equal(schema.safeParse({ toolkit: 'calendar' }).success, false);
  assert.equal(schema.safeParse({ toolkit: 'gmail', limit: 11 }).success, false);
});
