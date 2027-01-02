// "Remove all data": fake keys, temp home, file keystore only.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome, assertMode } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let V, W, C, home, vault;
const S = { a: 'gsk_FAKEwipeTEST000000000000000001', b: 'sk-proj-FAKEwipeTEST0000000000000002', c: 'sk-ant-FAKEwipeTEST00000000000000003', t: 'sk-ant-oat01-FAKEwipeTEST0000000000000004', r: 'sk-ant-ort01-FAKEwipeTEST0000000000000005' };

before(async () => {
  home = tempHome();
  V = await import('../src/core/vault.js');
  W = await import('../src/core/wipe.js');
  C = await import('../src/core/crypto.js');
});

/** A fresh vault with 3 keys, a chain, a cloud credential, a unique key, history files and a spend cap. */
function seed() {
  for (const f of fs.readdirSync(home)) fs.rmSync(path.join(home, f), { recursive: true, force: true });
  C.resetKeyCache();
  vault = new V.Vault().init();
  const a = vault.addKey({ name: 'Groq', provider: 'groq', secret: S.a, purpose: 'research' });
  const b = vault.addKey({ name: 'OpenAI', provider: 'openai', secret: S.b });
  vault.addKey({ name: 'Claude', provider: 'anthropic', secret: S.c });
  vault.setChain([{ keyId: a.id, model: 'm1' }, { keyId: b.id }]);
  vault.addCredential({ provider: 'r2', name: 'Backups bucket', fields: { accessKeyId: 'FAKEr2ACCESS00000001', secretAccessKey: 'FAKEr2SECRET0000000000000000002', accountId: 'acct1' } });
  vault.addOAuthToken({ provider: 'anthropic', name: 'Claude Code login', fields: { accessToken: S.t, refreshToken: S.r, scopes: 'user:inference' } });
  vault.createScopedKey({ label: 'research-bot', providers: ['groq'] });
  vault.updateSettings({ gatewayPort: 18999, caps: { dailyUsd: 5, perKey: { [a.id]: { dailyUsd: 1 } } } });
  vault.mutate(d => { d.reports = [{ at: new Date().toISOString(), ok: true, output: 'report mentioning Groq' }]; });
  for (const f of ['usage.json', 'audit.jsonl', 'gateway-log.jsonl', 'reminders-state.json']) fs.writeFileSync(path.join(home, f), '{"fake":true}\n');
  return vault;
}
beforeEach(() => seed());

const bakFiles = () => fs.readdirSync(home).filter(f => f.startsWith('vault.enc.bak-pre-removeall-'));

test('preview gives counts only, never secrets', () => {
  const p = W.previewRemoveAll(vault);
  assert.deepEqual({ keys: p.keys, credentials: p.credentials, oauthTokens: p.oauthTokens, chain: p.chain, scopedKeys: p.scopedKeys }, { keys: 3, credentials: 1, oauthTokens: 1, chain: 2, scopedKeys: 1 });
  assert.equal(p.history, true);
  const text = JSON.stringify(p);
  for (const s of Object.values(S)) assert.ok(!text.includes(s));
});

test('the exact phrase is required, and a refusal removes nothing', () => {
  for (const bad of [undefined, '', 'remove all', 'REMOVE', 'REMOVE  ALL', ' REMOVE ALL', 'yes']) {
    assert.throws(() => W.removeAllData(vault, { confirm: bad }), /Type REMOVE ALL/);
  }
  assert.equal(vault.listKeys().length, 3);
  assert.equal(bakFiles().length, 0, 'no safety copy made for a refused request');
});

test('removes keys, credentials and the chain; keeps settings, unique keys and history by default', () => {
  const before = vault.getSettings();
  const r = W.removeAllData(vault, { confirm: 'REMOVE ALL' });
  assert.deepEqual(r.removed, { keys: 3, credentials: 1, oauthTokens: 1, chain: 2, scopedKeys: 0 });
  assert.equal(vault.listOAuthTokens().length, 0, 'OAuth tokens are removed too');
  assert.equal(vault.listKeys().length, 0);
  assert.equal(vault.getChain().length, 0);
  assert.equal(vault.listCredentials().length, 0);
  // settings survive
  const after = vault.getSettings();
  for (const k of ['universalKey', 'gatewayPort', 'appearance', 'security', 'network', 'alerts']) assert.deepEqual(after[k], before[k], `${k} unchanged`);
  assert.equal(after.gatewayPort, 18999);
  assert.deepEqual(after.caps.perKey, {}, 'per-key caps point at removed keys, so they go too');
  assert.equal(after.caps.dailyUsd, 5, 'the all-keys cap stays');
  // not requested -> kept
  assert.equal(vault.read().scopedKeys.length, 1, 'unique keys kept');
  assert.equal(vault.read().reports.length, 1, 'monitor reports kept');
  for (const f of ['usage.json', 'audit.jsonl', 'gateway-log.jsonl']) assert.ok(fs.existsSync(path.join(home, f)), `${f} kept`);
});

