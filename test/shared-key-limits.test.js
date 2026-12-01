// Fixes for the 2026-11-27 security test: shared keys are limited to model requests, checks match what is sent,
// budgets need a price, provider errors are not relayed, and approvals are proven.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';

const OWNER = 'sk-proj-OWNERKEY0000000000000000000000';
let home, v, gw, base, mock, mport, createGateway, requestApproval, seen = [], mode = 'ok';

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  ({ createGateway, requestApproval } = await import('../src/core/gateway.js'));
  mock = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
    seen.push({ method: q.method, url: q.url, body: b, type: q.headers['content-type'] });
    if (mode === 'err') { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 'context_length_exceeded', message: `Incorrect key ${OWNER.slice(0, 12)} org-SECRETORG`, debug: q.headers } })); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, usage: { prompt_tokens: 10, completion_tokens: 10 } })); }); });
  mport = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  v = new Vault().init();
  const k = v.addKey({ name: 'OWNER_MAIN', provider: 'openai', secret: OWNER, baseUrl: `http://127.0.0.1:${mport}/v1` });
  v.setChain([{ keyId: k.id }]);
  gw = createGateway({ vault: v }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); mock.close(); fs.rmSync(home, { recursive: true, force: true }); });

let n = 0;
const shared = (o = {}) => v.createScopedKey({ label: `k${++n}`, ...o }).key;
const send = (path, key, { method = 'POST', body = '{"model":"gpt-4.1-mini","messages":[]}', type = 'application/json' } = {}) =>
  fetch(base + path, { method, headers: { authorization: `Bearer ${key}`, 'content-type': type }, body: method === 'GET' ? undefined : body });

test('a unique key cannot reach account endpoints; the universal key still can', async () => {
  const key = shared();
  for (const [method, p] of [['GET', '/v1/files'], ['DELETE', '/v1/files/file-1'], ['POST', '/v1/files'], ['GET', '/v1/fine_tuning/jobs'], ['GET', '/v1/responses/resp_1'], ['POST', '/v1/organization/projects']]) {
    seen = []; const r = await send(p, key, { method });
    assert.equal(r.status, 403, `${method} ${p}`); assert.equal(seen.length, 0, `${method} ${p} never reached the provider`);
  }
  for (const p of ['/v1/chat/completions', '/v1/completions', '/v1/responses', '/v1/embeddings']) assert.equal((await send(p, key)).status, 200, p);
  seen = []; assert.equal((await send('/v1/files', v.getSettings().universalKey, { method: 'GET' })).status, 200); assert.equal(seen.length, 1);
});

test('only a plain JSON body is accepted from a unique key, and exactly what was checked is sent', async () => {
  const key = shared({ models: ['gpt-4.1-mini'] });
  const fd = new FormData(); fd.set('model', 'gpt-5-expensive'); fd.set('file', new Blob(['x']), 'a.wav');
  seen = [];
  assert.equal((await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: fd })).status, 400);
  assert.equal((await send('/v1/chat/completions', key, { body: '﻿{"model":"gpt-5-expensive"}' })).status, 400);
  assert.equal((await send('/v1/chat/completions', key, { body: '{"model":["gpt-5-expensive"]}' })).status, 400);
  assert.equal(seen.length, 0);
  assert.equal((await send('/v1/chat/completions', key, { body: '{"model":"gpt-5-expensive","model":"gpt-4.1-mini"}', type: 'text/plain' })).status, 200);
  assert.ok(!seen[0].body.includes('gpt-5-expensive'), 'duplicate keys are collapsed before sending'); assert.equal(seen[0].type, 'application/json');
});

test('a budgeted key cannot use a model with no known price', async () => {
  const key = shared({ budgetUsd: 1 });
  seen = [];
  const r = await send('/v1/chat/completions', key, { body: '{"model":"some-unlisted-model-xyz","messages":[]}' });
  assert.equal(r.status, 403); assert.equal((await r.json()).error.type, 'infinitykeys_budget_unpriced'); assert.equal(seen.length, 0);
  assert.equal((await send('/v1/chat/completions', key)).status, 200, 'a priced model works');
  assert.equal((await send('/v1/chat/completions', shared(), { body: '{"model":"some-unlisted-model-xyz","messages":[]}' })).status, 200, 'no budget, no restriction');
});

test('a unique key gets a code, never the provider message, key fragments, headers or key names', async () => {
  mode = 'err';
  const r = await send('/v1/chat/completions', shared());
  const text = await r.text(); mode = 'ok';
  assert.equal(r.status, 400); assert.equal(JSON.parse(text).error.code, 'context_length_exceeded');
  for (const s of [OWNER, OWNER.slice(0, 12), 'org-SECRETORG', 'OWNER_MAIN', 'authorization']) assert.ok(!text.includes(s), s);
});

test('approval: a stand-in on the gateway port cannot say yes, and is never given the universal key', async () => {
  const got = [];
  const fake = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => { got.push(JSON.stringify(q.headers) + b); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"approved":true,"mac":"abcd"}'); }); });
  const port = await new Promise(r => fake.listen(0, '127.0.0.1', () => r(fake.address().port)));
  const d = await requestApproval({ port, info: { keyId: 'x' } });
  fake.close();
  assert.equal(d.approved, false); assert.match(d.reason, /did not come from this InfinityKeys vault/);
  assert.ok(!got.join('').includes(v.getSettings().universalKey));
});

test('approval: the real app is believed; a replayed or forged request is refused', async () => {
  gw.setApprover(async () => ({ approved: true }));
  const port = Number(new URL(base).port);
  let captured;
  const ok = await requestApproval({ port, info: { keyId: 'x', action: 'revoke_scoped_key' }, fetchImpl: (u, o) => { captured = o; return fetch(u, o); } });
  assert.equal(ok.approved, true);
  assert.equal((await fetch(base + '/infinitykeys/approval', { method: 'POST', headers: captured.headers, body: captured.body })).status, 401, 'replay');
  assert.equal((await fetch(base + '/infinitykeys/approval', { method: 'POST', headers: { 'x-infinitykeys-approval': 'nope' }, body: captured.body })).status, 401, 'forged');
  gw.setApprover(null);
});
