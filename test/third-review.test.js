// Fixes for the third review (2026-12-04): private exports even over an existing file, no raw secrets in a Git
// work tree, an activity log and Agent Monitor snapshot without URLs or provider messages, and scoped-key budgets
// checked on the first request too. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tempHome, assertMode } from './helpers.js';

const OWNER = 'sk-proj-OWNERKEY0000000000000000000000';
let home, v, gw, base, mock, seen = 0;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  mock = http.createServer((q, res) => { q.resume(); q.on('end', () => {
    seen++;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, usage: { prompt_tokens: 10, completion_tokens: 10 } }));
  }); });
  const mport = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  v = new Vault().init();
  const id = v.addKey({ name: 'OWNER_MAIN', provider: 'openai', secret: OWNER, baseUrl: `http://127.0.0.1:${mport}/v1` }).id;
  v.setChain([{ keyId: id }]);
  gw = createGateway({ vault: v });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); mock.closeAllConnections(); mock.close(); fs.rmSync(home, { recursive: true, force: true }); });

test('writePrivate makes an existing world-readable file private and leaves no temp file', async () => {
  const { writePrivate } = await import('../src/core/exporter.js');
  const dir = fs.mkdtempSync(path.join(home, 'out-'));
  const f = path.join(dir, 'keys.env');
  fs.writeFileSync(f, 'old\n', { mode: 0o644 }); fs.chmodSync(f, 0o644);
  writePrivate(f, 'A_API_KEY=x\n');
  assert.equal(fs.readFileSync(f, 'utf8'), 'A_API_KEY=x\n');
  assertMode(f, 0o600, 'an existing file is replaced by an owner-only one');
  assert.deepEqual(fs.readdirSync(dir), ['keys.env']);
});

test('raw secrets are refused inside a Git work tree, allowed outside', async () => {
  const { refuseInGitRepo, gitWorkTreeOf } = await import('../src/core/exporter.js');
  const repo = fs.mkdtempSync(path.join(home, 'repo-'));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, 'sub'));
  assert.throws(() => refuseInGitRepo(path.join(repo, 'sub', 'x.env')), /Git work tree/);
  const outside = fs.mkdtempSync(path.join(home, 'plain-'));
  // The temp folder itself may sit inside a checkout on some runners; only assert when it doesn't.
  if (!gitWorkTreeOf(outside)) assert.doesNotThrow(() => refuseInGitRepo(path.join(outside, 'x.env')));
});

test('the desktop export and the CLI both use the private writer and the Git check', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.match(main, /if \(format !== 'encrypted'\) refuseInGitRepo\(r\.filePath\)/);
  const cli = fs.readFileSync(new URL('../src/cli/infinitykeys.js', import.meta.url), 'utf8');
  assert.doesNotMatch(cli, /fs\.writeFileSync\(/, 'every CLI file write goes through writePrivate');
});

test('the activity log keeps routes and error categories, not query strings or messages', async () => {
  const { safeLogEvent, routeOnly } = await import('../src/core/gateway.js');
  assert.equal(routeOnly('/chat/completions?api-key=SECRET&x=1'), '/chat/completions');
  assert.equal(routeOnly('/models/12345#frag'), '/models/:id');
  const e = safeLogEvent({ type: 'all_failed', path: '/chat/completions?token=abc', attempts: [
    { key: 'A', provider: 'openai', status: 401 },
    { key: 'B', provider: 'groq', error: 'getaddrinfo ENOTFOUND https://api.example/v1?key=abc' },
    { key: 'C', provider: 'groq', error: 'timeout' }] });
  assert.equal(e.path, '/chat/completions');
  assert.deepEqual(e.attempts.map(a => a.status ?? a.error), [401, 'network error', 'timeout']);
  assert.doesNotMatch(JSON.stringify(e), /abc|example/);
});

test('a request with a query string is logged without it, and the Monitor snapshot has no paths or messages', async () => {
  const { readGatewayLog } = await import('../src/core/gateway.js');
  const { gatewayLogFile } = await import('../src/core/paths.js');
  const { monitorSnapshot } = await import('../src/agent/monitor.js');
  const r = await fetch(`${base}/v1/chat/completions?leak=QUERYVALUE`, { method: 'POST',
    headers: { authorization: `Bearer ${v.getSettings().universalKey}`, 'content-type': 'application/json' }, body: '{"model":"gpt-4.1-mini","messages":[]}' });
  await r.text();
  assert.doesNotMatch(fs.readFileSync(gatewayLogFile(), 'utf8'), /QUERYVALUE/);
  // An entry written by an older version is cleaned when read.
  fs.appendFileSync(gatewayLogFile(), JSON.stringify({ at: new Date().toISOString(), type: 'served', route: 'openai', path: '/x?old=OLDVALUE' }) + '\n');
  assert.doesNotMatch(JSON.stringify(readGatewayLog(10)), /OLDVALUE/);
  const k = v.addKey({ name: 'BROKEN', provider: 'groq', secret: 'gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE00' });
  v.setStatus(k.id, { state: 'invalid', message: 'Provider said: see https://provider.example/err?id=PROVIDERTEXT' });
  const snap = monitorSnapshot(v);
  assert.ok(snap.gatewayActivity.length > 0);
  assert.ok(snap.gatewayActivity.every(e => !('path' in e)), 'no request paths');
  assert.ok(snap.health.brokenKeys.some(b => b.name === 'BROKEN' && b.state === 'invalid' && !('message' in b)));
  assert.doesNotMatch(JSON.stringify(snap), /QUERYVALUE|OLDVALUE|PROVIDERTEXT/);
});

test('a budget is checked on the first request too: one request cannot overshoot it on its own', async () => {
  const { key } = v.createScopedKey({ label: 'tiny', budgetUsd: 0.1 });
  const send = (body) => fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body });
  const before = seen;
  const huge = await send('{"model":"gpt-4.1-mini","max_tokens":200000,"messages":[]}');   // ≈ $0.32 worst case
  assert.equal(huge.status, 429);
  assert.equal((await huge.json()).error.type, 'infinitykeys_budget');
  assert.equal(seen, before, 'the provider is never called');
  const small = await send('{"model":"gpt-4.1-mini","max_tokens":100,"messages":[]}');
  assert.equal(small.status, 200); await small.text();
  const open = await send('{"model":"gpt-4.1-mini","messages":[]}');   // no output limit: checked on input cost
  assert.equal(open.status, 200); await open.text();
});

test('budgets are labeled as estimates, and the Monitor has a preview of what is sent', () => {
  const ui = fs.readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
  assert.match(ui, /Estimated budget \(USD, 0 = none\)/);
  assert.match(ui, /id="monPreviewBox"/);
  assert.match(ui, /call\('monitor:preview'\)/);
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.match(main, /handle\('monitor:preview'/);
});
