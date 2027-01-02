// Agent setup (run / configure) and the gateway's Responses API -> Chat Completions translation. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { tempHome, assertMode } from './helpers.js';
import { responsesToChatRequest, chatToResponsesResponse, ChatToResponsesStream, responsesToSse, responsesTranslatable } from '../src/core/responses.js';
import { launchPlan, launchEnv, describePlan, configChange, applyConfigChange, applyHermesSteps, configPath, toolId, KEY_ENV, resolveWinCommand, spawnSpec } from '../src/core/agent-setup.js';
import { agentSnippet } from '../src/core/agents.js';
import { writePrivate, gitWorkTreeOf } from '../src/core/exporter.js';

const KEY = 'ik-test-universal-key-0000000000000000';
const BASE = 'http://127.0.0.1:8790';
const events = (sse) => sse.split('\n\n').filter(Boolean).map(b => JSON.parse(b.split('\n').find(l => l.startsWith('data: ')).slice(6)));

// ---- Responses -> Chat ----

test('a Codex-shaped Responses request becomes a Chat Completions request', () => {
  const { body, custom } = responsesToChatRequest({
    model: 'auto', instructions: 'Be brief.', stream: true, store: false, include: ['reasoning.encrypted_content'], reasoning: { summary: 'auto' },
    max_output_tokens: 500, temperature: 0.2, parallel_tool_calls: true, tool_choice: 'auto',
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Sandbox rules.' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'List files' }, { type: 'input_image', image_url: 'data:image/png;base64,AAA' }] },
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Running ls.' }] },
      { type: 'function_call', call_id: 'call_1', name: 'exec_command', arguments: '{"cmd":"ls"}' },
      { type: 'custom_tool_call', call_id: 'call_2', name: 'apply_patch', input: '*** Begin Patch' },
      { type: 'function_call_output', call_id: 'call_1', output: 'a.txt' },
      { type: 'custom_tool_call_output', call_id: 'call_2', output: [{ type: 'input_text', text: 'patched' }] },
      { role: 'user', content: 'thanks' }
    ],
    tools: [
      { type: 'function', name: 'exec_command', description: 'Run', strict: false, parameters: { type: 'object', properties: { cmd: { type: 'string' } } } },
      { type: 'custom', name: 'apply_patch', description: 'Patch files.', format: { type: 'grammar', syntax: 'lark', definition: 'start: x' } },
      { type: 'namespace', name: 'multi_agent_v1', tools: [{ type: 'function', name: 'spawn_agent', parameters: {} }] },
      { type: 'web_search' }
    ]
  }, 'mock-model');
  assert.equal(body.model, 'mock-model');
  assert.deepEqual(body.messages.map(m => m.role), ['system', 'user', 'assistant', 'tool', 'tool', 'user']);
  assert.equal(body.messages[0].content, 'Be brief.\n\nSandbox rules.');
  assert.equal(body.messages[1].content[1].image_url.url, 'data:image/png;base64,AAA');
  assert.equal(body.messages[2].content, 'Running ls.');
  assert.deepEqual(body.messages[2].tool_calls.map(c => [c.id, c.function.name, c.function.arguments]),
    [['call_1', 'exec_command', '{"cmd":"ls"}'], ['call_2', 'apply_patch', '{"input":"*** Begin Patch"}']]);
  assert.deepEqual(body.messages.slice(3, 5).map(m => [m.tool_call_id, m.content]), [['call_1', 'a.txt'], ['call_2', 'patched']]);
  assert.deepEqual(body.tools.map(t => t.function.name), ['exec_command', 'apply_patch'], 'namespace and web_search left out');
  assert.match(body.tools[1].function.description, /lark grammar:\nstart: x/);
  assert.deepEqual(body.tools[1].function.parameters.required, ['input']);
  assert.deepEqual([...custom], ['apply_patch']);
  assert.equal(body.max_tokens, 500); assert.equal(body.temperature, 0.2); assert.equal(body.tool_choice, 'auto'); assert.equal(body.parallel_tool_calls, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
  for (const k of ['store', 'include', 'reasoning', 'input', 'instructions', 'max_output_tokens']) assert.ok(!(k in body), `${k} not sent`);
});

