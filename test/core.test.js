import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome, mockServer } from './helpers.js';

let Vault, maskSecret, checkKey, classify, detectProvider, resetKeyCache, home;
before(async () => {
  home = tempHome();
  ({ Vault, maskSecret } = await import('../src/core/vault.js'));
  ({ checkKey, classify } = await import('../src/core/checker.js'));
  ({ detectProvider } = await import('../src/core/providers.js'));
  ({ resetKeyCache } = await import('../src/core/crypto.js'));
});

test('vault encrypts at rest and round-trips keys', () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'groq main', provider: 'groq', secret: 'gsk_supersecretvalue1234' });
  assert.equal(k.secret, undefined, 'public view must not expose the secret');
  assert.equal(k.masked, 'gsk_…1234');
  const raw = fs.readFileSync(path.join(home, 'vault.enc'), 'utf8');
  assert.ok(!raw.includes('gsk_supersecretvalue1234'), 'secret must not be stored in plaintext');
  assert.equal(v.getKey(k.id).secret, 'gsk_supersecretvalue1234');
  assert.equal(v.getKey('GROQ MAIN').id, k.id, 'lookup by name is case-insensitive');
  assert.throws(() => v.addKey({ secret: 'gsk_supersecretvalue1234' }), /already/);
  v.updateKey(k.id, { name: 'renamed' });
  assert.equal(v.listKeys()[0].name, 'renamed');
  assert.throws(() => v.setChain([{ keyId: k.id, model: 'm1' }, { keyId: 'missing' }]), /Unknown key id/, 'the chain only takes saved keys');
  v.setChain([{ keyId: k.id, model: 'm1' }, { keyId: k.id, model: 'dup' }]);
  assert.deepEqual(v.getChain().map(c => c.model), ['m1'], 'duplicates keep their first position');
  assert.equal(v.removeKey(k.id), true);
  assert.equal(v.getChain().length, 0, 'removing a key removes it from the chain');
});

test('vault refuses to create a new data key when a vault already exists', () => {
  const keyPath = path.join(home, 'master.key');
  const saved = fs.readFileSync(keyPath);
  fs.rmSync(keyPath);
  resetKeyCache();
  assert.throws(() => new Vault().read(), /missing/);
  fs.writeFileSync(keyPath, saved);
  resetKeyCache();
  assert.ok(new Vault().read().settings.universalKey.startsWith('ik-'));
});

test('bad keys carry a direct link to the provider API-key page', async () => {
  const { healthReport } = await import('../src/core/health.js');
  const v = new Vault().init();
  const g = v.addKey({ name: 'swap-groq', provider: 'groq', secret: 'gsk_swaptest000000000000001' });
  const c = v.addKey({ name: 'swap-custom', provider: 'custom', secret: 'custom-swaptest-00000000001', keyPageUrl: 'https://example.com/keys' });
  v.setStatus(g.id, { state: 'invalid' });
  v.setStatus(c.id, { state: 'no_credits' });
  assert.equal(v.listKeys().find(k => k.id === g.id).keyPage, 'https://console.groq.com/keys');
  const broken = healthReport(v).brokenKeys;
  assert.equal(broken.find(b => b.id === g.id).keyPageUrl, 'https://console.groq.com/keys');
  assert.equal(broken.find(b => b.id === c.id).keyPageUrl, 'https://example.com/keys', 'per-key override wins');
  v.removeKey(g.id); v.removeKey(c.id);
});

test('maskSecret hides short secrets entirely', () => {
  assert.equal(maskSecret('abc'), '••••');
  assert.equal(maskSecret('sk-ant-1234567890abcd'), 'sk-a…abcd');
});

test('provider detection by prefix (longest wins)', () => {
  assert.equal(detectProvider('sk-ant-api03-xyz'), 'anthropic');
  assert.equal(detectProvider('sk-or-v1-abc'), 'openrouter');
  assert.equal(detectProvider('sk-proj-abc'), 'openai');
  assert.equal(detectProvider('gsk_abc'), 'groq');
  assert.equal(detectProvider('AIzaSyABC'), 'google');
  assert.equal(detectProvider('nothing-known'), null);
});

test('status classification', () => {
  assert.equal(classify(200), 'valid');
  assert.equal(classify(401), 'invalid');
  assert.equal(classify(403), 'invalid');
  assert.equal(classify(402), 'no_credits');
  assert.equal(classify(429), 'rate_limited');
  assert.equal(classify(500), 'error');
  assert.equal(classify(400, { validStatuses: [400] }), 'valid');
  assert.equal(classify(400, {}, '{"error":{"message":"API key not valid. Please pass a valid API key."}}'), 'invalid');
  assert.equal(classify(400, {}, '{"error":"bad request"}'), 'error');
});