test('register numbers are never reused after a removal', () => {
  const maxBefore = Math.max(...vault.read().keys.map(k => k.regNo));
  W.removeAllData(vault, { confirm: 'REMOVE ALL' });
  const k = vault.addKey({ name: 'New', provider: 'groq', secret: 'gsk_FAKEwipeNEW0000000000000000009' });
  assert.equal(k.regNo, maxBefore + 1);
});

test('the safety copy is a 0600, byte-identical copy, and restoring it brings the keys back', () => {
  const original = fs.readFileSync(path.join(home, 'vault.enc'));
  const r = W.removeAllData(vault, { confirm: 'REMOVE ALL' });
  assert.ok(r.safetyCopy && path.basename(r.safetyCopy).startsWith('vault.enc.bak-pre-removeall-'));
  assertMode(r.safetyCopy, 0o600);
  assert.deepEqual(fs.readFileSync(r.safetyCopy), original, 'byte-identical to the vault before removal');
  assert.ok(!fs.readFileSync(r.safetyCopy, 'utf8').includes(S.a), 'still encrypted');
  assert.equal(new V.Vault().listKeys().length, 0);
  // undo: put it back (the app would be quit; here we just reset the key cache)
  fs.copyFileSync(r.safetyCopy, path.join(home, 'vault.enc'));
  C.resetKeyCache();
  const back = new V.Vault();
  assert.deepEqual(back.listKeys().map(k => k.name).sort(), ['Claude', 'Groq', 'OpenAI']);
  assert.equal(back.getKey('Groq').secret, S.a);
  assert.equal(back.getChain().length, 2);
});

test('keepSafetyCopy:false makes no copy', () => {
  const r = W.removeAllData(vault, { confirm: 'REMOVE ALL', keepSafetyCopy: false });
  assert.equal(r.safetyCopy, null);
  assert.equal(bakFiles().length, 0);
  assert.equal(vault.listKeys().length, 0);
});

test('if the safety copy cannot be made, NOTHING is removed', () => {
  // A folder sits at the copy's path. A read-only folder would not stop root, or Windows.
  const now = new Date('2026-01-02T03:04:05Z');
  const blocker = path.join(home, 'vault.enc.bak-pre-removeall-2026-01-02_03-04-05');
  fs.mkdirSync(blocker);
  try {
    assert.throws(() => W.removeAllData(vault, { confirm: 'REMOVE ALL', now }), /nothing was removed/);
  } finally { fs.rmdirSync(blocker); }
  assert.equal(vault.listKeys().length, 3, 'keys still there');
  assert.equal(vault.getChain().length, 2);
  assert.equal(vault.listCredentials().length, 1);
  assert.equal(bakFiles().length, 0, 'no half-written copy left behind');
});

test('an earlier safety copy with the same name is never deleted', () => {
  const now = new Date('2026-01-02T03:04:05Z');
  const earlier = path.join(home, 'vault.enc.bak-pre-removeall-2026-01-02_03-04-05');
  fs.writeFileSync(earlier, 'earlier safety copy');
  assert.throws(() => W.removeAllData(vault, { confirm: 'REMOVE ALL', now }), /nothing was removed \(EEXIST\)/);
  assert.equal(fs.readFileSync(earlier, 'utf8'), 'earlier safety copy', 'the existing copy is untouched');
  assert.equal(vault.listKeys().length, 3, 'keys still there');
});

test('unique keys: removed only when asked', () => {
  W.removeAllData(vault, { confirm: 'REMOVE ALL', scopedKeys: true });
  assert.equal(vault.read().scopedKeys.length, 0);
  assert.equal(vault.read().reports.length, 1, 'history untouched');
});

