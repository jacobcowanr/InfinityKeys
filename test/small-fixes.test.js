import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tempHome } from './helpers.js';
import { createSecretCopy } from '../src/main/secret-clipboard.js';

const home = tempHome(); const root = path.join(import.meta.dirname, '..');
const { Vault } = await import('../src/core/vault.js');
const { vaultFile } = await import('../src/core/paths.js');
const { usageSummary } = await import('../src/core/usage.js');
const cli = (...a) => spawnSync(process.execPath, [path.join(root, 'src/cli/infinitykeys.js'), ...a], { env: process.env, encoding: 'utf8', timeout: 15_000 });
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('no text has two Spanish translations', () => {
  const seen = new Map(), twice = []; const body = read('src/renderer/i18n.js').split('const spanish = Object.freeze({')[1].split('\n});')[0];
  for (const m of body.matchAll(/^\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z]\w*):|,\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'):\s*["']/gm)) { const k = (m[1] || m[2]).replace(/^["']|["']$/g, '').replace(/\\'/g, "'"); if (seen.has(k)) twice.push(k); seen.set(k, 1); }
  assert.ok(seen.size > 1000, `${seen.size} texts`); assert.deepEqual(twice, []);
});

test('the MCP server gives the version of the app', async t => {
  new Vault().init();
  const client = new Client({ name: 'test', version: '1.0.0' }); t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'src/mcp/server.js')], env: process.env }));
  assert.equal(client.getServerVersion().version, JSON.parse(read('package.json')).version);
});

test('a date without a time means that day here: a unique key works until it ends, and a saved key gets noon, as in the app', () => {
  const v = new Vault().init(); const end = new Date(2030, 5, 10, 23, 59, 59).toISOString(), noon = new Date(2030, 5, 10, 12).toISOString(), exact = '2030-06-10T08:00:00.000Z';
  assert.equal(v.createScopedKey({ label: 'Day', expiresAt: '2030-06-10' }).scoped.expiresAt, end); assert.equal(v.createScopedKey({ label: 'Time', expiresAt: exact }).scoped.expiresAt, exact);
  const k = v.addKey({ name: 'Groq', provider: 'groq', secret: 'fake-groq-0000000000', expiresAt: '2030-06-10' }); assert.equal(v.getKey(k.id).expiresAt, noon);
  v.updateKey(k.id, { expiresAt: exact }); assert.equal(v.getKey(k.id).expiresAt, exact); v.updateKey(k.id, { expiresAt: '2030-06-10' }); assert.equal(v.getKey(k.id).expiresAt, noon);
  v.updateKey(k.id, { expiresAt: null }); assert.equal(v.getKey(k.id).expiresAt, null);
});

test('a taken port and a damaged vault get a short message, not a stack trace', async t => {
  const blocker = net.createServer(); await new Promise(r => blocker.listen(0, '127.0.0.1', r)); t.after(() => blocker.close());
  const port = blocker.address().port; new Vault().init().updateSettings({ gatewayPort: port });
  const child = spawn(process.execPath, [path.join(root, 'src/cli/infinitykeys.js'), 'gateway'], { env: process.env }); let err = ''; child.stderr.on('data', d => { err += d; });
  const code = await new Promise(r => child.once('exit', r)); assert.equal(code, 1);
  assert.match(err, new RegExp(`Port ${port} is already in use`)); assert.doesNotMatch(err, /\n\s+at |node:/);
  const good = fs.readFileSync(vaultFile());
  for (const bad of ['junk', '', JSON.stringify({ ...JSON.parse(good), data: 'AAAA' })]) {
    fs.writeFileSync(vaultFile(), bad); const r = cli('list');
    assert.equal(r.status, 1, JSON.stringify(bad)); assert.match(r.stderr, /vault/i); assert.ok(r.stderr.includes(vaultFile()), r.stderr); assert.doesNotMatch(r.stderr, /\n\s+at |node:/);
    assert.equal(fs.readFileSync(vaultFile(), 'utf8'), bad, 'the file is left as it is');
  }
  fs.writeFileSync(vaultFile(), good); assert.equal(cli('list').status, 0);
});

test('a key made for one agent shows what it spent in its whole life', () => {
  const day = { requests: 1, tokensIn: 0, tokensOut: 0, cost: 1, errors: 0 };
  const ledger = { days: { '2030-01-01': { total: day, byKey: {}, byAgent: { a: day }, byProvider: {}, byModel: {} } }, totals: { byAgent: { a: { ...day, requests: 9, cost: 9 } } } };
  assert.equal(usageSummary('all', { ledger }).byAgent.a.cost, 9); assert.equal(usageSummary('2030-01-01', { ledger }).byAgent.a.cost, 1);
});

test('quitting takes a copied key off the clipboard, and nothing else', async () => {
  let text = ''; const clipboard = { readText: async () => text, writeText: async v => { text = v; }, clear: () => { text = ''; } };
  const copy = createSecretCopy({ clipboard, clearMs: () => 30_000 });
  assert.equal(copy.pending(), false); await copy('fake-secret'); assert.equal(copy.pending(), true);
  await copy.clearNow(); assert.equal(text, ''); assert.equal(copy.pending(), false);
  await copy('fake-secret'); text = 'my own text'; await copy.clearNow(); assert.equal(text, 'my own text');
  const keep = createSecretCopy({ clipboard, clearMs: () => 0 }); await keep('fake-secret'); assert.equal(keep.pending(), false, 'the owner chose never to clear'); await keep.clearNow(); assert.equal(text, 'fake-secret');
});