test('checkKey sends auth correctly and redacts the secret from messages', async () => {
  const secret = 'tok_abcdefghijklmnop';
  const srv = await mockServer((req) => req.headers.authorization === `Bearer ${secret}`
    ? { status: 401, body: { error: { message: `Invalid key ${secret}` } } } : { status: 200 });
  const r = await checkKey({ provider: 'custom', secret, check: { url: `${srv.url}/models`, auth: 'bearer' } });
  assert.equal(r.state, 'invalid');
  assert.equal(r.httpStatus, 401);
  assert.equal(r.message, 'Rejected by provider (revoked, expired or wrong key)');
  assert.ok(!r.message.includes(secret), 'secret is not stored on the status');

  const r2 = await checkKey({ provider: 'custom', secret, check: { url: `${srv.url}/x`, auth: 'header:X-Key' } });
  assert.equal(r2.state, 'valid');
  assert.equal(srv.seen[1].headers['x-key'], secret);
  await srv.close();
});

test('a provider error essay is not stored on the key or shown later', async () => {
  const secret = 'sk-proj-FAKEKEY000000000000000000';
  const essay = `Incorrect API key provided: ${secret}. You can find your API key at https://platform.openai.com/account/api-keys.`;
  const srv = await mockServer(() => ({ status: 401, body: { error: { message: essay } } }));
  const r = await checkKey({ provider: 'openai', secret, check: { url: `${srv.url}/models`, auth: 'bearer' } });
  assert.equal(r.message, 'Rejected by provider (revoked, expired or wrong key)');
  assert.ok(!r.message.includes(secret));
  assert.ok(!/https?:/.test(r.message));
  const bad = await mockServer(() => ({ status: 500, body: `boom ${secret} https://example.invalid/keys` }));
  const err = await checkKey({ provider: 'custom', secret, check: { url: `${bad.url}/models`, auth: 'bearer' } });
  assert.equal(err.message, 'Provider returned an unexpected response (HTTP 500)');
  assert.ok(!err.message.includes(secret));
  await srv.close();
  await bad.close();

  const v = new Vault().init();
  const k = v.addKey({ name: 'OpenAI (old)', provider: 'openai', secret });
  v.setStatus(k.id, { state: 'invalid', message: `Rejected by provider (revoked, expired or wrong key) — ${essay}` });
  const shown = v.listKeys().find(x => x.id === k.id);
  assert.equal(shown.status.message, 'Rejected by provider (revoked, expired or wrong key)');
  assert.ok(!JSON.stringify(shown).includes(secret));
  const { healthReport } = await import('../src/core/health.js');
  const broken = healthReport(v).brokenKeys.find(b => b.id === k.id);
  assert.equal(broken.message, shown.status.message);
  assert.ok(!broken.message.includes('platform.openai.com'));
});

test('checkKey reports unreachable providers as error and keys without a check as unchecked', async () => {
  const r = await checkKey({ provider: 'custom', secret: 'x'.repeat(20), check: { url: 'http://127.0.0.1:9/', auth: 'bearer' } }, { timeoutMs: 2000 });
  assert.equal(r.state, 'error');
  const r2 = await checkKey({ provider: 'custom', secret: 'x'.repeat(20) });
  assert.equal(r2.state, 'unchecked');
});

test('key notes persist encrypted, show on chain options, and stay searchable', () => {
  const v = new Vault().init();
  const secret = 'gsk_fakenotes00000000000000000000';
  const k = v.addKey({ name: 'github n8n', provider: 'groq', secret, notes: 'used for n8n' });
  assert.equal(k.notes, 'used for n8n');
  assert.equal(k.secret, undefined);
  const raw = fs.readFileSync(path.join(home, 'vault.enc'), 'utf8');
  assert.ok(!raw.includes('used for n8n'), 'notes must not sit in plaintext on disk');
  assert.equal(v.getKey(k.id).notes, 'used for n8n');
  v.setChain([{ keyId: k.id, model: '' }]);
  assert.equal(v.getChain()[0].notes, 'used for n8n');
  assert.equal(v.chainOptions()[0].keys[0].notes, 'used for n8n');
  v.updateKey(k.id, { notes: 'used for Claude' });
  assert.equal(v.listKeys().find(x => x.id === k.id).notes, 'used for Claude');
  const tooLong = 'x'.repeat(2500);
  v.updateKey(k.id, { notes: tooLong });
  assert.equal(v.listKeys().find(x => x.id === k.id).notes.length, 2000);
  v.removeKey(k.id);
});

