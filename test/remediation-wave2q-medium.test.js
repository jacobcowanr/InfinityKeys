// Synthetic regression tests for Wave 2Q confirmed workspace Mediums. Local fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHarnesses, readCustomHarness } from '../src/agent-workspace/harness.js';
import { createToolBroker } from '../src/agent-workspace/tools.js';
import { startToolServer } from '../src/agent-workspace/tool-server.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';

const tmp = (prefix = 'ik-wave2q-') => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const clean = dir => fs.rmSync(dir, { recursive: true, force: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 2000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(10);
  }
};
const manifest = (id, extra = {}) => ({ apiVersion: 1, id, name: `Engine ${id}`, protocol: 'acp', command: ['node', 'agent.mjs'], ...extra });
const writeHarness = (dir, obj) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'infinitykeys-harness.json'), JSON.stringify(obj));
  fs.writeFileSync(path.join(dir, 'agent.mjs'), '// synthetic engine fixture\n');
};

test('47104d7a22d9: duplicate custom harness ids resolve to neither folder and never steal an engine', t => {
  const base = tmp();
  t.after(() => clean(base));
  const a = path.join(base, 'a'), b = path.join(base, 'b'), c = path.join(base, 'c'), d = path.join(base, 'd');
  writeHarness(a, manifest('one'));
  writeHarness(b, manifest('two'));
  writeHarness(c, manifest('dup'));
  writeHarness(d, manifest('dup'));

  const unique = createHarnesses({ custom: [a, b] });
  assert.equal(unique.get('custom-one')?.folder, a);
  assert.equal(unique.get('custom-two')?.folder, b);

  const duplicates = createHarnesses({ custom: [a, b, c, d] });
  assert.equal(duplicates.get('custom-dup'), null, 'neither duplicate folder may claim the id');
  assert.equal(duplicates.broken.filter(x => /already added/.test(x.error)).length, 2);
  assert.equal(duplicates.get('custom-one')?.folder, a);
  assert.equal(duplicates.get('custom-two')?.folder, b);
  assert.ok(duplicates.get('chat'));

  // Changing a registered folder's manifest to the other registered engine's id does not hand it that engine.
  writeHarness(a, manifest('two'));
  const changed = createHarnesses({ custom: [a, b, c, d] });
  assert.equal(changed.get('custom-two')?.folder, b, 'the unchanged registered engine keeps its id');
  assert.equal(changed.get('custom-one'), null, 'the changed folder does not resolve under its old id');
  assert.equal(changed.broken.filter(x => /changed its id/.test(x.error)).length, 1);

  // A new folder cannot claim the old id of a folder whose manifest changed.
  const e = path.join(base, 'e'); writeHarness(e, manifest('one'));
  const reclaimed = createHarnesses({ custom: [a, b, c, d, e] });
  assert.equal(reclaimed.get('custom-one'), null, 'the old id stays bound to the changed folder');
  assert.ok(reclaimed.broken.some(x => x.folder === e && /already added/.test(x.error)));
  assert.equal(readCustomHarness(b).id, 'custom-two');
});

test('47104d7a22d9: removing an engine releases its id for a newly added folder', t => {
  const base = tmp();
  t.after(() => clean(base));
  const a = path.join(base, 'old'), b = path.join(base, 'new');
  writeHarness(a, manifest('shared'));
  writeHarness(b, manifest('shared'));
  assert.equal(createHarnesses({ custom: [a] }).get('custom-shared')?.folder, a);
  assert.equal(createHarnesses({ custom: [] }).get('custom-shared'), null, 'removal drops the folder binding');
  assert.equal(createHarnesses({ custom: [b] }).get('custom-shared')?.folder, b, 'another folder can reuse the released id');
});

