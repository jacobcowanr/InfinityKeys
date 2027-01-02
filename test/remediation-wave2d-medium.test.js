// Wave 2D Medium regressions. Synthetic fixtures only. MCP files are out of scope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createHistory } from '../src/agent-workspace/history.js';
import { createToolBroker } from '../src/agent-workspace/tools.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';
import { createResilience } from '../src/core/breaker.js';
import { gatewayDoctor } from '../src/core/gateway-doctor.js';
import { tempHome } from './helpers.js';

const dir = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-w2d-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('history.get refuses a conversation file whose decrypted id does not match the request', t => {
  const d = path.join(dir(t), 'chats'), key = crypto.randomBytes(32), h = createHistory({ dir: () => d, key: () => key });
  const a = h.save({ title: 'A', messages: [{ role: 'user', text: 'alpha' }] });
  const b = h.save({ title: 'B', messages: [{ role: 'user', text: 'bravo' }] });
  fs.copyFileSync(path.join(d, `${b.id}.chat`), path.join(d, `${a.id}.chat`));
  assert.throws(() => h.get(a.id), /does not exist/);
});

test('a previously granted file read still stops when the turn is cancelled', async t => {
  const root = dir(t);
  fs.writeFileSync(path.join(root, 'a.txt'), 'alpha');
  const broker = createToolBroker({
    root: () => root, policy: () => ({ read: 'ask', write: 'off', run: 'off', network: 'off' }),
    ask: async () => 'chat', sandbox: sandboxSupport()
  });
  t.after(() => broker.dispose());
  assert.equal((await broker.call('read_file', { path: 'a.txt' })).ok, true);
  const stop = new AbortController(); stop.abort();
  const denied = await broker.call('read_file', { path: 'a.txt' }, { signal: stop.signal });
  assert.equal(denied.ok, false);
  assert.match(denied.text, /Stopped/);
});

test('write approval preview says when the proposed change was truncated', async t => {
  const root = dir(t);
  fs.writeFileSync(path.join(root, 'a.txt'), 'x'.repeat(4000));
  let preview = '';
  const broker = createToolBroker({
    root: () => root, policy: () => ({ read: 'off', write: 'ask', run: 'off', network: 'off' }),
    ask: async q => { preview = q.preview; return 'once'; }, sandbox: sandboxSupport()
  });
  t.after(() => broker.dispose());
  const wrote = await broker.call('write_file', { path: 'a.txt', content: 'y'.repeat(6000) });
  if (process.platform === 'linux') assert.equal(wrote.ok, true);
  else assert.equal(wrote.ok, false);
  assert.match(preview, /\[preview truncated\]/);
});

test('expired model lockouts are pruned instead of accumulating', () => {
  let t = 0;
  const r = createResilience({ now: () => t, lockMs: 10 });
  const k = { id: 'k', name: 'k', provider: 'openai' };
  r.lockModel(k, 'old', 404);
  t = 11;
  r.lockModel(k, 'new', 404);
  assert.equal(r.snapshot().lockouts.length, 1);
  assert.equal(r.snapshot().lockouts[0].model, 'new');
});

test('gateway doctor refuses an oversized loopback health body', async t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const snapshot = { settings: { gatewayPort: 8877 }, keys: [], chain: [] };
  const result = await gatewayDoctor({ read: () => snapshot }, { fetchImpl: async () => new Response('x'.repeat(5000), { status: 200 }) });
  assert.equal(result.gateway, 'unreachable');
});

test('precommit fails closed when the vault cannot be read', () => {
  const src = fs.readFileSync(new URL('../src/cli/infinitykeys.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf("if (cmd === 'precommit')"), src.indexOf('/** Read a line from the terminal'));
  assert.match(block, /the vault could not be read, so this commit was not checked for stored API keys, and was stopped/);
  assert.match(block, /process\.exit\(1\)/);
  assert.doesNotMatch(block, /catch \{\}/);
});

test('health checks refuse an oversized provider body', async t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const { Vault } = await import('../src/core/vault.js');
  const checker = await import('../src/core/checker.js');
  const v = new Vault().init();
  const k = v.addKey({ name: 'big', provider: 'custom', secret: 'sk-fake-wave2d-check-0001', baseUrl: 'https://api.example/v1' });
  const r = await checker.checkOne(v, k.id, { fetchImpl: async () => new Response('x'.repeat(70 * 1024), { status: 200 }) });
  assert.equal(r.state, 'error');
  assert.match(r.message, /too large/);
});