test('plain string input, a json_schema format and a named tool choice', () => {
  const { body } = responsesToChatRequest({ input: 'hi', text: { format: { type: 'json_schema', name: 'out', schema: { type: 'object' }, strict: true } },
    tools: [{ type: 'function', name: 'f' }], tool_choice: { type: 'function', name: 'f' } }, 'm');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hi' }]);
  assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'out', schema: { type: 'object' }, strict: true } });
  assert.deepEqual(body.tool_choice, { type: 'function', function: { name: 'f' } });
  assert.ok(!responsesTranslatable({ previous_response_id: 'resp_1' }));
  assert.ok(responsesTranslatable({ input: 'x' }));
});

test('a chat answer becomes a Responses answer (text, function call, custom call, cut short)', () => {
  const r = chatToResponsesResponse({ choices: [{ finish_reason: 'tool_calls', message: { content: 'ok', tool_calls: [
    { id: 'c1', function: { name: 'exec_command', arguments: '{"cmd":"ls"}' } }, { id: 'c2', function: { name: 'apply_patch', arguments: '{"input":"P"}' } }] } }],
    usage: { prompt_tokens: 10, completion_tokens: 4 } }, 'auto', new Set(['apply_patch']));
  assert.equal(r.object, 'response'); assert.equal(r.status, 'completed'); assert.equal(r.model, 'auto');
  assert.deepEqual(r.output.map(o => o.type), ['message', 'function_call', 'custom_tool_call']);
  assert.equal(r.output[0].content[0].text, 'ok');
  assert.deepEqual([r.output[1].call_id, r.output[1].arguments], ['c1', '{"cmd":"ls"}']);
  assert.deepEqual([r.output[2].call_id, r.output[2].input], ['c2', 'P']);
  assert.deepEqual([r.usage.input_tokens, r.usage.output_tokens, r.usage.total_tokens], [10, 4, 14]);
  const cut = chatToResponsesResponse({ choices: [{ finish_reason: 'length', message: { content: 'par' } }] }, 'm');
  assert.equal(cut.status, 'incomplete'); assert.deepEqual(cut.incomplete_details, { reason: 'max_output_tokens' });
});

const chunk = (delta, extra = {}) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, ...extra }] })}\n\n`;

test('a chat stream becomes Responses stream events, split anywhere', () => {
  const s = new ChatToResponsesStream('auto', new Set(['apply_patch']));
  const raw = chunk({ role: 'assistant', content: 'Hel' }) + chunk({ content: 'lo' })
    + chunk({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'exec_command', arguments: '{"cmd":' } }] })
    + chunk({ tool_calls: [{ index: 0, function: { arguments: '"ls"}' } }] })
    + chunk({ tool_calls: [{ index: 1, id: 'c2', function: { name: 'apply_patch', arguments: '{"input":"P' } }] })
    + chunk({ tool_calls: [{ index: 1, function: { arguments: 'Q"}' } }] })
    + chunk({}, { finish_reason: 'tool_calls' }) + `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`;
  let out = '';
  for (let i = 0; i < raw.length; i += 7) out += s.feed(Buffer.from(raw.slice(i, i + 7)));
  out += s.end();
  const ev = events(out);
  assert.deepEqual(ev.map(e => e.sequence_number), ev.map((_, i) => i), 'numbered in order');
  assert.equal(ev[0].type, 'response.created'); assert.equal(ev.at(-1).type, 'response.completed');
  assert.equal(ev.filter(e => e.type === 'response.output_text.delta').map(e => e.delta).join(''), 'Hello');
  assert.equal(ev.filter(e => e.type === 'response.function_call_arguments.delta').map(e => e.delta).join(''), '{"cmd":"ls"}');
  const done = ev.filter(e => e.type === 'response.output_item.done').map(e => e.item);
  assert.deepEqual(done.map(i => i.type), ['message', 'function_call', 'custom_tool_call']);
  assert.equal(done[2].input, 'PQ', 'custom tool input unwrapped');
  const final = ev.at(-1).response;
  assert.deepEqual(final.output.map(o => o.type), ['message', 'function_call', 'custom_tool_call']);
  assert.deepEqual([final.usage.input_tokens, final.usage.output_tokens], [7, 3]);
  assert.equal(s.feed(chunk({ content: 'late' })), '', 'nothing after the end');
});

test('a stream error becomes response.failed; a cut-short stream ends incomplete', () => {
  const f = new ChatToResponsesStream('m');
  const ev = events(f.feed(chunk({ content: 'a' }) + `data: ${JSON.stringify({ error: { message: 'boom' } })}\n\n`));
  assert.equal(ev.at(-1).type, 'response.failed'); assert.equal(ev.at(-1).response.error.message, 'boom');
  const l = new ChatToResponsesStream('m');
  const ev2 = events(l.feed(chunk({ content: 'a' }) + chunk({}, { finish_reason: 'length' }) + 'data: [DONE]\n\n'));
  assert.equal(ev2.at(-1).type, 'response.incomplete');
});

test('a whole Responses answer replays as stream events', () => {
  const r = chatToResponsesResponse({ choices: [{ message: { content: 'hi', tool_calls: [{ id: 'c', function: { name: 'f', arguments: '{}' } }] } }] }, 'm');
  const ev = events(responsesToSse(r));
  assert.deepEqual(ev.map(e => e.type).filter(t => /created|delta|item.done|completed/.test(t)),
    ['response.created', 'response.output_text.delta', 'response.output_item.done', 'response.output_item.done', 'response.completed']);
});

// ---- Through the gateway ----

let home, v, gw, base, mock, seen = [];
before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  mock = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
    const body = b ? JSON.parse(b) : {}; const who = q.url.split('/')[1]; seen.push(`${who}:${q.url.slice(who.length + 1)}`);
    if (q.url.endsWith('/responses')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'response', id: 'resp_native', output: [] })); }
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      return res.end(chunk({ role: 'assistant', content: 'streamed' }) + chunk({}, { finish_reason: 'stop' }) + 'data: [DONE]\n\n');
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: `answer from ${body.model}` } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }));
  }); });
  const port = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  v = new Vault().init();
  const add = (name, provider) => v.addKey({ name, provider, secret: `test-fake-${name}-000000000000000000`, baseUrl: `http://127.0.0.1:${port}/${name}/v1` }).id;
  v.setChain([{ keyId: add('groq1', 'groq'), model: 'llama-x' }, { keyId: add('oai', 'openai'), model: 'gpt-x' }]);
  const { createGateway } = await import('../src/core/gateway.js');
  gw = createGateway({ vault: v });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); mock.closeAllConnections(); mock.close(); fs.rmSync(home, { recursive: true, force: true }); });

