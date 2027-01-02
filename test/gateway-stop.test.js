// Stopping the gateway (to restart it, lock the app or switch profiles) never waits for a reply that goes on and on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway } = await import('../src/core/gateway.js');
const { inTurn } = await import('../src/core/in-turn.js').catch(() => ({}));
const wait = ms => new Promise(r => setTimeout(r, ms));
let vault, server, words;
before(async () => {
  server = http.createServer(async (req, res) => {
    for await (const _ of req);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (let i = 0; i < words && !res.destroyed; i++) { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `w${i} ` } }] })}\n\n`); await wait(50); }
    res.end('data: [DONE]\n\n');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  vault = new Vault().init();
  vault.setChain([{ keyId: vault.addKey({ name: 'A', provider: 'custom', secret: 'fake-a-000000000000', baseUrl: `http://127.0.0.1:${server.address().port}/v1` }).id, model: 'm' }]);
});
after(() => { server.closeAllConnections(); server.close(); });
const during = async (gw, port) => {
  const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', stream: true, messages: [] }) });
  return r.text().catch(e => `cut off: ${e.message}`);
};
const timed = async p => { const t = Date.now(); await Promise.race([p, wait(4000)]); return Date.now() - t; };

test('an endless reply is cut off after the grace time, and the port is free for the next gateway', async () => {
  words = Infinity;
  const gw = createGateway({ vault }), port = await gw.start(0), reply = during(gw, port);
  await wait(200);
  const ms = await timed(gw.stop({ graceMs: 300 }));
  assert.ok(ms >= 250 && ms < 1500, `${ms} ms`); assert.match(await reply, /^cut off/); assert.equal(gw.running, false);
  const next = createGateway({ vault }); assert.equal(await next.start(port), port); await next.stop();
});
test('without being told how long, it still ends by itself', async () => {
  words = Infinity;
  const gw = createGateway({ vault }), port = await gw.start(0), reply = during(gw, port);
  await wait(200); assert.ok(await timed(gw.stop()) < 3500); assert.match(await reply, /^cut off/);
});
test('a reply that is almost done gets to finish, and then nothing is waited for', async () => {
  words = 8;
  const gw = createGateway({ vault }), port = await gw.start(0), reply = during(gw, port);
  await wait(100);
  const ms = await timed(gw.stop({ graceMs: 3000 }));
  assert.match(await reply, /w7 [^]*\[DONE\]/); assert.ok(ms < 1500, `${ms} ms`);
});

test('inTurn: calls run one after the other, each gets its own answer, and a failure does not block the next', async () => {
  let running = 0, most = 0; const order = [];
  const f = inTurn(async n => { most = Math.max(most, ++running); await wait(20); running--; order.push(n); if (n === 2) throw new Error('two'); return n * 10; });
  const r = await Promise.allSettled([1, 2, 3].map(n => f(n)));
  assert.equal(most, 1); assert.deepEqual(order, [1, 2, 3]);
  assert.deepEqual(r.map(x => x.value ?? x.reason.message), [10, 'two', 30]);
});
