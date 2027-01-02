// Backup/restore, model picker, pre-commit hook, network detection, agent snippets, network-mode auth. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempHome, assertMode } from './helpers.js';

let Vault, backup, models, hooks, net, agents, createGateway;
before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  backup = await import('../src/core/backup.js');
  models = await import('../src/core/models.js');
  hooks = await import('../src/core/hooks.js');
  net = await import('../src/core/net.js');
  agents = await import('../src/core/agents.js');
  ({ createGateway } = await import('../src/core/gateway.js'));
});

const FAST = { kdf: { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } };

test('backup round-trips with the passphrase and fails without it', () => {
  const v = new Vault().init();
  v.addKey({ name: 'a', provider: 'groq', secret: 'gsk_fake_backup_key_000000001' });
  v.addCredential({ provider: 'aws-s3', fields: { accessKeyId: 'AKIAFAKE0000000001', secretAccessKey: 'fake-backup-secret-0000000001' } });
  const blob = backup.encryptBackup(v.read(), 'correct horse battery', FAST);
  assert.ok(!blob.includes('gsk_fake_backup_key_000000001') && !blob.includes('fake-backup-secret'), 'nothing readable in the file');
  assert.throws(() => backup.decryptBackup(blob, 'wrong passphrase!!'), /Wrong passphrase/);
  assert.throws(() => backup.encryptBackup({}, 'short'), /at least 10/);
  const tampered = JSON.parse(blob); tampered.kdf.N = 2 ** 13;
  assert.throws(() => backup.decryptBackup(JSON.stringify(tampered), 'correct horse battery'));
  assert.equal(backup.decryptBackup(blob, 'correct horse battery').keys[0].secret, 'gsk_fake_backup_key_000000001');
});

test('restore merges into a fresh vault or replaces it', () => {
  const v = new Vault();
  const blob = backup.encryptBackup(v.read(), 'correct horse battery', FAST);
  // simulate a new Mac: empty vault with one other key
  v.mutate(d => { d.keys = []; d.chain = []; d.credentials = []; });
  v.addKey({ name: 'b', provider: 'groq', secret: 'gsk_fake_other_key_0000000002' });
  const r = backup.restoreBackup(v, blob, 'correct horse battery');
  assert.deepEqual([r.keys, r.credentials], [1, 1]);
  assert.equal(v.read().keys.length, 2);
  assert.equal(backup.restoreBackup(v, blob, 'correct horse battery').keys, 0, 'merge does not duplicate');
  backup.restoreBackup(v, blob, 'correct horse battery', { mode: 'replace' });
  assert.deepEqual(v.read().keys.map(k => k.name), ['a']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ikb-'));
  const w = backup.writeBackup(v, path.join(dir, 'x.ikbackup'), 'correct horse battery', FAST);
  assertMode(w.file, 0o600);
  assert.ok(backup.defaultBackupDir());
});

test('model picker reads /models from the provider (mocked)', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, auth: init.headers.Authorization }; return new Response(JSON.stringify({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }] }), { status: 200 }); };
  const ids = await models.listModels({ provider: 'groq', secret: 'gsk_fake_models_00000000001' }, { fetchImpl });
  assert.deepEqual(ids, ['a-model', 'b-model']);
  assert.equal(seen.url, 'https://api.groq.com/openai/v1/models');
  const gem = await models.listModels({ provider: 'custom', baseUrl: 'https://x.example/v1', secret: 'k' }, { fetchImpl: async () => new Response(JSON.stringify({ models: [{ name: 'models/gemini-x' }] })) });
  assert.deepEqual(gem, ['gemini-x']);
  await assert.rejects(models.listModels({ provider: 'custom', baseUrl: 'http://public.example/v1', secret: 'k' }, { fetchImpl }), /plain http/);
  await assert.rejects(models.listModels({ provider: 'groq', secret: 'k' }, { fetchImpl: async () => new Response('', { status: 401 }) }), /401/);
});

test('pre-commit scan blocks staged keys and the hook installer is safe', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ikrepo-'));
  const g = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  g('init', '-q');
  fs.writeFileSync(path.join(repo, 'ok.txt'), 'hello\nAPI_KEY=your-api-key-here\n');
  fs.writeFileSync(path.join(repo, 'leak.env'), 'GROQ_API_KEY=gsk_fakeFakeFakeFakeFakeFake0000000000000000000000000\n');
  g('add', 'ok.txt');
  assert.equal(hooks.scanStaged(repo).length, 0);
  g('add', 'leak.env');
  const f = hooks.scanStaged(repo);
  assert.equal(f.length, 1); assert.equal(f[0].file, 'leak.env'); assert.ok(!JSON.stringify(f).includes('Fake0000000000000000000000000'));
  const file = hooks.installHook(repo, { nodeCmd: 'node', cliPath: '/x/infinitykeys.js' });
  assert.match(fs.readFileSync(file, 'utf8'), /precommit/);
  assert.ok(hooks.installHook(repo, { nodeCmd: 'node', cliPath: '/x/infinitykeys.js' }), 'reinstall over our own hook is fine');
  fs.writeFileSync(file, '#!/bin/sh\necho mine\n');
  assert.throws(() => hooks.installHook(repo, { nodeCmd: 'node', cliPath: '/x' }), /already exists/);
  assert.throws(() => hooks.installHook(os.tmpdir(), { nodeCmd: 'node', cliPath: '/x' }), /not a git repository/);
});

