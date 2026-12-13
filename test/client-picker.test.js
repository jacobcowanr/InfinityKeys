import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const app = readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');

test('the two panels use one client chooser each without duplicate dropdowns', () => {
  assert.doesNotMatch(app, /agentClientSelect|mcpClientSelect/);
  assert.match(app, /clientPicker\('agentPick', r\.agents\.filter\(a => a\.id !== 'generic'\)\)/);
  assert.match(app, /otherClientButton\('agentPick', generic,/);
  assert.match(app, /clientPicker\('mcpPick', MCP_CLIENTS\)/);
  assert.match(app, /<select id="agentBase"/, 'gateway address choice remains independent');
});

test('Claude Desktop, Cursor and the general client reuse known JSON without a lone Windsurf card', () => {
  assert.match(app, /id: 'json', name: 'Claude Desktop'/);
  assert.match(app, /id: 'cursorJson', name: 'Cursor', snippetId: 'json'/);
  assert.doesNotMatch(app, /windsurfJson/);
  assert.match(app, /id: 'otherMcp', name: 'Connect another MCP client', snippetId: 'json'/);
  assert.match(app, /mcp-client-btn mcp-other-btn/);
  assert.match(app, /snippets\?\.\[c\.snippetId \|\| c\.id\]/);
});

test('client marks resolve to bundled PNGs or a plain local badge', async () => {
  const { clientBrand } = await import('../src/renderer/client-brands.js');
  for (const id of ['claude-code','claudeCode','codex','codexToml','gemini-cli','gemini','cursor',
    'cursorJson','hermes','hermesYaml','openclaw','opencode','grokToml','zcode',
    'aider','continue','cline','antigravity','json']) {
    const mark = clientBrand(id);
    assert.match(mark.src, /^assets\/clients\/[a-z]+\.png$/);
    const bytes = readFileSync(new URL(`../src/renderer/${mark.src}`, import.meta.url));
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(bytes.length < 32768);
  }
  assert.deepEqual(clientBrand('dsh'), { text: 'DSH' });
  assert.deepEqual(clientBrand('otherMcp'), { text: 'MCP' });
  assert.deepEqual(clientBrand('toString'), { text: 'API' });
});

test('named clients sort alphabetically with adjacent Claude cards and generic setup last', async () => {
  const { orderClientCards } = await import('../src/renderer/client-brands.js');
  const clients = [
    { id: 'claudeCode', name: 'Claude Code' }, { id: 'json', name: 'Claude Desktop' },
    { id: 'antigravity', name: 'Antigravity' }, { id: 'generic', name: 'Any chat-API client' },
  ];
  assert.deepEqual(orderClientCards(clients).map(c => c.id), ['antigravity', 'claudeCode', 'json', 'generic']);
  assert.equal(clients[0].id, 'claudeCode');
});
