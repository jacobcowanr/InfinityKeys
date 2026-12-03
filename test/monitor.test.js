// Monitor agent picker with mocked spawn/fetch: universal key, one saved key, or a subscription CLI.
// The prompt goes on stdin / in the request body with a secret-free snapshot; reports are stored. Fake keys only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import { tempHome } from './helpers.js';

let Vault, monitor, vault;
before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  monitor = await import('../src/agent/monitor.js');
  vault = new Vault().init();
  vault.addKey({ name: 'groq', provider: 'groq', secret: 'gsk_fakeMonitorSecret000000000000000001' });
});

function fakeSpawn(exitCode = 0, output = '## Status: OK\n') {
  const calls = [];
  const fn = (bin, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
    let stdin = '';
    child.stdin.on('data', c => { stdin += c; });
    child.stdin.on('finish', () => { calls.push({ bin, args, opts, stdin }); child.stdout.write(output); setImmediate(() => child.emit('close', exitCode)); });
    child.kill = () => {};
    return child;
  };
  fn.calls = calls;
  return fn;
}

const SECRET = 'gsk_fakeMonitorSecret000000000000000001';
const okJson = (content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
const findAll = (name) => `/fake/bin/${name}`;

test('subscription CLI: Claude Code gets the prompt on stdin, no secrets, no tokens touched', async () => {
  const sp = fakeSpawn();
  let streamed = '';
  const r = await monitor.runMonitor({ vault, choice: { agent: 'cli:claude' }, spawnImpl: sp, find: findAll, onOutput: s => { streamed += s; } });
  assert.equal(r.ok, true); assert.equal(r.agent, 'Claude Code (subscription)');
  assert.match(streamed, /Status: OK/);
  const c = sp.calls[0];
  assert.equal(c.bin, '/fake/bin/claude');
  assert.deepEqual(c.args.slice(0, 3), ['-p', '--output-format', 'text']);
  assert.ok(c.args.includes('--model') && c.args.includes('sonnet'), 'sensible default model');
  assert.ok(!c.args.join(' ').includes('Snapshot'), 'prompt is not on the command line');
  assert.match(c.stdin, /Snapshot/);
  assert.ok(!c.stdin.includes(SECRET) && !c.args.join(' ').includes(SECRET), 'no secrets go to the CLI');
  assert.equal(c.opts.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(vault.listReports()[0].agent, 'Claude Code (subscription)');
});

test('subscription CLIs: Codex, Hermes and Grok Build argv, with a chosen model', async () => {
  const sp = fakeSpawn();
  await monitor.runMonitor({ vault, choice: { agent: 'cli:codex', model: 'gpt-5' }, spawnImpl: sp, find: findAll });
  assert.deepEqual(sp.calls[0].args, ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never', '-m', 'gpt-5', '-']);
  await monitor.runMonitor({ vault, choice: { agent: 'cli:hermes' }, spawnImpl: sp, find: findAll });
  assert.deepEqual(sp.calls[1].args.slice(0, 5), ['chat', '--query-file', '-', '--oneshot', '-Q']);
  assert.ok(!sp.calls[1].args.includes('--api-key'), 'Hermes uses its own login/provider');
  const g = await monitor.runMonitor({ vault, choice: { agent: 'cli:grok' }, spawnImpl: sp, find: findAll });
  assert.equal(g.ok, true);
  const gr = sp.calls[2];
  assert.equal(gr.bin, '/fake/bin/grok');
  const i = gr.args.indexOf('--prompt-file');
  assert.ok(i > -1, 'Grok Build reads the prompt from a file');
  assert.ok(gr.args.includes('dontAsk'), 'tools that need approval are denied');
  assert.equal(gr.stdin, '', 'nothing is piped to a CLI that reads a file');
  assert.ok(!gr.args.join(' ').includes('Snapshot'), 'the snapshot is not on the command line');
  const fs = await import('node:fs');
  assert.equal(fs.existsSync(gr.args[i + 1]), false, 'the temporary prompt file is deleted after the run');
});

test('missing CLI and failing run are reported', async () => {
  const miss = await monitor.runMonitor({ vault, choice: { agent: 'cli:codex' }, find: () => null });
  assert.equal(miss.ok, false); assert.match(miss.output, /not installed/);
  const bad = await monitor.runMonitor({ vault, choice: { agent: 'cli:claude' }, spawnImpl: fakeSpawn(2, ''), find: findAll });
  assert.equal(bad.ok, false); assert.equal(bad.exitCode, 2);
});

test('universal key goes through the local gateway with auto-failover (model auto)', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return okJson('## Status: OK'); };
  const r = await monitor.runMonitor({ vault, choice: { agent: 'universal' }, gateway: { baseUrl: 'http://127.0.0.1:8790', key: 'ik-fakeuniversal' }, fetchImpl });
  assert.equal(r.ok, true); assert.equal(r.agent, 'Universal key (auto-failover)');
  assert.equal(calls[0].url, 'http://127.0.0.1:8790/v1/chat/completions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ik-fakeuniversal');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'auto');
  assert.ok(!calls[0].init.body.includes(SECRET), 'snapshot has no provider secrets');
  const off = await monitor.runMonitor({ vault, choice: { agent: 'universal' }, gateway: null, fetchImpl });
  assert.equal(off.ok, false); assert.match(off.output, /gateway is not running/);
});

