// Copy-ready MCP snippets for each client in Agent Workspace → Advanced → Connect an agent.
// Formats verified against each client's docs (Codex/Grok TOML, OpenCode local, Gemini trust, Antigravity, ZCode, DSH plugin).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mcpSnippets } from '../src/agent/monitor.js';

test('every named client has a snippet in its own format', () => {
  const s = mcpSnippets();
  for (const k of ['hermesYaml', 'claudeCode', 'json', 'codexToml', 'grokToml', 'opencode', 'gemini', 'antigravity', 'zcode', 'dshYaml']) {
    assert.ok(typeof s[k] === 'string' && s[k].length > 10, k);
  }
  // Codex and Grok Build share the [mcp_servers.<name>] TOML shape, in different files.
  for (const k of ['codexToml', 'grokToml']) {
    assert.match(s[k], /\[mcp_servers\.infinitykeys\]/, k);
    assert.match(s[k], /command = "/, k);
  }
  // OpenCode: local server with the launch command as an argv array.
  const oc = JSON.parse(s.opencode);
  assert.equal(oc.mcp.infinitykeys.type, 'local');
  assert.ok(Array.isArray(oc.mcp.infinitykeys.command) && oc.mcp.infinitykeys.command.length >= 2);
  // Gemini CLI: mcpServers entry, trusted.
  const gem = JSON.parse(s.gemini);
  assert.equal(gem.mcpServers.infinitykeys.trust, true);
  assert.ok(gem.mcpServers.infinitykeys.command);
  // Antigravity: the standard mcpServers object (its mcp_config.json schema).
  assert.deepEqual(JSON.parse(s.antigravity), JSON.parse(s.json));
  // ZCode: mcp.servers object map in ~/.zcode/cli/config.json.
  const zc = JSON.parse(s.zcode);
  assert.ok(zc.mcp.servers.infinitykeys.command);
  assert.ok(Array.isArray(zc.mcp.servers.infinitykeys.args));
  // DSH: an MCP-client plugin entry for the DeepSeek Harness.
  assert.match(s.dshYaml, /name: '@deepseek-ai\/dsh-mcp-client'/);
  assert.match(s.dshYaml, /serverName: infinitykeys/);
  assert.match(s.dshYaml, /transport: stdio/);
});