test('secret swaps are versioned and restorable; history never leaks raw secrets', () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'hist groq', provider: 'groq', secret: 'gsk_history_original_000000001' });
  v.updateKey(k.id, { secret: 'gsk_history_second_00000000002' });
  v.updateKey(k.id, { secret: 'gsk_history_third_000000000003' });
  const pub = v.listKeys().find(x => x.id === k.id);
  assert.equal(pub.history.length, 2, 'two earlier versions archived');
  assert.ok(!JSON.stringify(pub).includes('gsk_history_original'), 'the public view carries no raw history secrets');
  assert.ok(pub.history.every(h => h.masked && h.secret === undefined), 'history entries are masked only');
  assert.equal(pub.history[0].masked, maskSecret('gsk_history_original_000000001'), 'oldest archive first, chronological');
  // Restore the original secret; the replaced one must be archived in turn.
  const restored = v.restoreKeyVersion(k.id, pub.history[0].at);
  assert.equal(v.getKey(k.id).secret, 'gsk_history_original_000000001');
  assert.equal(restored.history.length, 3, 'restore archives the replaced secret');
  assert.match(v.getKey(k.id).status.message, /restored/i);
  assert.throws(() => v.restoreKeyVersion(k.id, 'no-such-timestamp'), /no longer/);
  // Cap: keep rotating and the history stays bounded.
  for (let i = 0; i < 25; i++) v.updateKey(k.id, { secret: `gsk_hist_cap_${String(i).padStart(3, '0')}_xxxxxxxx` });
  assert.equal(v.getKey(k.id).history.length, 20, 'history is capped at 20');
  const hist = v.keyHistory(k.id);
  assert.equal(hist[0].secret, undefined, 'keyHistory() is masked too');
  assert.ok(hist.every(h => h.masked), 'keyHistory() returns masked entries only');
});

test('team members are unique keys with kind "member", reused engine unchanged', () => {
  const v = new Vault().init();
  const m = v.createScopedKey({ kind: 'member', label: 'Sam', providers: ['groq'], budgetUsd: 5, budgetPeriod: 'monthly' });
  assert.equal(m.scoped.kind, 'member', 'member kind stored');
  assert.ok(m.key.startsWith('ik-'), 'member key is a normal ik- gateway key');
  assert.equal(v.listScopedKeys().find(x => x.id === m.scoped.id).kind, 'member');
  assert.throws(() => v.createScopedKey({ kind: 'admin', label: 'X' }), /kind must be/, 'unknown kinds rejected');
  const a = v.createScopedKey({ label: 'Agent key' });
  assert.equal(a.scoped.kind, 'agent', 'agent kind is the default');
  v.revokeScopedKey(m.scoped.id);
  assert.ok(v.listScopedKeys().find(x => x.id === m.scoped.id).revokedAt, 'revoke works through the same engine');
});

test('honey tokens are hash-only canaries that the gateway can recognize', () => {
  const v = new Vault().init();
  const r = v.addHoneyToken({ label: 'decoy env', note: 'old-api.env' });
  assert.ok(r.token.startsWith('ik-'), 'honey tokens look like ordinary gateway keys');
  assert.ok(!JSON.stringify(v.listHoneyTokens()).includes(r.token), 'list never carries the plaintext token');
  assert.equal(v.listHoneyTokens()[0].hash, undefined, 'the hash never leaves the vault');
  assert.equal(v.listHoneyTokens()[0].triggerCount, 0, 'starts untouched');
  assert.ok(v.matchHoneyToken(r.token), 'the gateway can match the token');
  assert.equal(v.matchHoneyToken('ik-not-a-real-token-value'), null, 'other tokens do not match');
  assert.ok(!v.listKeys().some(k => k.secret === r.token), 'the honey token is never a vault key');
  const t = v.recordHoneyTrigger(r.honey.id, '100.101.102.103');
  assert.equal(t.triggerCount, 1, 'trigger recorded');
  assert.ok(t.triggeredAt, 'trigger timestamp set');
  assert.equal(t.lastSource, '100.101.102.103');
  assert.throws(() => v.addHoneyToken({ label: 'decoy env' }), /already exists/, 'labels are unique');
  v.removeHoneyToken(r.honey.id);
  assert.throws(() => v.recordHoneyTrigger(r.honey.id, 'x'), /not found/i, 'removed tokens stop matching');
});
