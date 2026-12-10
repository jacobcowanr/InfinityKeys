// Uncensored models on server-controlled keys are never health-checked, so a stopped
// rented server cannot flag a good key as not working. Made-up keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, Vault, checker, healthReport;
before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  checker = await import('../src/core/checker.js');
  ({ healthReport } = await import('../src/core/health.js'));
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

const CHECK = { url: 'https://example.test/models' };
const fx = (n) => 'fixture-key-only-' + n;
const counting = (status) => { const f = async () => { f.calls++; return new Response('{}', { status }); }; f.calls = 0; return f; };
function link(v, id, state = 'running') {
  const d = v.read();
  d.keys.find(k => k.id === id).server = { host: 'thunder', accountKeyId: 'acct', state, idleMinutes: 20, port: 8000, uuid: 'abc123' };
  v.write(d);
}

test('an uncensored key on a linked, running server is skipped, never flagged', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'Heretic linked', provider: 'custom', secret: fx(1), baseUrl: 'https://example.test/v1', check: CHECK });
  link(v, k.id);
  const fetchImpl = counting(401);   // would say "invalid" if probed
  const r = await checker.checkOne(v, k.id, { fetchImpl });
  assert.equal(fetchImpl.calls, 0);
  assert.equal(r.state, 'unchecked');
  assert.match(r.message, /not checked/);
  assert.equal(v.getKey(k.id).status.state, 'unchecked');
  assert.ok(!healthReport(v).brokenKeys.some(b => b.name === 'Heretic linked'));
});

test('an uncensored RunPod pod key is skipped without probing the pod', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'Abliterated pod', provider: 'runpod', secret: fx(2), baseUrl: 'https://podabc123-8000.proxy.runpod.net/v1', check: CHECK });
  const fetchImpl = counting(503);
  const r = await checker.checkOne(v, k.id, { fetchImpl });
  assert.equal(fetchImpl.calls, 0);
  assert.equal(r.state, 'unchecked');
});

test('an uncensored key at a Thunder address is skipped without probing it', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'Heretic thunder', provider: 'custom', secret: fx(3), baseUrl: 'https://abc123uuid-8000.thundercompute.net/v1', check: CHECK });
  const fetchImpl = counting(503);
  const r = await checker.checkOne(v, k.id, { fetchImpl });
  assert.equal(fetchImpl.calls, 0);
  assert.equal(r.state, 'unchecked');
});

test('check-all leaves skipped uncensored server keys unchecked, not broken', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'Heretic all', provider: 'custom', secret: fx(4), baseUrl: 'https://example.test/v1', check: CHECK });
  link(v, k.id);
  const fetchImpl = counting(401);
  const results = await checker.checkAllKeys(v, { fetchImpl });
  const mine = results.find(r => r.id === k.id);
  assert.equal(mine.state, 'unchecked');
  assert.ok(!results.some(r => r.id === k.id && r.state === 'invalid'));
});

test('the health report counts a previously flagged uncensored server key as unchecked, not broken', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'Heretic stale', provider: 'custom', secret: fx(7), baseUrl: 'https://example.test/v1', check: CHECK });
  link(v, k.id, 'stopped');
  const before = healthReport(v).counts;
  v.setStatus(k.id, { state: 'invalid', checkedAt: new Date().toISOString(), httpStatus: 401, latencyMs: 10, message: 'Rejected by provider (revoked, expired or wrong key)' });
  const report = healthReport(v);
  assert.ok(!report.brokenKeys.some(b => b.id === k.id));
  assert.equal(report.counts.invalid, before.invalid, 'the stored invalid status does not reach the counts');
  assert.equal(report.counts.unchecked, before.unchecked, 'it is counted as unchecked instead');
  assert.equal(v.getKey(k.id).status.state, 'invalid', 'the stored status is untouched; only the report treats it as unchecked');
});

test('an uncensored cloud key is still probed, and a censored server key is still probed', async () => {
  const v = new Vault().init();
  const cloud = v.addKey({ name: 'Heretic cloud', provider: 'custom', secret: fx(5), baseUrl: 'https://example.test/v1', check: CHECK });
  const linked = v.addKey({ name: 'Alpha linked', provider: 'custom', secret: fx(6), baseUrl: 'https://example.test/v1', check: CHECK });
  link(v, linked.id);
  const fetchImpl = counting(200);
  assert.equal((await checker.checkOne(v, cloud.id, { fetchImpl })).state, 'valid');
  assert.equal((await checker.checkOne(v, linked.id, { fetchImpl })).state, 'valid');
  assert.equal(fetchImpl.calls, 2);
});

test('a Vast account key (no base URL) is still checked as an account key', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'Vast.ai', provider: 'vast', secret: fx(8), check: CHECK });
  const fetchImpl = counting(200);
  const r = await checker.checkOne(v, k.id, { fetchImpl });
  assert.equal(fetchImpl.calls, 1);
  assert.equal(r.state, 'valid');
});

test('uncensored Vast instance keys are skipped, however they are filed', async () => {
  const v = new Vault().init();
  const asVast = v.addKey({ name: 'Qwen Heretic instance', provider: 'vast', secret: fx(9), baseUrl: 'http://203.0.113.10:8000/v1', check: CHECK });
  const asCustom = v.addKey({ name: 'Gemma Heretic instance', provider: 'custom', secret: fx(10), baseUrl: 'http://203.0.113.11:8000/v1', check: CHECK });
  const fetchImpl = counting(404);   // the account-console answer that used to flag these
  for (const k of [asVast, asCustom]) {
    const r = await checker.checkOne(v, k.id, { fetchImpl });
    assert.equal(r.state, 'unchecked', k.name);
  }
  assert.equal(fetchImpl.calls, 0);
});

test('a censored Vast instance key is checked at its own base URL, not the account console', async () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'Alpha vast instance', provider: 'vast', secret: fx(11), baseUrl: 'https://instance.example.test/v1' });
  const urls = [];
  const fetchImpl = async (url) => { urls.push(String(url)); return new Response('{}', { status: 200 }); };
  const r = await checker.checkOne(v, k.id, { fetchImpl });
  assert.equal(r.state, 'valid');
  assert.ok(urls[0].startsWith('https://instance.example.test/v1/models'), urls[0]);
});

test('a plain-http instance address is not checked and not flagged, whatever the provider', async () => {
  const v = new Vault().init();
  const asVast = v.addKey({ name: 'Alpha vast http', provider: 'vast', secret: fx(12), baseUrl: 'http://203.0.113.12:8000/v1' });
  const asCustom = v.addKey({ name: 'Alpha custom http', provider: 'custom', secret: fx(13), baseUrl: 'http://203.0.113.13:8000/v1' });
  const fetchImpl = counting(200);
  for (const k of [asVast, asCustom]) {
    const r = await checker.checkOne(v, k.id, { fetchImpl });
    assert.equal(r.state, 'unchecked', k.name);
    assert.match(r.message, /refusing to send a key over http/);
  }
  assert.equal(fetchImpl.calls, 0);
});