test('history: usage, audit, gateway log, reminders state and monitor reports go only when asked', () => {
  fs.mkdirSync(path.join(home, 'cache'), { recursive: true });
  fs.writeFileSync(path.join(home, 'cache', 'abc.json'), '{}');
  fs.writeFileSync(path.join(home, 'audit.1.jsonl'), '{}\n');
  const r = W.removeAllData(vault, { confirm: 'REMOVE ALL', history: true });
  assert.equal(r.history, true);
  for (const f of ['usage.json', 'audit.jsonl', 'audit.1.jsonl', 'gateway-log.jsonl', 'reminders-state.json']) assert.ok(!fs.existsSync(path.join(home, f)), `${f} removed`);
  assert.ok(!fs.existsSync(path.join(home, 'cache', 'abc.json')), 'cache cleared');
  assert.equal(vault.read().reports.length, 0);
  assert.equal(vault.read().scopedKeys.length, 1, 'unique keys untouched');
});

test('removing from an already-empty vault is harmless', () => {
  W.removeAllData(vault, { confirm: 'REMOVE ALL', keepSafetyCopy: false });
  const r = W.removeAllData(vault, { confirm: 'REMOVE ALL', keepSafetyCopy: false });
  assert.deepEqual(r.removed, { keys: 0, credentials: 0, oauthTokens: 0, chain: 0, scopedKeys: 0 });
});

test('after a removal the rest of the app still works on the empty vault', async () => {
  W.removeAllData(vault, { confirm: 'REMOVE ALL' });
  const { healthReport } = await import('../src/core/health.js');
  const { buildRegister } = await import('../src/core/register.js');
  const h = healthReport(vault);
  assert.equal(h.counts.total, 0);
  assert.ok(h.issues.some(i => /chain is empty/i.test(i)), 'it tells you the chain is empty');
  assert.match(buildRegister(vault.read(), {}), /No active keys/);
});

test('wiring: Touch ID / passcode gate, locked refusal, typed phrase and the Settings Danger zone', async () => {
  const { securityLowering, LOCKED_ALLOWED } = await import('../src/main/policy.js');
  assert.match(securityLowering('data:removeAll', [{}], {}) || '', /remove all/i, 'needs the Touch ID / passcode check');
  assert.ok(!LOCKED_ALLOWED.has('data:removeAll') && !LOCKED_ALLOWED.has('data:removePreview'), 'refused while locked');
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  const h = main.slice(main.indexOf("handle('data:removeAll'"), main.indexOf("handle('data:removeAll'") + 1500);
  assert.match(h, /removeAllData\(vault, \{ confirm: opts\.confirm/);
  assert.match(h, /appendAudit\(\{ event: 'remove_all'/, 'audited');
  assert.match(h, /scans\.clear\(\); leakScans\.clear\(\)/, 'scans that held secrets are dropped');
  assert.ok(!/safetyCopy: r\.safetyCopy[^b]/.test(h) || /basename/.test(h), 'only the file name goes back to the renderer');
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /data-act="removeAll"/);
  assert.match(app, /Danger zone/);
  assert.match(app, /value="remove"[^>]*disabled/, 'the confirm button starts disabled');
  assert.match(app, /go\.disabled = ph\.value !== p\.phrase/, 'enabled only once the phrase matches exactly');
  assert.match(app, /data:removeAll', \{ confirm: ph\.value/, 'the typed phrase is sent to (and re-checked by) the main process');
});

test('Remove all data ends every remote connection and queues it for the relay', async () => {
  const R = await import('../src/core/remote-connections.js');
  const id = (c) => `c_${c.repeat(22)}`;
  const me = R.identity(vault);
  R.setRemote(vault, { on: true });
  for (const c of ['a', 'b', 'c']) R.addConnection(vault, { id: id(c), name: c, redirectHost: 'client.example.com', access: 'manage' });
  R.removeConnection(vault, id('a'));
  assert.equal(W.previewRemoveAll(vault).remoteConnections, 2, 'the window says so first');
  W.removeAllData(vault, { confirm: 'REMOVE ALL', keepSafetyCopy: false });
  const { remote } = vault.read();
  assert.deepEqual(remote.connections, []);
  assert.deepEqual(remote.removals.sort(), [id('a'), id('b'), id('c')]);
  assert.deepEqual(R.identity(vault), me, 'the key pair signs those removals');
  assert.equal(remote.on, true, 'settings are never touched');
});