test('a saved API key is called directly at its provider; errors are reported', async () => {
  const id = vault.getKey('groq').id;
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return calls.length === 1 ? okJson('report') : new Response('{"error":{"message":"Invalid API Key"}}', { status: 401 }); };
  const r = await monitor.runMonitor({ vault, choice: { agent: `key:${id}` }, fetchImpl });
  assert.equal(r.ok, true); assert.equal(r.output, 'report'); assert.match(r.agent, /Groq · groq/);
  assert.match(calls[0].url, /^https:\/\/api\.groq\.com\/.+\/chat\/completions$/);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${SECRET}`, 'the key is only used in the request header');
  assert.ok(!calls[0].init.body.includes(SECRET));
  assert.ok(JSON.parse(calls[0].init.body).model, 'provider default model');
  const bad = await monitor.runMonitor({ vault, choice: { agent: `key:${id}`, model: 'llama-3.1-8b-instant' }, fetchImpl });
  assert.equal(bad.ok, false); assert.match(bad.output, /401: Invalid API Key/);
  assert.equal(JSON.parse(calls[1].init.body).model, 'llama-3.1-8b-instant');
});

test('picker options: only saved keys, masked; subscriptions show install / sign-in state', () => {
  const homeFiles = new Set([path.join('/h', '.claude.json')]);   // the app joins with the platform separator
  const o = monitor.monitorOptions(vault, { find: (n) => (n === 'claude' || n === 'codex' ? `/fake/${n}` : null), exists: (f) => homeFiles.has(f), home: '/h' });
  assert.equal(o.universal.id, 'universal');
  assert.deepEqual(o.keys.map(g => g.provider), ['groq']);
  assert.ok(!JSON.stringify(o).includes(SECRET), 'no secrets in options');
  const by = Object.fromEntries(o.subscriptions.map(s => [s.id, s]));
  assert.equal(by['cli:claude'].status, 'ready');
  assert.equal(by['cli:codex'].status, 'not signed in');
  assert.equal(by['cli:hermes'].status, 'not installed');
});

test('choices are validated (no manual entries)', () => {
  const id = vault.getKey('groq').id;
  assert.deepEqual(monitor.normalizeMonitorChoice({ agent: 'cli:claude', model: 'opus' }, vault), { agent: 'cli:claude', model: 'opus' });
  assert.deepEqual(monitor.normalizeMonitorChoice({ agent: `key:${id}` }, vault), { agent: `key:${id}`, model: '' });
  assert.deepEqual(monitor.normalizeMonitorChoice({}, vault), { agent: 'universal', model: '' });
  assert.throws(() => monitor.normalizeMonitorChoice({ agent: 'key:made-up' }, vault), /no longer saved/);
  assert.throws(() => monitor.normalizeMonitorChoice({ agent: 'cli:rm -rf' }, vault), /Unknown monitor agent/);
  assert.throws(() => monitor.normalizeMonitorChoice({ agent: 'https://evil.example' }, vault), /Unknown monitor agent/);
  assert.throws(() => monitor.normalizeMonitorChoice({ agent: 'cli:claude', model: 'x; rm -rf ~' }, vault), /not allowed/);
});

test('the saved choice is used when none is passed', async () => {
  vault.updateSettings({ monitor: { agent: 'cli:hermes', model: '' } });
  const sp = fakeSpawn();
  const r = await monitor.runMonitor({ vault, spawnImpl: sp, find: findAll });
  assert.equal(r.agent, 'Hermes Agent (subscription)');
  assert.equal(sp.calls[0].bin, '/fake/bin/hermes');
});

test('MCP snippets include a Hermes config.yaml block', () => {
  assert.match(monitor.mcpSnippets().hermesYaml, /mcp_servers:\n  infinitykeys:/);
});
