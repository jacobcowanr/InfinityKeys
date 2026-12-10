// The gateway never calls a server that is stopped, and counts requests to linked servers while they run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let Vault, createGateway, createUse, checkOne;
let vault, gw, use, base, uk, srv, cloud, clock = 1_000_000;
const calls = [];
let behaviour;   // (url, init) => Response for the server's key
let cloudBehaviour = null;   // the same for the other key; null answers 200

const ok = () => new Response(JSON.stringify({ id: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } });
async function fakeFetch(url, init) {
  calls.push(url);
  return url.startsWith('https://server.example') ? behaviour(url, init) : cloudBehaviour ? cloudBehaviour(url, init) : ok();
}
const post = (key = uk, extra = {}) => fetch(`${base}/v1/chat/completions`, {
  method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }), ...extra
});
const state = (s) => { vault.patchServer(srv, { state: s }); vault.setStatus(srv, { state: 'unchecked' }); calls.length = 0; behaviour = ok; clock += 3_600_000; };
const settle = async (fn) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise(r => setTimeout(r, 5)); };

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  ({ createGateway } = await import('../src/core/gateway.js'));
  ({ createUse } = await import('../src/core/server-use.js'));
  ({ checkOne } = await import('../src/core/checker.js'));
  vault = new Vault().init();
  srv = vault.addKey({ name: 'my server', provider: 'custom', secret: 'fake-server-0000000000', baseUrl: 'https://server.example/v1' }).id;
  cloud = vault.addKey({ name: 'cloud', provider: 'custom', secret: 'fake-cloud-00000000000', baseUrl: 'https://cloud.example/v1' }).id;
  vault.setServer(srv, { host: 'thunder', accountKeyId: cloud, state: 'running', idleMinutes: 20, port: 8000, message: '' });
  use = createUse({ now: () => clock });
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault, fetchImpl: fakeFetch, now: () => clock, use });
  base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(() => gw.stop());

for (const s of ['stopped', 'starting', 'stopping']) {
  test(`a ${s} server is skipped without being called`, async () => {
    vault.setChain([{ keyId: srv, model: 'm' }, { keyId: cloud, model: 'm' }]);
    state(s);
    assert.equal((await post()).status, 200);
    assert.deepEqual(calls, ['https://cloud.example/v1/chat/completions']);
  });
}

test('when only a stopped server could answer, the error says to press Start', async () => {
  vault.setChain([{ keyId: srv, model: 'm' }]);
  state('stopped');
  const res = await post();
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error.type, 'infinitykeys_server_stopped');
  assert.equal(body.error.message, 'my server is stopped. Press Start in InfinityKeys.');
  assert.deepEqual(calls, []);
});

test('a unique key is not told the saved key\'s name', async () => {
  vault.setChain([{ keyId: srv, model: 'm' }]);
  state('stopped');
  const { key } = vault.createScopedKey({ label: 'agent', providers: ['custom'] });
  const body = await (await post(key)).json();
  assert.equal(body.error.message, 'Your server is stopped. Press Start in InfinityKeys.');
});

test('an open stream counts as in progress until it ends', async () => {
  vault.setChain([{ keyId: srv, model: 'm' }]);
  state('running');
  let ctl;
  behaviour = () => new Response(new ReadableStream({ start(c) { ctl = c; c.enqueue(new TextEncoder().encode('data: {"a":1}\n\n')); } }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const res = await post();
  try { assert.equal(use.inFlight(srv), 1); } finally { ctl.close(); await res.text(); }
  await settle(() => use.inFlight(srv) === 0);
  assert.equal(use.inFlight(srv), 0);
  assert.equal(use.lastUsed(srv), clock);
});

test('a failed or abandoned request is not left counted', async () => {
  vault.setChain([{ keyId: srv, model: 'm' }]);
  state('running');
  behaviour = () => new Response('{}', { status: 500 });
  await (await post()).text();
  assert.equal(use.inFlight(srv), 0);

  state('running');
  behaviour = () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); };
  await (await post()).text();
  assert.equal(use.inFlight(srv), 0);

  state('running');
  behaviour = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const abort = new AbortController();
  const gone = post(uk, { signal: abort.signal }).catch(() => {});
  await settle(() => use.inFlight(srv) === 1);
  try { assert.equal(use.inFlight(srv), 1); } finally { abort.abort(); await gone; }
  await settle(() => use.inFlight(srv) === 0);
  assert.equal(use.inFlight(srv), 0);
});

test('a server stopped while a request was still on an earlier key is not called', async () => {
  vault.setChain([{ keyId: cloud, model: 'm' }, { keyId: srv, model: 'm' }]);
  state('running');
  cloudBehaviour = () => { vault.patchServer(srv, { state: 'stopping' }); return new Response('{}', { status: 500 }); };
  try {
    await (await post()).text();
    assert.deepEqual(calls, ['https://cloud.example/v1/chat/completions']);
    assert.equal(use.inFlight(srv), 0);
  } finally { cloudBehaviour = null; }
});

test('a health check is not use', async () => {
  const seen = use.lastUsed(srv);
  clock += 60_000;
  await checkOne(vault, srv, { fetchImpl: async () => ok() });
  assert.equal(use.lastUsed(srv), seen);
});
