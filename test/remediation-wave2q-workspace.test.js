// Wave 2Q coordinator regressions: pending approval cap, turn-end abort, harness folder bind.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome, mockServer } from './helpers.js';
import { sandboxSupport } from '../src/agent-workspace/sandbox.js';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/fake-harness');
const sse = (...parts) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [...parts.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`),
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\n`, 'data: [DONE]\n\n'] });
const callTool = (name, args) => ({ headers: { 'Content-Type': 'text/event-stream' }, stream: [`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name, arguments: JSON.stringify(args) } }] } }] })}\n\n`, 'data: [DONE]\n\n'] });
const until = async (f, ms = 5000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 10)); } throw new Error('timed out'); };

let home, work, vault, gw, up, reply, ws, events, profileId;
async function make() {
  const { createAgentWorkspace } = await import('../src/main/agent-workspace.js');
  return createAgentWorkspace({ vault: () => vault, gateway: () => gw, profile: () => profileId, send: e => events.push(e), requireUnlock: async () => {},
    hidden: () => [home], tempDir: () => work });
}

beforeEach(async () => {
  home = tempHome(); work = fs.realpathSync(fs.mkdtempSync(path.join(path.dirname(home), 'ik-w2q-'))); events = []; profileId = 'default';
  const { Vault } = await import('../src/core/vault.js'), { createGateway } = await import('../src/core/gateway.js');
  reply = () => sse('Hello'); up = await mockServer((req, body) => reply(JSON.parse(body), req)); vault = new Vault().init();
  vault.addKey({ name: 'groq', provider: 'groq', secret: 'fake-groq-000000000000000000', baseUrl: up.url });
  vault.setChain([{ keyId: vault.getKey('groq').id, model: 'llama-3.3-70b-versatile' }]);
  gw = createGateway({ vault, fetchImpl: (url, o) => (String(url).startsWith(up.url) ? fetch(url, o) : Promise.reject(new Error('unexpected host'))) }); await gw.start(0);
  ws = await make(); await ws.setHarness('chat');
});
afterEach(async () => { ws?.stopAll(); await gw.stop(); await up.close(); for (const d of [home, work]) fs.rmSync(d, { recursive: true, force: true }); });

test('fea6d396bff9: pending approval map refuses unbounded growth', async () => {
  const folder = path.join(work, 'project'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'a.txt'), 'alpha\n');
  let n = 0;
  reply = () => (++n === 1 ? callTool('read_file', { path: 'a.txt' }) : sse('done'));
  await ws.send({ text: 'read', folder });
  const ask = await until(() => ws.state().pending[0]);
  assert.ok(ws.state().pending.length <= 8, `pending grew to ${ws.state().pending.length}`);
  ws.answer({ id: ask.id, answer: 'deny' });
  await ws.idle();
  assert.equal(ws.state().pending.length, 0);
});

test('0caf528b3550: finishing a turn aborts leftover authorized work', async () => {
  const folder = path.join(work, 'project'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'a.txt'), 'alpha\n');
  let n = 0;
  reply = () => (++n === 1 ? callTool('read_file', { path: 'a.txt' }) : sse('done'));
  const { id } = await ws.send({ text: 'read', folder });
  const ask = await until(() => ws.state().pending[0]);
  ws.answer({ id: ask.id, answer: 'once' });
  await ws.idle();
  assert.equal(ws.state().pending.length, 0);
  assert.equal(ws.state().running, null);
  assert.ok(ws.chat(id).messages.at(-1));
});

test('47104d7a22d9: a saved custom harness stays bound to its registered folder', { skip: !sandboxSupport().harness }, async () => {
  const other = path.join(work, 'other'); fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'infinitykeys-harness.json'), JSON.stringify({ apiVersion: 1, id: 'other', name: 'Other', protocol: 'acp', command: ['node', 'x.mjs'] }));
  fs.writeFileSync(path.join(other, 'x.mjs'), 'process.exit(0)');
  ws.addHarness(fixture); await ws.setHarness('custom-fake');
  assert.equal(ws.state().engine.wanted, 'custom-fake');
  const saved = vault.getSettings().agentWorkspace;
  assert.equal(saved.harness, 'custom-fake');
  assert.equal(saved.harnessFolder, fs.realpathSync(fixture));
  vault.updateSettings({ agentWorkspace: { ...saved, harness: 'custom-other', harnessFolder: fs.realpathSync(fixture) } });
  ws.stopAll(); ws = await make();
  assert.equal(ws.state().engine.active, 'chat');
});
