// Providers often answer with another model name than the one asked for. What was spent still counts towards a limit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome, mockServer } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { createGateway } = await import('../src/core/gateway.js');
let vault, gw, base, up, answerAs = '';

before(async () => {
  const usage = { prompt_tokens: 100_000, completion_tokens: 100_000, total_tokens: 200_000 };   // $2 at the prices below
  up = await mockServer((req, body) => JSON.parse(body).stream
    ? { headers: { 'Content-Type': 'text/event-stream' }, stream: [`data: ${JSON.stringify({ model: answerAs, choices: [{ delta: { content: 'ok' } }] })}\n\n`, `data: ${JSON.stringify({ model: answerAs, choices: [], usage })}\n\n`, 'data: [DONE]\n\n'] }
    : { body: { model: answerAs, choices: [{ message: { role: 'assistant', content: 'ok' } }], usage } });
  vault = new Vault().init();
  vault.setChain([{ keyId: vault.addKey({ name: 'A', provider: 'custom', secret: 'fake-a-000000000000', baseUrl: up.url }).id, model: 'my-model' }]);
  vault.updateSettings({ pricingOverrides: { 'my-model': { in: 10, out: 10 }, 'dear-model': { in: 20, out: 20 } } });
  gw = createGateway({ vault }); base = `http://127.0.0.1:${await gw.start(0)}`;
});
after(async () => { await gw.stop(); await up.close(); });
const allowed = async (name, stream, label) => {
  answerAs = name;
  const { key } = vault.createScopedKey({ label, budgetUsd: 5, budgetPeriod: 'total' });
  let n = 0;
  for (let i = 0; i < 8; i++) { const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', stream, max_tokens: 100_000, messages: [{ role: 'user', content: 'hi' }] }) }); await r.text(); if (r.ok) n++; }
  return n;
};
for (const stream of [false, true]) test(`a $5 budget stops after the same number of $2 calls, whatever the reply calls the model (${stream ? 'streamed' : 'in one piece'})`, async () => {
  const same = await allowed('my-model', stream, `same-${stream}`);
  assert.ok(same >= 2 && same <= 3, String(same));
  assert.equal(await allowed('backend/another-name', stream, `other-${stream}`), same);
  assert.equal(await allowed('', stream, `none-${stream}`), same);
  assert.ok(await allowed('dear-model', stream, `dear-${stream}`) < same, 'a name with a price of its own is charged at that price');
});
