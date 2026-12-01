// Key register fields (lifecycle, purpose, environment, issued date, K-numbers) and the
// metadata-only register export. Fake keys, temp home, file keystore only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempHome, mockServer } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let V, vault, home;
let createGateway, gw, base, uk, anthA, anthB;
let buildRegister, healthReport, checkAllKeys, dueKeys, resolveAlias, buildExport, importExport;

const SECRETS = {
  groq: 'gsk_FAKEregisterGROQ0000000000000001',
  old: 'sk-proj-FAKEregisterOLD000000000002',
  neu: 'sk-proj-FAKEregisterNEW000000000003',
  antA: 'sk-ant-FAKEregisterRETIRED00000004',
  antB: 'sk-ant-FAKEregisterACTIVE000000005'
};

before(async () => {
  home = tempHome();
  V = await import('../src/core/vault.js');
  ({ createGateway } = await import('../src/core/gateway.js'));
  ({ buildRegister } = await import('../src/core/register.js'));
  ({ healthReport } = await import('../src/core/health.js'));
  ({ checkAllKeys } = await import('../src/core/checker.js'));
  ({ dueKeys } = await import('../src/core/reminders.js'));
  ({ resolveAlias } = await import('../src/core/routing.js'));
  ({ buildExport, importExport } = await import('../src/core/exporter.js'));
  vault = new V.Vault().init();
  anthA = await mockServer(() => ({ body: { type: 'message', from: 'A' } }));
  anthB = await mockServer(() => ({ body: { type: 'message', from: 'B' } }));
});
after(async () => { await gw?.stop(); await anthA?.close(); await anthB?.close(); });

test('new keys get register fields and stable K-numbers', () => {
  const g = vault.addKey({ name: 'Groq main', provider: 'groq', secret: SECRETS.groq, purpose: 'Hermes research crew', environment: 'personal', issuedAt: '2026-11-01' });
  const o = vault.addKey({ name: 'OpenAI old', provider: 'openai', secret: SECRETS.old, notes: 'old | key\nsecond line' });
  assert.equal(g.lifecycle, 'active');
  assert.equal(g.purpose, 'Hermes research crew');
  assert.equal(g.environment, 'personal');
  assert.equal(g.issuedAt, '2026-11-01');
  assert.equal(V.regLabel(g.regNo), 'K-001');
  assert.equal(V.regLabel(o.regNo), 'K-002');
  assert.equal(g.secret, undefined, 'public view has no secret');
  assert.throws(() => vault.addKey({ name: 'x', provider: 'groq', secret: 'gsk_FAKEbadlife0000000000000000099', lifecycle: 'deleted' }), /Status must be/);
  assert.throws(() => vault.addKey({ name: 'x', provider: 'groq', secret: 'gsk_FAKEbaddate0000000000000000098', issuedAt: 'yesterday' }), /date/);
});

test('updateKey validates register fields', () => {
  const [g, o] = vault.listKeys();
  assert.throws(() => vault.updateKey(o.id, { lifecycle: 'archived' }), /Status must be/);
  assert.throws(() => vault.updateKey(o.id, { issuedAt: '2026-13-45' }), /date/);
  assert.throws(() => vault.updateKey(o.id, { replacedBy: o.id }), /another saved key/);
  assert.throws(() => vault.updateKey(o.id, { replacedBy: 'nope' }), /another saved key/);
  const u = vault.updateKey(g.id, { purpose: '  line one\nline two  ', environment: 'work' });
  assert.equal(u.purpose, 'line one line two', 'single line, trimmed');
  assert.equal(u.environment, 'work');
});