test('0caf528b3550: tool calls refuse aborted signals, abort after grant, and abort inside search', async t => {
  const base = tmp();
  t.after(() => clean(base));
  const root = path.join(base, 'project'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'a.txt'), 'needle one');
  fs.writeFileSync(path.join(root, 'b.txt'), 'needle two');
  fs.writeFileSync(path.join(root, 'c.txt'), 'needle three');
  const sandbox = sandboxSupport();
  const make = (policy, ask) => createToolBroker({ root: () => root, policy: () => policy, ask, hidden: [], sandbox, home: base });

  const ac = new AbortController(); ac.abort();
  const read = await make({ read: 'allow', write: 'off', run: 'off', network: 'off' }, async () => 'deny').call('read_file', { path: 'a.txt' }, { signal: ac.signal });
  assert.equal(read.ok, false); assert.equal(read.text, 'Stopped.');

  const grantAbort = new AbortController();
  const postGrant = await make({ read: 'ask', write: 'off', run: 'off', network: 'off' }, async () => { grantAbort.abort(); return 'once'; })
    .call('read_file', { path: 'a.txt' }, { signal: grantAbort.signal });
  assert.equal(postGrant.ok, false); assert.equal(postGrant.text, 'Stopped.');

  const writeAbort = new AbortController();
  const postWriteGrant = await make({ read: 'off', write: 'ask', run: 'off', network: 'off' }, async () => { writeAbort.abort(); return 'once'; })
    .call('write_file', { path: 'new.txt', content: 'must not exist' }, { signal: writeAbort.signal });
  assert.equal(postWriteGrant.ok, false); assert.equal(postWriteGrant.text, 'Stopped.');
  assert.equal(fs.existsSync(path.join(root, 'new.txt')), false);

  let reads = 0;
  const duringSearch = { get aborted() { return ++reads > 4; }, addEventListener() {}, removeEventListener() {} };
  const searched = await make({ read: 'allow', write: 'off', run: 'off', network: 'off' }, async () => 'deny')
    .call('search_files', { query: 'needle', path: '.' }, { signal: duringSearch });
  assert.equal(searched.ok, false); assert.equal(searched.text, 'Stopped.');

  if (sandbox.commands) {
    const runAbort = new AbortController();
    const marker = path.join(root, 'ran.txt');
    const run = await make({ read: 'off', write: 'off', run: 'ask', network: 'off' }, async () => { runAbort.abort(); return 'once'; })
      .call('run_command', { command: `touch ${JSON.stringify(marker)}` }, { signal: runAbort.signal });
    assert.equal(run.ok, false); assert.equal(run.text, 'Stopped.');
    await sleep(50);
    assert.equal(fs.existsSync(marker), false);
  }
});

test('0caf528b3550: an ACP prompt ending aborts the turn signal handed to its tool server', { skip: !sandboxSupport().harness }, async t => {
  const base = tmp();
  t.after(() => clean(base));
  const folder = path.join(base, 'engine'), runtimeDir = path.join(base, 'run');
  fs.mkdirSync(folder); fs.mkdirSync(runtimeDir);
  fs.writeFileSync(path.join(folder, 'infinitykeys-harness.json'), JSON.stringify(manifest('slow', { name: 'Slow Test Engine' })));
  fs.writeFileSync(path.join(folder, 'agent.mjs'), `
import readline from 'node:readline';
const say = o => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
let mcp = null;
readline.createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') say({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: false } } } });
  else if (m.method === 'session/new') { mcp = m.params.mcpServers[0]; say({ id: m.id, result: { sessionId: 's' } }); }
  else if (m.method === 'session/prompt') {
    fetch(mcp.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...Object.fromEntries(mcp.headers.map(h => [h.name, h.value])) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'slow', arguments: {} } }) }).catch(() => {});
    setTimeout(() => say({ id: m.id, result: { stopReason: 'end_turn' } }), 40);
  }
});
`);
  let seenSignal = null, called;
  const calledPromise = new Promise(r => { called = r; });
  const broker = {
    definitions: async () => [{ name: 'slow', description: 'wait for turn end', inputSchema: { type: 'object', properties: {} } }],
    call: async (_name, _args, { signal } = {}) => {
      seenSignal = signal; called();
      await new Promise(resolve => { if (signal?.aborted) resolve(); else signal?.addEventListener('abort', resolve, { once: true }); });
      return { ok: false, text: 'Stopped.' };
    }
  };
  const adapter = readCustomHarness(folder);
  const session = await adapter.start({ gatewayUrl: 'http://127.0.0.1:9', key: 'ik-test', broker, runtimeDir, hidden: [], sandbox: sandboxSupport() });
  try {
    const answer = await session.prompt({ history: [], text: 'go', emit() {} });
    await calledPromise;
    assert.equal(answer.stopped, false);
    assert.ok(seenSignal, 'the external engine invoked the tool server');
    await until(() => seenSignal.aborted === true);
    assert.equal(seenSignal.aborted, true, 'prompt cleanup aborts the tool call signal');
  } finally { await session.stop(); }
});

test('fea6d396bff9: tool server bounds concurrent tool calls from one engine', async t => {
  const srv = await startToolServer({
    broker: {
      definitions: async () => [{ name: 'slow', description: 'hold', inputSchema: { type: 'object', properties: {} } }],
      call: async () => { active++; max = Math.max(max, active); await gate; active--; return { ok: true, text: 'done' }; }
    },
    signal: () => new AbortController().signal
  });
  t.after(() => srv.stop());
  let active = 0, max = 0, release;
  const gate = new Promise(r => { release = r; });
  const rpc = id => fetch(srv.url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${srv.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'slow', arguments: {} } })
  });
  try {
    const pending = Array.from({ length: 10 }, (_, i) => rpc(i + 1));
    await until(() => active === 4);
    await sleep(40);
    assert.equal(max, 4, 'only the bounded number of calls reaches the broker');
    release();
    const responses = await Promise.all(pending);
    const texts = await Promise.all(responses.map(r => r.text()));
    assert.ok(texts.filter(x => /Too many tool requests are running at once/.test(x)).length >= 1, 'excess calls are refused');
    assert.equal(max, 4);
  } finally { release(); }
});