test('interface detection finds LAN and Tailscale, never public IPs', () => {
  const list = net.detectInterfaces({
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
    utun4: [{ address: '100.101.102.103', family: 'IPv4', internal: false }, { address: 'fd7a:115c:a1e0::aa', family: 'IPv6', internal: false }],
    en5: [{ address: '8.8.4.4', family: 'IPv4', internal: false }],
    bridge0: [{ address: '169.254.3.3', family: 'IPv4', internal: false }]
  });
  assert.deepEqual(list.map(x => [x.address, x.kind]), [['127.0.0.1', 'loopback'], ['192.168.1.20', 'lan'], ['100.101.102.103', 'tailscale'], ['fd7a:115c:a1e0::aa', 'tailscale']]);
  assert.ok(net.allowedHostFor('[fd7a:115c:a1e0::aa]:8790', ['fd7a:115c:a1e0::aa']));
  assert.ok(net.isTailscaleIp('100.64.0.1') && !net.isTailscaleIp('100.128.0.1'));
  assert.ok(net.allowedHostFor('192.168.1.20:8790', ['192.168.1.20']));
  assert.ok(!net.allowedHostFor('evil.example:8790', ['192.168.1.20']));
  assert.ok(!net.allowedHostFor('192.168.1.20', []));
  assert.ok(net.isLoopbackAddress('::ffff:127.0.0.1') && !net.isLoopbackAddress('192.168.1.20'));
});

test('agent snippets use the detected base URL and never contain the key when masked', () => {
  const key = 'ik-FAKEuniversalKEY000000000000000000000001';
  const list = agents.agentSnippets({ baseUrl: 'http://100.101.102.103:8790', key, model: 'auto' });
  assert.deepEqual(list.map(a => a.id), ['claude-code', 'codex', 'gemini-cli', 'cursor', 'dsh', 'hermes', 'opencode', 'openclaw', 'agy', 'continue', 'cline', 'generic']);
  for (const a of list) { assert.ok(!a.text.includes(key), a.id); assert.match(a.text, /100\.101\.102\.103:8790/); }
  assert.match(list[0].text, /ANTHROPIC_BASE_URL=http:\/\/100\.101\.102\.103:8790\/anthropic/);
  assert.match(list[0].text, /ANTHROPIC_AUTH_TOKEN=/);
  assert.match(agents.agentSnippet('codex', { baseUrl: 'http://127.0.0.1:1', key }).text, new RegExp(key));
  JSON.parse(list.find(a => a.id === 'opencode').text);
});

test('network mode: binds extra hosts; remote callers need the network key, not the universal key', async () => {
  const lan = net.detectInterfaces(os.networkInterfaces()).find(x => x.kind === 'lan');
  const ts = net.detectInterfaces(os.networkInterfaces()).find(x => x.kind === 'tailscale');
  net.setTailscaleStatusReader(() => ({ ips: ts ? [ts.address] : [], names: [] }));
  const v = new Vault();
  v.updateSettings({ network: { enabled: true, hosts: [lan?.address, ts?.address].filter(Boolean), accessKey: 'ik-FAKEnetworkKEY00000000000000000000001' } });
  v.addKey({ name: 'netgood', provider: 'custom', secret: 'fake-net-good-0000000001', baseUrl: 'https://fake.example/v1' });
  v.setChain([{ keyId: v.getKey('netgood').id, model: 'm' }]);
  const gw = createGateway({ vault: v, fetchImpl: async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }) });
  const port = await gw.start(0, { extraHosts: [lan?.address, ts?.address, '127.0.0.1'].filter(Boolean) });
  try {
    const uk = v.getSettings().universalKey; const nk = v.getSettings().network.accessKey;
    const call = (host, key, extra = {}) => fetch(`http://${host}:${port}/v1/models`, { headers: { Authorization: `Bearer ${key}`, ...extra } });
    assert.equal((await call('127.0.0.1', uk)).status, 200, 'universal key works locally');
    assert.equal((await call('127.0.0.1', uk, { Origin: 'https://evil.example' })).status, 403);
    if (lan) {
      assert.ok(!gw.hosts.includes(lan.address), 'plain LAN addresses are not bound');
      await assert.rejects(call(lan.address, nk), /fetch failed|ECONNREFUSED|EHOSTUNREACH/);
    }
    if (!ts || !gw.hosts.includes(ts.address)) return;
    assert.deepEqual(gw.hosts, ['127.0.0.1', ts.address]);
    const bad = await call(ts.address, uk);
    assert.equal(bad.status, 401); assert.match((await bad.json()).error.message, /only works on this (Mac|PC|computer)\./);
    assert.equal((await call(ts.address, nk)).status, 200, 'network key works over verified Tailscale');
    assert.equal((await call(ts.address, nk, { Origin: `http://${ts.address}:${port}` })).status, 403, 'no browser requests over the network');
    net.setTailscaleStatusReader(() => ({ ips: [], names: [] }));
    assert.equal((await call(ts.address, nk)).status, 421, 'a bound Tailscale Host is refused once the daemon no longer confirms it');
    net.setTailscaleStatusReader(() => ({ ips: [ts.address], names: [] }));
    const http = await import('node:http');
    const rebind = await new Promise((res, rej) => http.get({ host: ts.address, port, path: '/v1/models', headers: { Authorization: `Bearer ${nk}`, Host: 'evil.example' } }, r => { r.resume(); res(r.statusCode); }).on('error', rej));
    assert.equal(rebind, 421, 'DNS-rebinding host names are refused');
    const chat = await fetch(`http://${ts.address}:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${nk}`, 'content-type': 'application/json' }, body: '{"messages":[]}' });
    assert.equal(chat.status, 200);
    const stats = await fetch(`http://${ts.address}:${port}/infinitykeys/stats`, { headers: { Authorization: `Bearer ${nk}` } });
    assert.equal(stats.status, 403, 'network key cannot read stats or request approvals');
  } finally { await gw.stop(); net.setTailscaleStatusReader(null); v.updateSettings({ network: { enabled: false, hosts: [], accessKey: '' } }); }
});