test('retiring a key removes it from the chain and the chain refuses it', () => {
  const n = vault.addKey({ name: 'OpenAI new', provider: 'openai', secret: SECRETS.neu });
  const [, o] = vault.listKeys();
  vault.setChain([{ keyId: o.id }, { keyId: n.id }]);
  const r = vault.updateKey(o.id, { lifecycle: 'superseded', replacedBy: n.id });
  assert.equal(r.lifecycle, 'superseded');
  assert.ok(r.lifecycleAt);
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [n.id], 'superseded key left the chain');
  assert.throws(() => vault.setChain([{ keyId: o.id }]), /superseded/);
  assert.throws(() => vault.addToChain([o.id]), /superseded/);
  assert.ok(!vault.chainOptions().some(g => g.keys.some(k => k.id === o.id)), 'chain picker hides retired keys');
  // back to active clears replacedBy
  const back = vault.updateKey(o.id, { lifecycle: 'active' });
  assert.equal(back.replacedBy, null);
  vault.updateKey(o.id, { lifecycle: 'superseded', replacedBy: n.id });
});

test('health, checks, reminders and routing ignore retired keys', async () => {
  const o = vault.listKeys().find(k => k.name === 'OpenAI old');
  vault.setStatus(o.id, { state: 'invalid', message: 'revoked at provider' });
  vault.updateKey(o.id, { expiresAt: new Date(Date.now() - 86400e3).toISOString() });
  const h = healthReport(vault);
  assert.equal(h.counts.retired, 1);
  assert.equal(h.counts.total, vault.read().keys.length - 1);
  assert.ok(!h.brokenKeys.some(b => b.id === o.id), 'retired invalid key is not "to swap"');
  assert.ok(!dueKeys(vault.read().keys).some(r => r.id === o.id), 'no reminders for retired keys');

  const probed = [];
  const fetchImpl = async (url, init) => { probed.push(init?.headers?.Authorization || init?.headers?.['x-api-key'] || url); return new Response('{}', { status: 200 }); };
  const results = await checkAllKeys(vault, { fetchImpl });
  assert.ok(!results.some(r => r.id === o.id), 'retired key not checked');
  assert.ok(!probed.some(p => String(p).includes(SECRETS.old)), 'retired secret never sent');

  const data = vault.read();
  for (const alias of ['ik:free', 'ik:cheap', 'ik:fast', 'ik:best']) {
    assert.ok(!resolveAlias(alias, data).some(c => c.key.id === o.id), `${alias} skips retired keys`);
  }
});

test('the gateway never sends a retired key (Anthropic route uses every Anthropic key)', async () => {
  const a = vault.addKey({ name: 'Claude old', provider: 'anthropic', secret: SECRETS.antA, baseUrl: anthA.url });
  vault.addKey({ name: 'Claude new', provider: 'anthropic', secret: SECRETS.antB, baseUrl: anthB.url });
  vault.updateKey(a.id, { lifecycle: 'revoked' });
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault });
  base = `http://127.0.0.1:${await gw.start(0)}`;
  const r = await fetch(`${base}/anthropic/v1/messages`, { method: 'POST', headers: { 'x-api-key': uk, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).from, 'B');
  assert.equal(anthA.seen.length, 0, 'revoked key never reached its provider');
});

