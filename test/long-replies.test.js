// A reply may take as long as it needs while it keeps coming. Only silence ends it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway } = await import('../src/core/gateway.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let goSilent = false;
const up = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const stream = JSON.parse(body).stream;
  res.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' });
  if (!stream) res.write('{"choices":[{"message":{"content":"');
  for (let i = 0; i < 10; i++) { if (goSilent && i === 2) return; res.write(stream ? `data: {"choices":[{"delta":{"content":"${i}"}}]}\n\n` : String(i)); await sleep(150); }
  res.end(stream ? 'data: [DONE]\n\n' : '"}}]}');
});
await new Promise(r => up.listen(0, '127.0.0.1', r));
const vault = new Vault().init();
vault.setChain([{ keyId: vault.addKey({ name: 'A', provider: 'custom', secret: 'fake-a-000000000000', baseUrl: `http://127.0.0.1:${up.address().port}` }).id, model: 'm' }]);
const gw = createGateway({ vault, quietMs: 600 }); const base = `http://127.0.0.1:${await gw.start(0)}`;
after(async () => { await gw.stop({ graceMs: 0 }); up.closeAllConnections(); up.close(); });
const ask = async stream => {
  const t = Date.now(); let text = '', cut = false;
  try { const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}` }, body: JSON.stringify({ model: 'auto', stream, messages: [{ role: 'user', content: 'hi' }] }) });
    if (!r.ok) cut = true; for await (const c of r.body) text += Buffer.from(c); } catch { cut = true; }
  return { text, cut, ms: Date.now() - t };
};
for (const stream of [true, false]) test(`${stream ? 'streamed' : 'in one piece'}: a steady reply longer than the limit arrives whole, a silent one is ended`, async () => {
  goSilent = false; const whole = await ask(stream);
  assert.ok(!whole.cut, 'not cut off'); assert.ok(whole.ms > 1200);
  assert.match(whole.text, stream ? /"content":"9"[^]*\[DONE\]/ : /0123456789/);
  goSilent = true; const silent = await ask(stream);
  assert.ok(silent.cut); assert.ok(silent.ms > 500 && silent.ms < 2500, `${silent.ms} ms`);
});
