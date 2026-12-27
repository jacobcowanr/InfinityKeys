// Explicit local check, not part of npm test: runs the exact setup text each Team Members preset copies, with that
// member's own key, against this gateway and a mock provider. Fresh homes, fixture keys, and every address other than
// 127.0.0.1 goes to a dead proxy, so nothing can reach a real provider or a real login.
//   IK_PY_OPENAI=<python> (openai-agents, agent-framework-openai, langgraph, langchain-openai)  IK_PY_ADK=<python> (google-adk, litellm)
//   IK_PY_CREWAI=<python> (crewai)  IK_CLAUDE_BIN=<path>
//   node --test test/connection-presets.integration.mjs      Anything not installed is skipped and says so.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { tempHome, mockServer } from './helpers.js';

let vault, gateway, base, upstream, workflowSnippet, usageSummary, lastRequests, searchAudit, checkWorkflowConnection;
const has = bin => !!bin && spawnSync(bin, ['--version'], { stdio: 'ignore', timeout: 30000 }).status === 0;
const { IK_PY_OPENAI: pyOpenai, IK_PY_ADK: pyAdk, IK_PY_CREWAI: pyCrew, IK_CLAUDE_BIN: claude = 'claude' } = process.env;

before(async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  ({ workflowSnippet, checkWorkflowConnection } = await import('../src/core/workflow-connections.js'));
  ({ usageSummary } = await import('../src/core/usage.js')); ({ lastRequests, searchAudit } = await import('../src/core/audit.js'));
  upstream = await mockServer((req, body) => {
    const chunk = (delta, end = null, extra = {}) => `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture-model', choices: [{ index: 0, delta, finish_reason: end }], ...extra })}\n\n`;
    if (JSON.parse(body || '{}').stream) return { headers: { 'content-type': 'text/event-stream' }, stream: [chunk({ role: 'assistant', content: 'ready' }), chunk({}, 'stop', { usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 } }), 'data: [DONE]\n\n'] };
    return { body: { id: 'fixture', object: 'chat.completion', created: 1, model: 'fixture-model', choices: [{ index: 0, message: { role: 'assistant', content: 'ready' }, finish_reason: 'stop' }], usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 } } };
  });
  vault = new Vault().init();
  const k = vault.addKey({ provider: 'custom', name: 'Fixture', secret: 'fixture-upstream', baseUrl: `${upstream.url}/v1` });
  vault.setStatus(k.id, { state: 'valid' }); vault.setChain([{ keyId: k.id, model: 'fixture-model' }]);
  gateway = createGateway({ vault }); base = `http://127.0.0.1:${await gateway.start(0)}`;
});
after(async () => { await gateway?.stop(); await upstream?.close(); });