const responses = (body) => fetch(`${base}/v1/responses`, { method: 'POST', headers: { authorization: `Bearer ${v.getSettings().universalKey}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('gateway: /v1/responses is translated for a chat key, and answered as a Responses object', async () => {
  seen = [];
  const r = await responses({ model: 'auto', input: 'hi' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-translated'), 'chat');
  const j = await r.json();
  assert.equal(j.object, 'response'); assert.equal(j.output[0].content[0].text, 'answer from llama-x');
  assert.deepEqual(seen, ['groq1:/v1/chat/completions']);
});

test('gateway: a streamed /v1/responses request gets Responses stream events', async () => {
  seen = [];
  const r = await responses({ model: 'auto', input: 'hi', stream: true });
  assert.match(r.headers.get('content-type'), /event-stream/);
  const ev = events(await r.text());
  assert.equal(ev.at(-1).type, 'response.completed');
  assert.equal(ev.find(e => e.type === 'response.output_text.delta').delta, 'streamed');
});

test('gateway: OpenAI keys still get /v1/responses as-is, and stored-response requests skip chat keys', async () => {
  seen = [];
  const r = await responses({ model: 'auto', input: 'hi', previous_response_id: 'resp_1' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).id, 'resp_native');
  assert.deepEqual(seen, ['oai:/v1/responses'], 'the chat key was skipped, not sent a request it cannot answer');
});

// ---- run ----

test('run plans: the key travels in the environment, never on the command line (including Hermes)', () => {
  for (const tool of ['claude', 'codex', 'opencode', 'aider', 'qwen', 'goose', 'hermes']) {
    const p = launchPlan(tool, { baseUrl: BASE, key: KEY });
    assert.ok(!p.args.join(' ').includes(KEY), `${tool}: key not in args`);
    if (tool === 'hermes') { assert.equal(p.env.set[KEY_ENV], undefined); assert.ok(p.env.unset.includes(KEY_ENV)); }
    else assert.equal(p.env.set[KEY_ENV], KEY);
  }
  const claude = launchPlan('claude', { baseUrl: BASE, key: KEY, args: ['-p', 'hi'] });
  assert.equal(claude.env.set.ANTHROPIC_BASE_URL, `${BASE}/anthropic`); assert.deepEqual(claude.env.unset, ['ANTHROPIC_API_KEY']);
  assert.deepEqual(claude.args, ['-p', 'hi']);
  const env = launchEnv(claude, { ANTHROPIC_API_KEY: 'real', PATH: '/bin' });
  assert.ok(!('ANTHROPIC_API_KEY' in env)); assert.equal(env.PATH, '/bin');
  const codex = launchPlan('codex', { baseUrl: BASE, key: KEY, model: 'ik:fast', args: ['exec', 'hi'] });
  assert.match(codex.args[1], /^model_providers\.infinitykeys=\{ name='InfinityKeys', base_url='http:\/\/127\.0\.0\.1:8790\/v1', env_key='INFINITYKEYS_API_KEY', wire_api='responses' \}$/);
  assert.deepEqual(codex.args.slice(2), ['-c', "model_provider='infinitykeys'", '-m', 'ik:fast', 'exec', 'hi']);
  assert.deepEqual(launchPlan('opencode', { baseUrl: BASE, key: KEY }).args, ['--standalone']);
  assert.deepEqual(launchPlan('opencode', { baseUrl: BASE, key: KEY, args: ['run', 'hi'] }).args, ['run', '--standalone', 'hi']);
  const oc = JSON.parse(launchPlan('opencode', { baseUrl: BASE, key: KEY }).env.set.OPENCODE_CONFIG_CONTENT);
  assert.equal(oc.provider.infinitykeys.options.apiKey, `{env:${KEY_ENV}}`); assert.equal(oc.model, 'infinitykeys/auto');
  assert.ok(!launchPlan('hermes', { baseUrl: BASE, key: KEY }).args.includes('--api-key'));
  assert.equal(launchPlan('hermes', { baseUrl: BASE, key: KEY }).env.set.OPENAI_API_KEY, KEY);
  assert.equal(launchEnv(launchPlan('hermes', { baseUrl: BASE, key: KEY }), { [KEY_ENV]: KEY })[KEY_ENV], undefined, 'the redundant IK credential is not inherited by Hermes tools');
  assert.equal(launchPlan('goose', { baseUrl: BASE, key: KEY }).env.set.OPENAI_HOST, BASE);
  const any = launchPlan('other', { baseUrl: BASE, key: KEY, args: ['python', 'app.py'] });
  assert.deepEqual([any.bin, any.args], ['python', ['app.py']]); assert.equal(any.env.set.OPENAI_BASE_URL, `${BASE}/v1`);
  assert.ok(!describePlan(codex, KEY, 'ik-te…0000').includes(KEY));
  assert.equal(toolId('Claude-Code'), 'claude'); assert.equal(toolId('nope'), null);
});

// ---- configure ----

test('configure codex writes its own profile file, never config.toml, and removes only its own file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-codex-'));
  const env = { CODEX_HOME: dir };
  fs.writeFileSync(path.join(dir, 'config.toml'), 'model = "gpt-6"\n');
  const ch = configChange('codex', { baseUrl: BASE, key: KEY, env });
  assert.equal(ch.file, path.join(dir, 'infinitykeys.config.toml')); assert.equal(ch.use, 'codex -p infinitykeys');
  const r = applyConfigChange(ch, { gitWorkTreeOf, writePrivate });
  assert.equal(r.backup, null);
  const text = fs.readFileSync(ch.file, 'utf8');
  assert.match(text, /wire_api = "responses"/); assert.match(text, new RegExp(`experimental_bearer_token = "${KEY}"`));
  assertMode(ch.file, 0o600, 'holds the key');
  assert.equal(fs.readFileSync(path.join(dir, 'config.toml'), 'utf8'), 'model = "gpt-6"\n', 'main config untouched');
  const again = applyConfigChange(configChange('codex', { baseUrl: BASE, key: KEY, model: 'ik:best', env }), { gitWorkTreeOf, writePrivate });
  assert.ok(again.backup && fs.existsSync(again.backup)); assertMode(again.backup, 0o600, 'the backup holds the key too');
  const rm = applyConfigChange(configChange('codex', { baseUrl: BASE, key: KEY, remove: true, env }), { gitWorkTreeOf, writePrivate });
  assert.ok(rm.removed && !fs.existsSync(ch.file));
  assert.ok(applyConfigChange(configChange('codex', { baseUrl: BASE, key: KEY, remove: true, env }), { gitWorkTreeOf, writePrivate }).unchanged);
  fs.writeFileSync(ch.file, 'model = "mine"\n');
  assert.throws(() => configChange('codex', { baseUrl: BASE, key: KEY, env }), /wasn't written by InfinityKeys/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('configure claude and opencode merge into the existing file and undo only their part', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-cfg-'));
  const env = { HOME: dir };
  const claudeFile = configPath('claude', env);
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(claudeFile, JSON.stringify({ model: 'opus', env: { FOO: '1' } }));
  applyConfigChange(configChange('claude', { baseUrl: BASE, key: KEY, env }), { gitWorkTreeOf, writePrivate });
  let j = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  assert.deepEqual(j, { model: 'opus', env: { FOO: '1', ANTHROPIC_BASE_URL: `${BASE}/anthropic`, ANTHROPIC_AUTH_TOKEN: KEY } });
  applyConfigChange(configChange('claude', { baseUrl: BASE, key: KEY, remove: true, env }), { gitWorkTreeOf, writePrivate });
  assert.deepEqual(JSON.parse(fs.readFileSync(claudeFile, 'utf8')), { model: 'opus', env: { FOO: '1' } });

  const ocFile = configPath('opencode', env);
  assert.equal(ocFile, path.join(dir, '.config', 'opencode', 'opencode.json'));
  applyConfigChange(configChange('opencode', { baseUrl: BASE, key: KEY, setDefault: true, env }), { gitWorkTreeOf, writePrivate });
  j = JSON.parse(fs.readFileSync(ocFile, 'utf8'));
  assert.equal(j.provider.infinitykeys.options.baseURL, `${BASE}/v1`); assert.equal(j.model, 'infinitykeys/auto');
  j.mcp = { servers: { x: {} } }; fs.writeFileSync(ocFile, JSON.stringify(j));
  applyConfigChange(configChange('opencode', { baseUrl: BASE, key: KEY, remove: true, env }), { gitWorkTreeOf, writePrivate });
  assert.deepEqual(JSON.parse(fs.readFileSync(ocFile, 'utf8')), { $schema: 'https://opencode.ai/config.json', mcp: { servers: { x: {} } } });

  fs.writeFileSync(ocFile, '{ // a comment\n}');
  assert.throws(() => configChange('opencode', { baseUrl: BASE, key: KEY, env }), /isn't plain JSON/);
  assert.throws(() => configChange('aider', { baseUrl: BASE, key: KEY, env }), /infinitykeys run aider/);
  // Never write the key into a git work tree.
  fs.mkdirSync(path.join(dir, '.git'));
  fs.rmSync(ocFile);
  assert.throws(() => applyConfigChange(configChange('opencode', { baseUrl: BASE, key: KEY, env }), { gitWorkTreeOf, writePrivate }), /git work tree/);
  assert.ok(!fs.existsSync(ocFile));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI: run and configure print plans with the key masked, and run refuses when the gateway is down', () => {
  const cli = path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-cli-'));
  const env = { ...process.env, HOME: dir, CODEX_HOME: path.join(dir, 'codex'), INFINITYKEYS_HOME: path.join(dir, 'ik'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_GATEWAY_PORT: '1' };
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8', env });
  const key = (() => { const r = run('configure', 'codex', '--print'); assert.equal(r.status, 0, r.stderr); return r.stdout; })();
  assert.match(key, /experimental_bearer_token = "ik/); assert.match(key, /…/, 'masked');
  assert.ok(!fs.existsSync(path.join(dir, 'codex', 'infinitykeys.config.toml')), '--print writes nothing');
  const p = run('run', 'codex', '--print', '--', 'exec', 'hi');
  assert.equal(p.status, 0, p.stderr); assert.match(p.stdout, /INFINITYKEYS_API_KEY='?ik.{0,6}…/); assert.match(p.stdout, /codex -c .* exec hi$/m);
  for (const args of [['--profile', 'headless'], ['--profile=headless']]) {
    const dsh = run('run', 'dsh', '--profile', 'default', '--print', '--', ...args);
    assert.equal(dsh.status, 0, dsh.stderr);
    assert.ok(dsh.stdout.trim().endsWith(`dsh ${args.join(' ')}`));
    const own = run('run', 'dsh', '--print', '--', ...args);
    assert.equal(own.status, 0, own.stderr);
    assert.ok(own.stdout.trim().endsWith(`dsh ${args.join(' ')}`), 'the child flag is preserved, not used to pick a vault');
  }
  const down = run('run', 'codex');
  assert.equal(down.status, 1); assert.match(down.stderr, /gateway isn't answering/);
  const bad = run('run', 'notatool');
  assert.equal(bad.status, 1); assert.match(bad.stderr, /Unknown tool "notatool"/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- configure hermes: Hermes's own `hermes config` commands, never a YAML edit of ours ----

test('configure hermes: an infinitykeys provider through hermes config set; --default makes it the main model', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-hermes-'));
  const env = { HERMES_HOME: dir };
  assert.equal(configPath('hermes', env), path.join(dir, 'config.yaml'));
  const add = configChange('hermes', { baseUrl: BASE, key: KEY, model: 'ik:fast', env });
  assert.deepEqual(add.steps, [
    ['config', 'set', 'providers.infinitykeys.name', 'InfinityKeys'],
    ['config', 'set', 'providers.infinitykeys.base_url', `${BASE}/v1`],
    ['config', 'set', 'providers.infinitykeys.model', 'ik:fast'],
    ['config', 'set', 'providers.infinitykeys.api_key', '${HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY}'],
    ['config', 'set', 'model.provider', 'infinitykeys'], ['config', 'set', 'model.default', 'ik:fast']]);
  assert.match(add.use, /Hermes's main model/);
  const def = configChange('hermes', { baseUrl: BASE, key: KEY, setDefault: true, env });
  assert.deepEqual(def.steps.slice(4), [['config', 'set', 'model.provider', 'infinitykeys'], ['config', 'set', 'model.default', 'auto']]);
  // Already Hermes's main model: a new --model follows it there too, without --default.
  fs.writeFileSync(path.join(dir, 'config.yaml'), 'model:\n  provider: infinitykeys\n  default: auto\n');
  assert.deepEqual(configChange('hermes', { baseUrl: BASE, key: KEY, model: 'm2', env }).steps.at(-1), ['config', 'set', 'model.default', 'm2']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('configure hermes --remove: the key in .env, the provider, and the main model only if it was ours', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-hermes-'));
  const env = { HERMES_HOME: dir }; const file = path.join(dir, 'config.yaml');
  const yaml = (provider) => `_config_version: 56\nmodel:\n  provider: ${provider}\n  default: "auto"  # note\nproviders:\n  other:\n    base_url: https://x.example/v1\n` +
    '  infinitykeys:\n    name: InfinityKeys\n    base_url: http://127.0.0.1:8790/v1\n    api_key: ${HERMES_PROVIDER_INFINITYKEYS_F2459227_API_KEY}\nagent:\n  max_turns: 9\n';
  fs.writeFileSync(file, yaml('infinitykeys'));
  assert.deepEqual(configChange('hermes', { baseUrl: BASE, key: KEY, remove: true, env }).steps, [
    ['config', 'unset', 'HERMES_PROVIDER_INFINITYKEYS_F2459227_API_KEY'], ['config', 'unset', 'providers.infinitykeys'],
    ['config', 'unset', 'model.provider'], ['config', 'unset', 'model.default']]);
  fs.writeFileSync(file, yaml('openrouter'));
  assert.deepEqual(configChange('hermes', { baseUrl: BASE, key: KEY, remove: true, env }).steps.map(a => a[2]),
    ['HERMES_PROVIDER_INFINITYKEYS_F2459227_API_KEY', 'providers.infinitykeys'], 'someone else\'s main model is left alone');
  fs.writeFileSync(file, 'model:\n  provider: openrouter\nproviders:\n  other:\n    base_url: https://x.example/v1\n');
  assert.deepEqual(configChange('hermes', { baseUrl: BASE, key: KEY, remove: true, env }).steps, [], 'nothing of ours');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('configure hermes runs: backs up config.yaml, stops at the first failure, refuses a git work tree', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-hermes-'));
  const env = { HERMES_HOME: dir }; const file = path.join(dir, 'config.yaml');
  fs.writeFileSync(file, 'agent:\n  max_turns: 9\n');
  const ran = [];
  const ok = (args) => { ran.push(args); return { status: 0, stdout: `✓ Set ${args[2]}\n`, stderr: '' }; };
  const r = applyHermesSteps(configChange('hermes', { baseUrl: BASE, key: KEY, env }), { gitWorkTreeOf: () => null, run: ok });
  assert.equal(ran.length, 6); assert.equal(r.output.length, 6);
  assert.deepEqual(ran.at(-1), ['config', 'set', 'model.default', 'auto']);
  assert.equal(fs.readFileSync(r.backup, 'utf8'), 'agent:\n  max_turns: 9\n'); assertMode(r.backup, 0o600);
  ran.length = 0;
  const fail = (args) => (args[2].endsWith('base_url') ? (ran.push(args), { status: 1, stdout: '', stderr: '✗ nope' }) : ok(args));
  assert.throws(() => applyHermesSteps(configChange('hermes', { baseUrl: BASE, key: KEY, env }), { gitWorkTreeOf: () => null, run: fail }), /failed \(exit 1\); the steps after it were not run/);
  assert.equal(ran.length, 2, 'the key step never ran');
  assert.throws(() => applyHermesSteps(configChange('hermes', { baseUrl: BASE, key: KEY, env }), { gitWorkTreeOf: () => '/repo', run: ok }), /git work tree/);
  const missing = () => ({ error: Object.assign(new Error('spawn hermes ENOENT'), { code: 'ENOENT' }) });
  assert.throws(() => applyHermesSteps(configChange('hermes', { baseUrl: BASE, key: KEY, env }), { gitWorkTreeOf: () => null, run: missing }), /isn't installed/);
  assert.equal(applyHermesSteps({ file, steps: [] }, { gitWorkTreeOf: () => '/repo', run: ok }).unchanged, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI: configure hermes --print lists the hermes commands with the key masked', () => {
  const cli = path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-cli-'));
  const env = { ...process.env, HOME: dir, HERMES_HOME: path.join(dir, 'hermes'), INFINITYKEYS_HOME: path.join(dir, 'ik'), INFINITYKEYS_KEYSTORE: 'file' };
  const r = spawnSync(process.execPath, [cli, 'configure', 'hermes', '--default', '--print'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^hermes config set providers\.infinitykeys\.api_key \$\{HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY\}/m);
  assert.match(r.stdout, /^hermes config set model\.provider infinitykeys$/m);
  assert.ok(!/ik-[A-Za-z0-9_-]{20,}/.test(r.stdout), 'the key is never printed whole');
  assert.ok(!fs.existsSync(path.join(dir, 'hermes')), '--print changes nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('run dsh passes only the intended base URL/key and no model flag to DSH', () => {
  for (const alias of ['dsh', 'dssh', 'deepseek-harness']) assert.equal(toolId(alias), 'dsh');
  const plan = launchPlan('dsh', { baseUrl: BASE, key: KEY, model: 'ignored', args: ['--help'] });
  const env = launchEnv(plan, { DEEPSEEK_BASE_URL: 'old', DEEPSEEK_API_KEY: 'old' });
  assert.deepEqual(plan.args, ['--help']);
  assert.equal(env.DEEPSEEK_BASE_URL, BASE + '/deepseek');
  assert.equal(env.DEEPSEEK_API_KEY, KEY);
  assert.ok(!describePlan(plan, KEY, 'masked').includes(KEY));
});

test('configure dsh merges and backs up a private file; undo restores previous settings', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-dsh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { DSH_HOME: dir };
  const file = configPath('dsh', env);
  assert.equal(file, path.join(dir, '.env'));
  const old = 'OTHER_TEST_SECRET=not-for-print\r\nDEEPSEEK_BASE_URL=https://api.deepseek.com/anthropic\r\n';
  fs.writeFileSync(file, old);
  const cfg = (opts) => configChange('dsh', { baseUrl: BASE, key: KEY, env, ...opts });
  const opts = { gitWorkTreeOf, writePrivate };
  const change = cfg();
  assert.throws(() => applyConfigChange(change, { ...opts, gitWorkTreeOf: () => '/test-repo' }), /git work tree/);
  const result = applyConfigChange(change, opts);
  assertMode(file, 0o600); assertMode(result.backup, 0o600);
  assert.equal(fs.readFileSync(result.backup, 'utf8'), old);
  assert.ok(fs.readFileSync(file, 'utf8').startsWith(old));
  assert.ok(!change.preview.includes('OTHER_TEST_SECRET'));
  assert.equal(cfg().content, undefined);
  assert.equal(cfg({ baseUrl: 'http://127.0.0.1:9999', remove: true }).content, undefined);
  applyConfigChange(cfg({ remove: true }), { ...opts, now: new Date(0) });
  assert.equal(fs.readFileSync(file, 'utf8'), old);
});

test('failed fresh Hermes setup removes its new credential instead of retaining a failed copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-hermes-rollback-'));
  const change = configChange('hermes', { baseUrl: BASE, key: KEY, env: { HERMES_HOME: dir } });
  assert.throws(() => applyHermesSteps(change, { gitWorkTreeOf: () => null, run: () => ({ status: 1 }) }), /failed/);
  assert.ok(!fs.existsSync(path.join(dir, '.env')));
  for (const file of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, file)).isFile()) assert.ok(!fs.readFileSync(path.join(dir, file), 'utf8').includes(KEY));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Hermes named setup preserves an existing OpenAI configuration', () => {
  const snippet = agentSnippet('hermes', { baseUrl: BASE, key: KEY, model: 'fixture-model' });
  assert.doesNotMatch(snippet.text, /^OPENAI_(?:API_KEY|BASE_URL)=/m);
  assert.match(snippet.text, /HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY=/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-hermes-openai-'));
  try {
    const config = 'model:\n  provider: openai\n  default: original-model\n';
    const originalEnv = 'OPENAI_API_KEY=fixture-original\r\nOPENAI_BASE_URL=https://original.example/v1\r\n';
    fs.writeFileSync(path.join(dir, 'config.yaml'), config);
    fs.writeFileSync(path.join(dir, '.env'), originalEnv);
    const change = configChange('hermes', { baseUrl: BASE, key: KEY, env: { HERMES_HOME: dir } });
    assert.ok(!change.steps.some(a => a[2].startsWith('model.')));
    applyHermesSteps(change, { gitWorkTreeOf: () => null, run: () => ({ status: 0 }) });
    assert.equal(fs.readFileSync(path.join(dir, 'config.yaml'), 'utf8'), config);
    assert.ok(fs.readFileSync(path.join(dir, '.env'), 'utf8').startsWith(originalEnv));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Hermes setup replaces only exact matching env variable names without touching prefix lookalikes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-hermes-env-'));
  try {
    const existing = 'export HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY=old\nHERMES_PROVIDER_INFINITYKEYS_IK_API_KEY_EXTRA=keep\n';
    fs.writeFileSync(path.join(dir, '.env'), existing);
    const change = configChange('hermes', { baseUrl: BASE, key: KEY, env: { HERMES_HOME: dir } });
    applyHermesSteps(change, { gitWorkTreeOf: () => null, run: () => ({ status: 0 }) });
    const next = fs.readFileSync(path.join(dir, '.env'), 'utf8');
    assert.ok(!next.includes('=old\n'));
    assert.ok(next.includes('HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY_EXTRA=keep'));
    assert.ok(next.includes(`HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY=${KEY}`));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Windows spawnSpec resolves executables directly and batch-escapes .cmd shims without shell: true', () => {
  const linux = spawnSpec('claude', ['-p', 'hi & %OS%'], { platform: 'linux' });
  assert.deepEqual(linux, { command: 'claude', args: ['-p', 'hi & %OS%'], options: {} });

  const env = { PATH: 'C:\\tools;C:\\npm', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\System32\\cmd.exe' };
  const files = new Set(['C:\\tools\\codex.exe', 'C:\\npm\\claude', 'C:\\npm\\claude.cmd', 'C:\\npm\\hermes.BAT']);
  const exists = (p) => files.has(p);

  const exe = spawnSpec('codex', ['arg" & calc', '%OS%'], { platform: 'win32', env, exists });
  assert.equal(exe.command, 'C:\\tools\\codex.exe');
  assert.deepEqual(exe.args, ['arg" & calc', '%OS%']);
  assert.deepEqual(exe.options, {});

  assert.equal(resolveWinCommand('claude', { env, exists }), 'C:\\npm\\claude.cmd');
  const cmd = spawnSpec('claude', ['a" & calc.exe', '%USERPROFILE%', 'C:\\dir\\'], { platform: 'win32', env, exists });
  assert.equal(cmd.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(cmd.options.windowsVerbatimArguments, true);
  assert.equal('shell' in cmd.options, false);
  assert.deepEqual(cmd.args.slice(0, 5), ['/d', '/e:on', '/v:off', '/s', '/c']);
  assert.equal(cmd.args[5], '""C:\\npm\\claude.cmd" "a"" & calc.exe" "%%cd:~,%USERPROFILE%%cd:~,%" "C:\\dir\\\\""');

  const trailingDot = spawnSpec('"hermes.BAT . "', ['--flag'], { platform: 'win32', env, exists });
  assert.equal(trailingDot.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.match(trailingDot.args[5], /"C:\\npm\\hermes\.BAT"/);

  const relativeCmd = spawnSpec('claude', ['ok'], { platform: 'win32', env: { ...env, ComSpec: 'cmd.exe', SystemRoot: 'C:\\Windows' }, exists });
  assert.equal(relativeCmd.command, 'C:\\Windows\\System32\\cmd.exe');

  assert.throws(() => spawnSpec('not-installed', ['x'], { platform: 'win32', env, exists }), e => e.code === 'ENOENT');

  assert.throws(() => spawnSpec('claude', ['line1\ncalc'], { platform: 'win32', env, exists }), /line breaks/);
  assert.throws(() => spawnSpec('claude\ncalc', [], { platform: 'win32', env, exists }), /Invalid Windows command/);
});