test('the register export: metadata only, right columns and sections', () => {
  vault.assignRegisterNumbers();
  const d = vault.read();
  const scoped = vault.createScopedKey({ label: 'research-bot', providers: ['openai'] });
  assert.ok(scoped);
  vault.addCredential?.({ provider: 'r2', name: 'Backups bucket', fields: { accessKeyId: 'FAKEr2ACCESSKEYID0001', secretAccessKey: 'FAKEr2SECRETKEY000000000000002', accountId: 'acct123' }, notes: 'nightly' });
  const md = buildRegister(vault.read(), { profileName: 'Work', appVersion: '9.9.9' });
  // never a secret, never a masked secret
  for (const k of vault.read().keys) {
    assert.ok(!md.includes(k.secret), 'no secret');
    assert.ok(!md.includes(V.maskSecret(k.secret)), 'no masked secret');
    assert.ok(!md.includes(k.secret.slice(-8)), 'no secret tail');
  }
  assert.ok(!md.includes('FAKEr2SECRETKEY') && !md.includes('FAKEr2ACCESSKEYID') && !md.includes('acct123'), 'no credential fields');
  assert.match(md, /^---\ntitle: API Key Register \(Work\)/);
  assert.match(md, /generated_by: InfinityKeys 9\.9\.9/);
  assert.match(md, /\| K-001 \| Groq main \| Groq \| line one line two \| work \| vault only \| InfinityKeys → Work → Groq main \| 2026-11-01 \| none \|/);
  assert.match(md, /\| K-003 \| OpenAI new \| OpenAI \|.*universal key \(chain #1\); unique keys: research-bot/);
  const [active, retired] = md.split('## Superseded and revoked keys');
  assert.ok(!active.includes('OpenAI old') && retired.includes('| K-002 | OpenAI old |'));
  assert.match(retired, /\| superseded \| K-003 \|/, 'status + replaced-by');
  assert.match(retired, /old \\\| key/, 'pipes escaped, first note line only');
  assert.ok(!retired.includes('second line'));
  assert.match(md, /## Cloud & storage credentials[\s\S]*Backups bucket/);
  assert.equal(d.keys.length, vault.read().keys.length);
});

test('register numbers: legacy keys get numbers in the order they were added, once', () => {
  vault.mutate(d => { for (const k of d.keys) delete k.regNo; delete d.registerSeq; });
  assert.ok(vault.assignRegisterNumbers() > 0);
  const nums = vault.read().keys.map(k => k.regNo);
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b), 'creation order');
  assert.equal(new Set(nums).size, nums.length, 'unique');
  assert.equal(vault.assignRegisterNumbers(), 0, 'idempotent');
  const k = vault.addKey({ name: 'later', provider: 'groq', secret: 'gsk_FAKEregisterLATER00000000000006' });
  assert.equal(k.regNo, Math.max(...nums) + 1, 'new keys continue the sequence');
});

test('encrypted/plain export carries the register fields across an import', () => {
  const payload = buildExport(vault.read());
  const g = payload.keys.find(k => k.name === 'Groq main');
  assert.equal(g.purpose, 'line one line two');
  assert.equal(payload.keys.find(k => k.name === 'OpenAI old').lifecycle, 'superseded');
  tempHome();   // a second, empty vault
  const v2 = new V.Vault().init();
  importExport(v2, payload);
  const back = v2.listKeys();
  assert.equal(back.find(k => k.name === 'Groq main').environment, 'work');
  assert.equal(back.find(k => k.name === 'Groq main').issuedAt, '2026-11-01');
  assert.equal(back.find(k => k.name === 'OpenAI old').lifecycle, 'superseded');
  process.env.INFINITYKEYS_HOME = home;
});

test('CLI: `register` writes a 0600 file without secrets; `env` skips retired keys', () => {
  const env = { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' };
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-reg-')), 'register.md');
  execFileSync(process.execPath, [path.join(root, 'src/cli/infinitykeys.js'), 'register', out], { env });
  const md = fs.readFileSync(out, 'utf8');
  assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  for (const s of Object.values(SECRETS)) assert.ok(!md.includes(s));
  assert.match(md, /K-0\d\d \| Groq main/);
  const envFile = path.join(path.dirname(out), 'keys.env');
  execFileSync(process.execPath, [path.join(root, 'src/cli/infinitykeys.js'), 'env', envFile], { env });
  const envText = fs.readFileSync(envFile, 'utf8');
  assert.ok(!envText.includes(SECRETS.old) && !envText.includes(SECRETS.antA), 'retired keys left out of .env');
  assert.ok(envText.includes(SECRETS.groq));
  const list = execFileSync(process.execPath, [path.join(root, 'src/cli/infinitykeys.js'), 'list'], { env, encoding: 'utf8' });
  assert.match(list, /\[superseded\] OpenAI old/);
});
