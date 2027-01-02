// A provider that goes quiet, or only says it is still working, must not keep the next key from being tried.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway, sseStartsWithError } = await import('../src/core/gateway.js');
const WAIT = 400, PLAIN = 1200, wait = ms => new Promise(r => setTimeout(r, ms));
const servers = []; let vault, gw, base, uk, play;
const word = t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`, ALIVE = ': PROCESSING\n\n', SSE = { 'content-type': 'text/event-stream' };
const listen = async handler => { const s = http.createServer(async (req, res) => { for await (const _ of req); await handler(res); }); await new Promise(r => s.listen(0, '127.0.0.1', r)); servers.push(s); return `http://127.0.0.1:${s.address().port}/v1`; };

before(async () => {
  vault = new Vault().init();
  const first = await listen(res => play(res)), second = await listen(res => { res.writeHead(200, SSE); res.end(word('from the second key') + 'data: [DONE]\n\n'); });
  vault.setChain([['first', first], ['second', second]].map(([name, baseUrl]) => ({ keyId: vault.addKey({ name, provider: 'custom', secret: `fake-${name}-000000000`, baseUrl }).id, model: 'm' })));
  uk = vault.getSettings().universalKey;
  gw = createGateway({ vault, firstByteMs: { stream: WAIT, plain: PLAIN, local: WAIT } }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { for (const s of servers) { s.closeAllConnections(); s.close(); } await gw.stop(); });
const ask = async (how, stream = true) => {
  play = how;
  const t = Date.now();
  const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', stream, messages: [{ role: 'user', content: 'x' }] }), signal: AbortSignal.timeout(6000) });
  return { text: await r.text(), ms: Date.now() - t, key: r.headers.get('x-infinitykeys-key') };
};
const CASES = {
  'an error whose text never ends': res => { res.writeHead(500, { 'content-type': 'application/json' }); res.write('{"error":'); },
  '"still working", then silence': res => { res.writeHead(200, SSE); res.write(ALIVE); },
  '"still working", then an error': async res => { res.writeHead(200, SSE); res.write(ALIVE); await wait(50); res.end('data: {"error":{"message":"overloaded"}}\n\n'); },
  '"still working" and an error at once': res => { res.writeHead(200, SSE); res.end(`${ALIVE}data: {"error":{"message":"overloaded"}}\n\n`); },
  '"still working", then nothing at all': async res => { res.writeHead(200, SSE); res.write(ALIVE); await wait(50); res.destroy(); }
};
const fresh = () => { gw.stop(); gw = createGateway({ vault, firstByteMs: { stream: WAIT, plain: PLAIN, local: WAIT } }); return gw.start(0).then(p => { base = `http://127.0.0.1:${p}`; for (const k of vault.listKeys()) vault.setStatus(k.id, { state: 'valid' }); }); };
for (const [name, how] of Object.entries(CASES)) test(`${name}: the next key answers`, async () => {
  await fresh();
  const r = await ask(how);
  assert.equal(r.key, 'second'); assert.match(r.text, /from the second key/); assert.doesNotMatch(r.text, /overloaded/); assert.ok(r.ms < WAIT * 4, `${r.ms} ms`);
});

test('a slow model that keeps saying it is working is waited for, and its whole answer arrives', async () => {
  for (const beats of [3, 8]) {   // less and more than the longer wait
    await fresh();
    const r = await ask(async res => { res.writeHead(200, SSE); for (let i = 0; i < beats; i++) { res.write(ALIVE); await wait(WAIT / 2); } res.end(word('thought ') + word('about it') + 'data: [DONE]\n\n'); });
    assert.equal(r.key, 'first', `${beats} signs of life`); assert.match(r.text, /thought [^]*about it[^]*\[DONE\]/); assert.equal(r.text.split('PROCESSING').length - 1, beats);
  }
});
test('after the longer wait the signs of life are passed on, so the client knows it is not stuck', async () => {
  await fresh();
  let seen = 0;
  play = async res => { res.writeHead(200, SSE); for (let i = 0; i < 12 && !res.destroyed; i++) { res.write(ALIVE); await wait(WAIT / 2); } res.end(word('done')); };
  const t = Date.now();
  const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${uk}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', stream: true, messages: [] }) });
  seen = Date.now() - t; await r.text();
  assert.ok(seen >= PLAIN - 100 && seen < PLAIN + WAIT * 2, `the answer started after ${seen} ms`);
});

test('an error event is recognised behind comments', () => {
  assert.equal(sseStartsWithError(`${ALIVE}${ALIVE}data: {"error":{}}\n\n`), true); assert.equal(sseStartsWithError(': hi\ndata: {"error":{}}\n\n'), true);
  assert.equal(sseStartsWithError(`${ALIVE}${word('x')}`), false); assert.equal(sseStartsWithError(ALIVE), false);
});
