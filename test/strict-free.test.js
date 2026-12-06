import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

test('explicit ik:free cannot reach paid, unknown, spoofed, or native provider routes', async t => {
  const home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  const { cleanCombo, previewFreeCodingCombo } = await import('../src/core/combos.js');
  const { resolveAlias, anthropicModelFor } = await import('../src/core/routing.js');
  const vault = new Vault().init();
  const add = (name, provider, opts = {}) => vault.addKey({ name, provider, secret: 'fixture-not-a-real-credential-' + name, ...opts }).id;
  const paid = add('paid', 'openai');
  const anthropic = add('native', 'anthropic');
  const deepseek = add('deepseek', 'deepseek');
  const google = add('google', 'google');
  const free = add('free', 'openrouter');
  const spoof = add('spoof', 'openrouter', { baseUrl: 'https://example.invalid/v1' });
  const first = 'fixture/unavailable:free', second = 'openrouter/free';
  vault.setChain([{ keyId: paid, model: 'gpt-4.1' }, { keyId: deepseek, model: 'deepseek-chat' }, { keyId: google, model: 'gemini-2.5-flash' },
    { keyId: spoof, model: second }, { keyId: free, model: second }]);
  const pick = entries => vault.updateSettings({ routes: { 'ik:free': entries } });
  vault.updateSettings({ pricingOverrides: { 'gpt-4.1': { in: 0, out: 0 }, 'unknown-model': { in: 0, out: 0 } } });
  const attempts = [];
  let failAll = false;
  const gw = createGateway({ vault, fetchImpl: async (url, opts) => {
    const body = JSON.parse(opts.body);
    attempts.push({ url, model: body.model });
    if (failAll || body.model === first) return Response.json({ error: { message: 'model unavailable' } }, { status: 410 });
    return Response.json({ id: 'fixture', choices: [{ message: { content: 'free fixture' }, finish_reason: 'stop' }] });
  } });
  const port = await gw.start(0);
  t.after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const uk = vault.getSettings().universalKey;
  const messages = [{ role: 'user', content: 'Hi' }];
  const routes = [
    ['/v1/chat/completions', { model: 'ik:free', messages }],
    ['/v1/responses', { model: 'ik:free', input: 'Hi' }],
    ['/anthropic/v1/messages', { model: 'ik:free', max_tokens: 32, messages }],
    ['/deepseek/v1/messages', { model: 'ik:free', max_tokens: 32, messages }],
    ['/gemini/v1beta/models/ik:free:generateContent', { contents: [{ role: 'user', parts: [{ text: 'Hi' }] }] }]
  ];
  const send = (entry, extra = {}) => fetch(`http://127.0.0.1:${port}${entry[0]}`, { method: 'POST',
    headers: { authorization: 'Bearer ' + uk, 'x-api-key': uk, 'x-goog-api-key': uk, 'content-type': 'application/json' },
    body: JSON.stringify({ ...entry[1], ...extra }) });
  pick([{ provider: 'openai', model: 'gpt-4.1' }, { provider: 'anthropic', model: 'claude-sonnet-4-6' },
    { provider: 'openrouter', model: 'unknown-model' }]);
  assert.equal(anthropicModelFor('ik:free', vault.getSettings()), null);
  assert.deepEqual(resolveAlias('ik:free', vault.read(), vault.getSettings().pricingOverrides), []);
  for (const entry of routes) {
    const r = await send(entry);
    assert.equal(r.status, 503, entry[0]);
    await r.text();
  }
  const spaced = await send(routes[0], { model: ' IK:FREE ' });
  assert.equal(spaced.status, 503); await spaced.text();
  assert.equal(attempts.length, 0);
  pick([]);
  for (const entry of routes) {
    const r = await send(entry);
    assert.equal(r.status, 200, entry[0]);
    await r.text();
  }
  assert.deepEqual(attempts.splice(0), routes.map(() => ({ url: 'https://openrouter.ai/api/v1/chat/completions', model: second })));
  for (const extra of [{ models: ['openai/gpt-4.1'] }, { plugins: [{ id: 'web' }] }, { tools: [{ type: 'web_search_preview' }] },
    { provider: { order: ['OpenAI'] } }, { web_search_options: {} }, { modalities: ['audio'] },
    { messages: [{ role: 'user', content: [{ type: 'file', file: { filename: 'fixture.pdf', file_data: 'fixture' } }] }] }]) {
    const r = await send(routes[0], extra);
    assert.equal(r.status, 400, JSON.stringify(extra)); await r.text();
  }
  assert.equal(attempts.length, 0);
  pick([{ provider: 'openrouter', model: first }, { provider: 'openai', model: 'gpt-4.1' }, { provider: 'openrouter', model: second }]);
  const success = await send(routes[0], { stream: true });
  assert.equal(success.status, 200); await success.text();
  assert.deepEqual(attempts.splice(0).map(a => a.model), [first, second]);
  failAll = true;
  pick([{ provider: 'openrouter', model: second }, { provider: 'openai', model: 'gpt-4.1' }]);
  const exhausted = await send(routes[0]); assert.equal(exhausted.status, 410); await exhausted.text();
  assert.deepEqual(attempts.splice(0).map(a => a.model), [second]);
  vault.updateSettings({ pricingOverrides: { 'openrouter/openrouter/free': { in: 1, out: 1 } } });
  const changed = await send(routes[0]); assert.equal(changed.status, 503); await changed.text();
  assert.equal(attempts.length, 0);
  failAll = false;
  vault.updateSettings({ pricingOverrides: {} });
  const preview = previewFreeCodingCombo(vault.read());
  assert.deepEqual(preview, { name: 'free-coding', strategy: 'free-priority', targets: [{ keyId: free, model: second, weight: 1 }] });
  assert.deepEqual(vault.getSettings().combos, [], 'preview must not save');
  assert.throws(() => cleanCombo({ ...preview, strategy: 'priority' }, vault.read().keys), /require the Free only/);
  assert.throws(() => cleanCombo({ ...preview, targets: [{ keyId: paid, model: 'gpt-4.1' }] }, vault.read().keys), /needs an OpenRouter key/);
  const c = cleanCombo(preview, vault.read().keys);
  // Old imports or hand-edited config still cannot bypass the execution policy.
  vault.updateSettings({ combos: [{ ...c, targets: [{ keyId: paid, model: 'gpt-4.1' }, ...c.targets] }] });
  assert.equal(previewFreeCodingCombo(vault.read()).name, 'free-coding-2');
  for (const entry of routes) {
    const comboPath = entry[0].replace('ik:free:generateContent', 'free-coding:generateContent');
    const result = await send([comboPath, entry[1]], { model: ' free-coding ' });
    assert.equal(result.status, 200, comboPath); await result.text();
  }
  assert.deepEqual(attempts.splice(0), routes.map(() => ({ url: 'https://openrouter.ai/api/v1/chat/completions', model: second })));
  const blockedAddOn = await send(routes[0], { model: 'free-coding', plugins: [{ id: 'web' }] });
  assert.equal(blockedAddOn.status, 400); await blockedAddOn.text();
  vault.updateSettings({ combos: [] });
  const removed = await send(routes[0], { model: 'free-coding' });
  assert.equal(removed.status, 503); await removed.text();
  assert.deepEqual(attempts, [], 'a deleted preset name cannot fall through to normal paid routing');
});
