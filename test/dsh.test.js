import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome, mockServer } from './helpers.js';

test('DSH routes native DeepSeek and same-request OpenRouter free-model fallback; file uploads and other paths stay local', async (t) => {
  const home = tempHome();
  const { createGateway } = await import('../src/core/gateway.js');
  const { Vault } = await import('../src/core/vault.js');
  const native = [], keyDeepSeek = 'sk-fakeDeepSeek00000000000000', keyBackup = 'sk-or-v1-fakeBackup00000000000000000000000';
  let failNative = false; let failFree = false;
  const upstream = await mockServer((_req, body) => failFree && JSON.parse(body).model === 'openrouter/free'
    ? { status: 429, body: { error: { message: 'free route rate limit' } } }
    : { body: { choices: [{ message: { content: 'fallback OK' }, finish_reason: 'stop' }] } });
  const vault = new Vault().init();
  vault.addKey({ name: 'DeepSeek fixture', provider: 'deepseek', secret: keyDeepSeek });
  vault.addKey({ name: 'Backup fixture', provider: 'openrouter', secret: keyBackup });
  const deep = vault.getKey('DeepSeek fixture'), backup = vault.getKey('Backup fixture');
  vault.setChain([{ keyId: deep.id, model: 'deepseek-flash' }, { keyId: backup.id, model: 'openrouter/free' }]);
  const gw = createGateway({ vault, fetchImpl: async (url, opts) => {
    if (url === 'https://openrouter.ai/api/v1/chat/completions') return fetch(upstream.url + '/chat/completions', opts);
    if (url.startsWith(upstream.url + '/')) return fetch(url, opts);
    native.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    return failNative ? Response.json({ error: { type: 'authentication_error' } }, { status: 401 }) :
      Response.json({ type: 'message', content: [{ type: 'text', text: 'native OK' }], usage: { input_tokens: 2, output_tokens: 3 } });
  } });
  const port = await gw.start(0);
  t.after(async () => { await gw.stop(); await upstream.close(); fs.rmSync(home, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  const token = vault.getSettings().universalKey;
  const body = { model: 'deepseek-v4-pro', max_tokens: 256000, messages: [
    { role: 'system', content: 'Use short answers.' },
    { role: 'user', content: [{ type: 'text', text: 'Hello' }, { type: 'tool_addition', tool_name: 'example' }] }
  ] };
  const send = (p, k = token, overrides = {}) => fetch(base + '/deepseek' + p, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': k, 'anthropic-beta': 'fixture', 'x-deepseek-harness-test': 'private' },
    body: JSON.stringify({ ...body, ...overrides })
  });
  let r = await send('/v1/messages');
  assert.equal(r.status, 200); assert.equal((await r.json()).content[0].text, 'native OK');
  assert.equal(native[0].url, 'https://api.deepseek.com/anthropic/v1/messages');
  assert.equal(native[0].headers['x-api-key'], keyDeepSeek);
  assert.equal(native[0].headers['anthropic-beta'], 'fixture');
  assert.equal(native[0].headers['x-deepseek-harness-test'], undefined);
  assert.equal(native[0].body.model, 'deepseek-v4-pro');
  assert.equal(native[0].body.max_tokens, 256000);
  r = await send('/v1/messages/count_tokens');
  assert.equal(r.headers.get('x-infinitykeys-estimate'), 'true');
  assert.ok((await r.json()).input_tokens > 0);
  for (const path of ['/v1/files', '/v1/files/example', '/v1/other']) {
    r = await send(path); assert.equal(r.status, 404); await r.text();
  }
  assert.equal(native.length, 1);
  assert.equal(upstream.seen.length, 0);
  failNative = true;
  r = await send('/v1/messages');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
  assert.equal((await r.json()).content[0].text, 'fallback OK');
  const seen = upstream.seen[0], translated = JSON.parse(seen.body);
  assert.equal(seen.url, '/chat/completions');
  assert.equal(seen.headers.authorization, 'Bearer ' + keyBackup);
  assert.equal(seen.headers['x-api-key'], undefined);
  assert.equal(translated.model, 'openrouter/free');
  assert.equal(translated.max_tokens, undefined);
  assert.deepEqual(translated.messages[0], { role: 'system', content: 'Use short answers.' });
  assert.ok(!seen.body.includes('tool_addition'));
  const scoped = vault.createScopedKey({ label: 'DSH test', providers: ['openrouter'], models: ['deepseek-v4-pro', 'openrouter/free'] }).key;
  r = await send('/v1/messages', scoped);
  assert.equal(r.status, 200); assert.equal((await r.json()).content[0].text, 'fallback OK');
  assert.equal(native.length, 2, 'scoped key stays on its allowed provider');
  r = await send('/v1/messages', scoped, { stream: true });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const events = await r.text();
  assert.match(events, /event: message_start/);
  assert.match(events, /fallback OK/);
  assert.match(events, /event: message_stop/);
  // If the free model is rate-limited, this scoped credential must not fall back to a paid model,
  // even one under the same provider. The client's DSH model name and actual routed model are both scoped.
  vault.addKey({ name: 'Paid test route', provider: 'openrouter', secret: 'sk-or-v1-paidFixture000000000000000000000', baseUrl: upstream.url });
  const paid = vault.getKey('Paid test route');
  vault.setChain([...vault.getChain(), { keyId: paid.id, model: 'openai/gpt-4o-mini' }]);
  failFree = true;
  r = await send('/v1/messages', scoped);
  assert.equal(r.ok, false);
  await r.text();
  assert.ok(upstream.seen.every(x => JSON.parse(x.body).model === 'openrouter/free'), 'never sends to the paid route');
  // An explicit free alias must not use a native DeepSeek key or a priced custom target.
  const nativeBeforeFreeAlias = native.length;
  failFree = false;
  const alias = await send('/v1/messages', token, { model: 'ik:free' });
  assert.equal(alias.status, 200);
  assert.equal((await alias.json()).content[0].text, 'fallback OK');
  assert.equal(native.length, nativeBeforeFreeAlias);
  vault.updateSettings({ routes: { 'ik:free': [{ provider: 'openrouter', model: 'openai/gpt-4o-mini' }] },
    pricingOverrides: { 'gpt-4o-mini': { in: 0, out: 0 } } });
  const beforePriced = upstream.seen.length;
  const pricedAlias = await send('/v1/messages', token, { model: 'ik:free' });
  assert.equal(pricedAlias.status, 503);
  await pricedAlias.text();
  assert.equal(native.length, nativeBeforeFreeAlias);
  assert.equal(upstream.seen.length, beforePriced);
});

test('DSH translated tool-use round trip preserves the call and submits a synthetic tool result', async (t) => {
  const home = tempHome();
  const { createGateway } = await import('../src/core/gateway.js');
  const { Vault } = await import('../src/core/vault.js');
  const upstream = await mockServer((_req, body) => {
    const b = JSON.parse(body);
    if (b.messages.some(m=>m.role==='tool')) return {body:{choices:[{message:{content:'The fixture returned blue.'},finish_reason:'stop'}]}};
    return {body:{choices:[{message:{content:null,tool_calls:[{
      id:'fixture-call',type:'function',function:{name:'fixture_color',arguments:'{}'}
    }]},finish_reason:'tool_calls'}]}};
  });
  const v = new Vault().init();
  const entry=v.addKey({provider:'ollama',name:'Local tool fixture',secret:'fake-tool-fixture-only',baseUrl:upstream.url});
  v.setChain([{keyId:entry.id,model:'local-fixture'}]);
  const g=createGateway({vault:v,fetchImpl:(url,init)=>{
    assert.ok(url.startsWith(upstream.url+'/'));
    return fetch(url,init);
  }});
  const url=`http://127.0.0.1:${await g.start(0)}/deepseek/v1/messages`;
  t.after(async()=>{await g.stop();await upstream.close();fs.rmSync(home,{recursive:true,force:true});});
  const user={role:'user',content:'Ask the fixture for its color.'};
  const tools=[{name:'fixture_color',input_schema:{type:'object',properties:{}}}];
  const send=messages=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-api-key':v.getSettings().universalKey},body:JSON.stringify({model:'deepseek-flash',messages,tools,max_tokens:128})});
  let r=await send([user]);
  assert.equal(r.status,200);
  const first=await r.json();
  assert.equal(first.stop_reason,'tool_use');
  const call=first.content.find(c=>c.type==='tool_use');
  assert.equal(call.name,'fixture_color'); assert.equal(call.id,'fixture-call');
  r=await send([user,{role:'assistant',content:[call]},{role:'user',content:[{type:'tool_result',tool_use_id:call.id,content:'blue'}]}]);
  assert.equal(r.status,200);
  assert.equal((await r.json()).content[0].text,'The fixture returned blue.');
  const b=JSON.parse(upstream.seen[1].body);
  assert.deepEqual(b.messages.find(m=>m.role==='tool'),{role:'tool',tool_call_id:'fixture-call',content:'blue'});
});
