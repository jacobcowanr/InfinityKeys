// Wave 2C Medium workspace limits. Synthetic fixtures only. MCP files are out of scope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mockServer } from './helpers.js';
import { createHarnesses, readCustomHarness } from '../src/agent-workspace/harness.js';
import { createToolBroker } from '../src/agent-workspace/tools.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';

const sse = (...parts) => [...parts.map(d => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`), 'data: [DONE]\n\n'];
const dir = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-w2c-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

async function chatSetup(t, handler) {
  const gw = await mockServer(handler); let session = null; t.after(async () => { await session?.stop(); await gw.close(); });
  const d = dir(t), root = path.join(d, 'p'), runtimeDir = path.join(d, 'run');
  fs.mkdirSync(root); fs.mkdirSync(runtimeDir);
  const broker = createToolBroker({ root: () => root, policy: () => ({ read: 'off', write: 'off', run: 'off', network: 'off' }), ask: async () => 'once', sandbox: sandboxSupport() });
  const found = createHarnesses().get('chat');
  const harness = { ...found, start: async c => (session = await found.start(c)) };
  const ctx = { gatewayUrl: gw.url, key: 'ik-test', broker, runtimeDir, hidden: [], sandbox: sandboxSupport() };
  return { harness, ctx };
}

test('built-in chat refuses a huge streamed tool index instead of allocating a sparse array', async t => {
  const x = await chatSetup(t, () => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: sse({ tool_calls: [{ index: 1000000, id: 'c1', function: { name: 'read_file', arguments: '{}' } }] }) }));
  const s = await x.harness.start(x.ctx);
  await assert.rejects(s.prompt({ history: [], text: 'x', emit() {} }), /invalid tool call/);
});

test('harness manifest reads refuse a symlink and a non-regular file', t => {
  const d = dir(t);
  const target = path.join(d, 'real.json');
  fs.writeFileSync(target, JSON.stringify({ apiVersion: 1, id: 'fake', name: 'Fake', protocol: 'acp', command: ['node'] }));
  const link = path.join(d, 'infinitykeys-harness.json');
  fs.symlinkSync(target, link);
  assert.throws(() => readCustomHarness(d), /no readable/);
  fs.rmSync(link);
  fs.mkdirSync(link);
  assert.throws(() => readCustomHarness(d), /no readable/);
});

test('an oversized harness manifest is refused', t => {
  const d = dir(t);
  fs.writeFileSync(path.join(d, 'infinitykeys-harness.json'), 'x'.repeat(65537));
  assert.throws(() => readCustomHarness(d), /no readable/);
});

test('built-in chat refuses a huge non-SSE tool list and oversized reply text', async t => {
  const huge = await chatSetup(t, () => ({ body: { choices: [{ message: { content: 'ok', tool_calls: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, function: { name: 'read_file', arguments: '{}' } })) } }] } }));
  await assert.rejects((await huge.harness.start(huge.ctx)).prompt({ history: [], text: 'x', emit() {} }), /invalid tool call/);
  const big = await chatSetup(t, () => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: sse({ content: 'x'.repeat(2 * 1024 * 1024 + 1) }) }));
  await assert.rejects((await big.harness.start(big.ctx)).prompt({ history: [], text: 'x', emit() {} }), /too much text/);
});

test('ACP adapter caps cumulative engine text', () => {
  const src = fs.readFileSync(new URL('../src/agent-workspace/adapters/acp.js', import.meta.url), 'utf8');
  assert.match(src, /OUT_MAX = 2 \* 1024 \* 1024/);
  assert.match(src, /out\.length \+ t\.length > OUT_MAX/);
  assert.match(src, /if \(overflow\) throw new HarnessError\('too-large'/);
});
