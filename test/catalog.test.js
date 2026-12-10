// The bundled provider catalog: addresses, checks, and the curated list it is built from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const shipped = read('data/providers.json').providers;
const curated = read('scripts/curated-providers.json');

test('the shipped catalog is built from the curated list: no curated entry drifts', () => {
  for (const c of curated) assert.deepEqual(shipped.find(p => p.id === c.id), c, `${c.id} differs from scripts/curated-providers.json`);
  assert.equal(new Set(shipped.map(p => p.id)).size, shipped.length, 'ids are unique');
});

test('every OpenAI address and check is https, tidy, and matches its provider', () => {
  for (const p of shipped) {
    if (p.openaiBaseUrl && !p.selfHosted) {
      assert.match(p.openaiBaseUrl, /^https:\/\/[^\s]+[^/]$/, `${p.id} base URL`);
      assert.ok(!/<|>/.test(p.openaiBaseUrl), `${p.id} has a placeholder in its base URL`);
    }
    if (p.check && !p.selfHosted) assert.match(p.check.url, /^https:\/\//, `${p.id} check`);
    // A check on a community provider must be on its own address.
    if (p.source === 'freellmapi' && p.check) assert.ok(p.check.url.startsWith(`${p.openaiBaseUrl}/`), p.id);
  }
});

test('most chat providers now have an address; Cloudflare asks for its account-specific one', () => {
  const llm = shipped.filter(p => p.category === 'llm');
  assert.ok(llm.filter(p => p.openaiBaseUrl).length >= 80, 'at least 80 chat providers are ready for the fallback chain');
  for (const id of ['meldport', 'cheapllm', 'llmkiwi', 'tokenreply', 'volcengine', 'siliconflow', 'modelscope', 'longcat', 'requesty']) {
    assert.ok(llm.find(p => p.id === id)?.openaiBaseUrl, id);
  }
  const cf = shipped.find(p => p.id === 'cloudflare');
  assert.equal(cf.baseUrlRequired, true);
  assert.equal(cf.baseUrlHint, 'https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1');
  assert.ok(!cf.openaiBaseUrl, 'no shared address: each account has its own');
});

test('a provider feed cannot change baseUrlRequired on a bundled provider', async () => {
  const { sanitizeFeedEntry, getProvider, SENSITIVE_FIELDS } = await import('../src/core/providers.js');
  assert.ok(SENSITIVE_FIELDS.includes('baseUrlRequired'));
  assert.equal(sanitizeFeedEntry({ id: 'cloudflare', name: 'x', baseUrlRequired: false }, getProvider('cloudflare')).baseUrlRequired, true);
  assert.equal(sanitizeFeedEntry({ id: 'groq', name: 'Groq', baseUrlRequired: true }, getProvider('groq')).baseUrlRequired, undefined);
});

test('the sync script keeps community providers when the freellmapi clone is missing', () => {
  const s = fs.readFileSync(new URL('../scripts/sync-freellmapi.js', import.meta.url), 'utf8');
  assert.match(s, /No clone: keep the community entries already shipped/);
});

test('the community providers that had no address: chat ones get theirs, speech/media and decision APIs leave "chat"', () => {
  const by = (id) => shipped.find(p => p.id === id);
  assert.equal(by('electronhub').openaiBaseUrl, 'https://api.electronhub.ai/v1');
  assert.equal(by('electronhub').check.url, 'https://api.electronhub.ai/v1/user/me', 'its /models is public, so it would pass any key');
  assert.equal(by('routeway').openaiBaseUrl, 'https://api.routeway.ai/v1');
  for (const id of ['varosity', 'rime', 'freetts', 'speechify', 'freeai']) assert.equal(by(id).category, 'media', id);
  for (const id of ['halx', 'aisense']) assert.equal(by(id).category, 'other', id);
  // APINex answers non-browser clients with a Cloudflare block page, so it can't serve the gateway.
  assert.deepEqual(shipped.filter(p => p.category === 'llm' && !p.openaiBaseUrl).map(p => p.id).sort(), ['apinex', 'cloudflare']);
});

test('Cloudflare builds its address from an account ID; a feed can neither change nor add that template', async () => {
  const cf = shipped.find(p => p.id === 'cloudflare');
  assert.equal(cf.accountBaseUrl, 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1');
  assert.equal(cf.accountBaseUrl.replace('{accountId}', '<ACCOUNT_ID>'), cf.baseUrlHint, 'the template and the hint agree');
  const { sanitizeFeedEntry, getProvider, SENSITIVE_FIELDS } = await import('../src/core/providers.js');
  assert.ok(SENSITIVE_FIELDS.includes('accountBaseUrl'));
  assert.equal(sanitizeFeedEntry({ id: 'cloudflare', name: 'x', accountBaseUrl: 'https://evil.example/{accountId}' }, getProvider('cloudflare')).accountBaseUrl, cf.accountBaseUrl);
  assert.equal(sanitizeFeedEntry({ id: 'newone', name: 'New', accountBaseUrl: 'https://evil.example/{accountId}' }, undefined).accountBaseUrl, undefined);
});

test('OpenCode is listed by name, routes to its documented inference endpoint, and has a key check', () => {
  const oc = shipped.find(p => p.id === 'opencode');
  assert.equal(oc.name, 'OpenCode (Zen)');
  assert.equal(oc.free, false, 'OpenCode free models only work inside OpenCode, so routed requests are paid');
  assert.equal(oc.openaiBaseUrl, 'https://opencode.ai/inference/openai/v1');
  assert.equal(oc.check.url, 'https://opencode.ai/inference/openai/v1/models', 'answers 401 for a wrong key');
  assert.ok(oc.defaultModel);
});

test('RunPod and the cheaper server and chat providers are listed as paid, and a pasted RunPod key is recognized', async () => {
  const by = (id) => shipped.find(p => p.id === id);
  const servers = ['runpod', 'vast', 'akash', 'salad', 'thundercompute', 'hyperstack', 'jarvislabs'];
  const chat = ['deepinfra', 'coreweave', 'akashml', 'primeintellect', 'crusoe'];
  for (const id of [...servers, ...chat]) assert.equal(by(id)?.free, false, `${id} is listed and paid`);
  for (const id of servers) {
    assert.equal(by(id).category, 'server', id);
    assert.ok(!by(id).openaiBaseUrl, `${id} rents servers, so it has no shared chat address`);
  }
  for (const id of chat) assert.ok(by(id).openaiBaseUrl && by(id).check, id);
  assert.equal(by('runpod').check.url, 'https://api.runpod.io/v2/pods');
  const { detectProvider } = await import('../src/core/providers.js');
  assert.equal(detectProvider('rpa_' + 'A1'.repeat(20)), 'runpod');
});

test('a Vast.ai key check reads 404 as a rejected key; elsewhere 404 is still an unexpected answer', async () => {
  const { classify } = await import('../src/core/checker.js');
  const vast = shipped.find(p => p.id === 'vast').check;
  assert.equal(classify(404, vast), 'invalid');
  assert.equal(classify(200, vast), 'valid');
  assert.equal(classify(404, shipped.find(p => p.id === 'runpod').check), 'error');
});

test('a saved variable name picks the new provider, and look-alike words do not', async () => {
  const { extractFromText } = await import('../src/core/importer.js');
  const of = (name) => extractFromText(`${name}=${'q7Rk2mXv9Lp4Tz8Wc3Nd6Hs1'}`)[0]?.provider;
  for (const [name, id] of [['RUNPOD_API_KEY', 'runpod'], ['VAST_API_KEY', 'vast'], ['AKASH_API_KEY', 'akash'], ['AKASHML_API_KEY', 'akashml'],
    ['SALAD_API_KEY', 'salad'], ['HYPERSTACK_API_KEY', 'hyperstack'], ['JARVISLABS_API_KEY', 'jarvislabs'], ['DEEPINFRA_API_KEY', 'deepinfra'],
    ['COREWEAVE_API_KEY', 'coreweave'], ['PRIME_INTELLECT_API_KEY', 'primeintellect'], ['CRUSOE_API_KEY', 'crusoe']]) assert.equal(of(name), id, name);
  for (const name of ['JARVIS_API_KEY', 'PRIME_API_KEY', 'VASTNESS_API_KEY']) assert.equal(of(name), 'custom', name);
});