async function run(id, bin, plan) {
  const { key, scoped } = vault.createScopedKey({ label: `Preset ${id}`, client: id });
  assert.equal((await checkWorkflowConnection({ baseUrl: base, key, data: vault.read() })).status, 'ready');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ik-preset-${id}-`)), before = upstream.seen.length;
  const { args, env = {}, input = '' } = plan(workflowSnippet(id, { baseUrl: base, key }).text, dir, key);
  const dead = 'http://127.0.0.1:9';
  const clean = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, USER: 'fixture', LANG: 'en_US.UTF-8', XDG_CONFIG_HOME: `${dir}/config`, XDG_DATA_HOME: `${dir}/data`, XDG_CACHE_HOME: `${dir}/cache`, XDG_STATE_HOME: `${dir}/state`,
    HTTP_PROXY: dead, HTTPS_PROXY: dead, http_proxy: dead, https_proxy: dead, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', OTEL_SDK_DISABLED: 'true', CREWAI_DISABLE_TELEMETRY: 'true', ...env };
  const { code, out } = await new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env: clean, cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] }); let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 110000);
    child.stdout.on('data', b => { out += b; }); child.stderr.on('data', b => { out += b; });
    child.once('error', reject); child.once('close', code => { clearTimeout(timer); resolve({ code, out }); }); child.stdin.end(input);
  });
  const said = out.replaceAll(key, 'ik-[key]').slice(-1500);
  assert.equal(code, 0, `${id} exited ${code}: ${said}`); assert.match(out, /ready/, said);
  assert.ok(upstream.seen.length > before, 'the request reached the mock provider');
  assert.ok(upstream.seen.every(r => !JSON.stringify(r).includes(key)), 'the member key never goes upstream');
  // A client may leave as soon as the reply ends, a moment before the gateway has written the request down.
  let last; for (let i = 0; i < 40 && !last?.ok; i++) { last = lastRequests([scoped.id])[scoped.id]; if (!last?.ok) await new Promise(r => setTimeout(r, 50)); }
  assert.ok(last?.ok, `${id}: the last request was answered; got ${JSON.stringify(searchAudit({ agent: scoped.id }).map(e => [e.event, e.path, e.status, e.reason]))}; said: ${said}`);
  const month = usageSummary('month'); assert.ok(month.byAgent[scoped.id].requests >= 1); assert.ok(month.speedByAgent[scoped.id].measured >= 1, 'timed for this member');
  vault.revokeScopedKey(scoped.id);
  assert.equal((await checkWorkflowConnection({ baseUrl: base, key, data: vault.read() })).status, 'key_rejected');
}

/** The copied text as a user would use it: .env loaded by the shell, the rest as the program, plus one request. */
const python = tail => (text, dir) => {
  const [dotenv, ...code] = text.split('\n\n');
  fs.writeFileSync(`${dir}/main.py`, `${code.join('\n\n')}\n${tail}\n`);
  return { args: ['main.py'], env: Object.fromEntries(dotenv.split('\n').filter(l => !l.startsWith('#')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) };
};
const exported = text => Object.fromEntries([...text.matchAll(/^export (\w+)=(.+)$/gm)].map(m => [m[1], m[2]]));
const cases = [
  ['langgraph', pyOpenai, python('print(graph.invoke({"messages": [("user", "Reply with OK")]})["messages"][-1].content)\nprint(llm.invoke("Reply with OK").content)')],
  ['openai-agents', pyOpenai, python('print(Runner.run_sync(agent, "Reply with OK").final_output)')],
  ['ms-agent-framework', pyOpenai, python('print(asyncio.run(agent.run("Reply with OK")))')],
  ['google-adk', pyAdk, python(`import asyncio
from google.adk.runners import InMemoryRunner
from google.genai import types
async def go():
    r = InMemoryRunner(agent=root_agent, app_name="app")
    s = await r.session_service.create_session(app_name="app", user_id="u")
    async for e in r.run_async(user_id="u", session_id=s.id, new_message=types.Content(role="user", parts=[types.Part(text="Reply with OK")])):
        if e.content: print(e.content.parts[0].text)
asyncio.run(go())`)],
  ['crewai', pyCrew, python('print(agent.kickoff("Reply with OK"))')],
  ['claude-code', claude, text => ({ args: ['-p', 'Reply with ready', '--output-format', 'text'], env: { ...exported(text), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } })],
  ['codex', 'codex', (text, dir) => { fs.mkdirSync(`${dir}/.codex`); fs.writeFileSync(`${dir}/.codex/config.toml`, text.split('# shell profile')[0]);
    return { args: ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', 'Reply with ready'], env: { ...exported(text), CODEX_HOME: `${dir}/.codex` } }; }],
  ['gemini-cli', 'gemini', (text, dir) => { fs.mkdirSync(`${dir}/.gemini`); fs.writeFileSync(`${dir}/.gemini/settings.json`, JSON.stringify({ security: { auth: { selectedType: 'gemini-api-key' } }, privacy: { usageStatisticsEnabled: false } }));
    return { args: ['--skip-trust', '-p', 'Reply with ready'], env: exported(text) }; }],
  ['hermes', 'hermes', (text, dir) => { const [, dotenv, yaml] = /file\):\n(.+?)\n\n# Merge.*?\n(.+?)\n# Launch/s.exec(text);
    fs.writeFileSync(`${dir}/.env`, dotenv, { mode: 0o600 }); fs.writeFileSync(`${dir}/config.yaml`, yaml);
    return { args: ['chat', '--provider', 'infinitykeys', '-m', 'auto', '--query-file', '-', '--oneshot', '-Q', '--max-turns', '1'], env: { HERMES_HOME: dir }, input: 'Reply with ready' }; }],
  ['opencode', 'opencode', (text, dir) => { fs.mkdirSync(`${dir}/config/opencode`, { recursive: true }); fs.writeFileSync(`${dir}/config/opencode/opencode.json`, text);
    return { args: ['run', '--format', 'json', 'Reply with ready'] }; }]
];
// Separate homes and separate keys, so they can run at the same time.
test('every copied setup gets a reply with its own key', { concurrency: 4 }, async t => {
  await Promise.all(cases.map(([id, bin, plan]) => t.test(id, { timeout: 120000, skip: has(bin) ? false : `${id} is not installed here` }, () => run(id, bin, plan))));
});
