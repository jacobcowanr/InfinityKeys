// Combos: named model lists sent as the "model", with routing strategies. Fake keys and a fake provider only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempHome } from './helpers.js';
import { cleanCombo, upsertCombo, removeCombo, findCombo, createComboState, comboCandidates, previewCombos, STRATEGY_IDS, contextRequirement } from '../src/core/combos.js';

const key = (id, provider, extra = {}) => ({ id, name: id.toUpperCase(), provider, secret: 'x', ...extra });
const KEYS = [key('a', 'openai'), key('b', 'mistral'), key('c', 'groq'), key('ant', 'anthropic'),
  key('old', 'openai', { lifecycle: 'revoked' })];
const cand = (id, model, weight = 1) => ({ key: KEYS.find(k => k.id === id), model, weight });
const ids = (list) => list.map(c => c.key.id);
/** A rand() that replays the given numbers, then repeats the last one. */
const seq = (...n) => { let i = 0; return () => n[Math.min(i++, n.length - 1)]; };

// ---- Saving and checking ----

test('a combo is checked and tidied before it is saved', () => {
  const c = cleanCombo({ name: ' fast-code ', strategy: 'round-robin', targets: [
    { keyId: 'a', model: 'gpt-x', weight: 500 }, { keyId: 'a', model: 'GPT-X' }, { keyId: 'b', model: '', weight: 0 }] }, KEYS);
  assert.deepEqual(c, { name: 'fast-code', strategy: 'round-robin', targets: [{ keyId: 'a', model: 'gpt-x', weight: 100 }, { keyId: 'b', model: '', weight: 1 }] });
  assert.equal(cleanCombo({ name: 'p', targets: [{ keyId: 'c' }] }, KEYS).strategy, 'priority', 'priority is the default');
  for (const [bad, msg] of [
    [{ name: 'has space', targets: [{ keyId: 'a' }] }, /letters, digits/],
    [{ name: 'ik:mine', targets: [{ keyId: 'a' }] }, /letters, digits/],
    [{ name: 'AUTO', targets: [{ keyId: 'a' }] }, /auto/],
    [{ name: 'x', strategy: 'fastest', targets: [{ keyId: 'a' }] }, /Unknown strategy/],
    [{ name: 'x', targets: [] }, /at least one/],
    [{ name: 'x', targets: [{ keyId: 'nope' }] }, /not saved/],
    [{ name: 'x', targets: [{ keyId: 'old' }] }, /retired/]
  ]) assert.throws(() => cleanCombo(bad, KEYS), msg, JSON.stringify(bad));
  assert.throws(() => cleanCombo({ name: 'x', targets: Array.from({ length: 33 }, (_, i) => ({ keyId: 'a', model: `m${i}` })) }, KEYS), /up to 32/);
});

test('combos are added, renamed, replaced and deleted by name (any case)', () => {
  let list = upsertCombo([], { name: 'one', targets: [{ keyId: 'a' }] }, KEYS);
  list = upsertCombo(list, { name: 'two', targets: [{ keyId: 'b' }] }, KEYS);
  assert.throws(() => upsertCombo(list, { name: 'ONE', targets: [{ keyId: 'c' }] }, KEYS, 'two'), /already a combo/);
  list = upsertCombo(list, { name: 'One', strategy: 'random', targets: [{ keyId: 'c' }] }, KEYS);   // same name: replaces
  assert.deepEqual(list.map(c => [c.name, c.strategy]), [['One', 'random'], ['two', 'priority']]);
  list = upsertCombo(list, { name: 'three', targets: [{ keyId: 'b' }] }, KEYS, 'TWO');             // rename keeps its place
  assert.deepEqual(list.map(c => c.name), ['One', 'three']);
  assert.equal(findCombo(list, 'THREE').name, 'three');
  assert.equal(findCombo(list, 'gpt-4o'), null);
  assert.deepEqual(removeCombo(list, 'one').map(c => c.name), ['three']);
  assert.throws(() => removeCombo(list, 'zzz'), /No combo/);
  assert.throws(() => upsertCombo(Array.from({ length: 50 }, (_, i) => ({ name: `c${i}`, targets: [] })), { name: 'more', targets: [{ keyId: 'a' }] }, KEYS), /up to 50/);
});

test('the preview names keys and flags deleted or retired ones, never secrets', () => {
  const data = { keys: KEYS, chain: [{ keyId: 'b', model: 'mistral-small' }],
    settings: { combos: [{ name: 'p', strategy: 'weighted', targets: [{ keyId: 'b', model: '', weight: 3 }, { keyId: 'gone', model: 'm' }, { keyId: 'old', model: 'm' }] }] } };
  const [p] = previewCombos(data);
  assert.equal(p.strategyLabel, 'Weighted');
  assert.deepEqual(p.targets.map(t => [t.keyName, t.shownModel ?? null, !!t.missing, t.usable ?? null]),
    [['B', 'mistral-small', false, true], ['(deleted key)', null, true, null], ['OLD', 'm', false, false]]);
  assert.ok(!JSON.stringify(p).includes('"secret"'));
});

// ---- Strategies ----

test('every strategy is known and gives back every target exactly once', () => {
  assert.equal(STRATEGY_IDS.length, 11);
  const s = createComboState();
  const list = [cand('a', 'm1'), cand('b', 'm2'), cand('c', 'm3'), cand('ant', 'm4')];
  for (const strategy of STRATEGY_IDS) {
    for (let r = 0; r < 5; r++) {
      const out = s.order({ name: 'all', strategy }, list);
      assert.deepEqual(ids(out).sort(), ids(list).sort(), strategy);
    }
  }
});

test('priority, round-robin and last-known-good', () => {
  const s = createComboState();
  const list = [cand('a', 'm1'), cand('b', 'm2'), cand('c', 'm3')];
  assert.deepEqual(ids(s.order({ name: 'p', strategy: 'priority' }, list)), ['a', 'b', 'c']);
  const rr = { name: 'rr', strategy: 'round-robin' };
  assert.deepEqual([0, 1, 2, 3].map(() => ids(s.order(rr, list))[0]), ['a', 'b', 'c', 'a']);
  assert.deepEqual(ids(s.order(rr, list)), ['b', 'c', 'a'], 'the rest follow in list order');
  const lkg = { name: 'lkg', strategy: 'last-known-good' };
  assert.deepEqual(ids(s.order(lkg, list)), ['a', 'b', 'c'], 'list order until something answers');
  s.record(lkg, list[2], true, 100);
  assert.deepEqual(ids(s.order(lkg, list)), ['c', 'a', 'b']);
  s.record(lkg, list[2], false); s.record(lkg, list[1], true, 100);
  assert.deepEqual(ids(s.order(lkg, list)), ['b', 'a', 'c']);
});

test('weighted, random and shuffled-deck use the random source', () => {
  const list = [cand('a', 'm1', 1), cand('b', 'm2', 3)];
  // total weight 4: a draw below 1 picks a, anything else picks b
  assert.equal(ids(createComboState({ rand: seq(0.1) }).order({ name: 'w', strategy: 'weighted' }, list))[0], 'a');
  assert.equal(ids(createComboState({ rand: seq(0.5) }).order({ name: 'w', strategy: 'weighted' }, list))[0], 'b');
  let firstB = 0; const s = createComboState();
  for (let i = 0; i < 4000; i++) if (s.order({ name: 'w', strategy: 'weighted' }, list)[0].key.id === 'b') firstB++;
  assert.ok(firstB > 2700 && firstB < 3300, `about 3 in 4 start on b (${firstB})`);

  const three = [cand('a', 'm1'), cand('b', 'm2'), cand('c', 'm3')];
  const d = createComboState();
  for (let round = 0; round < 4; round++) {
    const firsts = [0, 1, 2].map(() => ids(d.order({ name: 'deck', strategy: 'strict-random' }, three))[0]);
    assert.deepEqual(firsts.sort(), ['a', 'b', 'c'], 'each target once per round');
  }
  const r = createComboState({ rand: seq(0) });   // Fisher-Yates with 0s rotates left
  assert.deepEqual(ids(r.order({ name: 'r', strategy: 'random' }, three)), ['b', 'c', 'a']);
});

test('least-used, cheapest first and fastest first', () => {
  const s = createComboState();
  const list = [cand('a', 'm1'), cand('b', 'm2'), cand('c', 'm3')];
  const lu = { name: 'lu', strategy: 'least-used' };
  s.record(lu, list[0], true, 10); s.record(lu, list[0], false); s.record(lu, list[1], true, 10);
  assert.deepEqual(ids(s.order(lu, list)), ['c', 'b', 'a']);

  const priced = [cand('ant', 'pricey-1'), cand('a', 'unknown-model-zz'), cand('b', 'cheap-1')];   // b is a free-tier provider, but overrides win
  const overrides = { 'pricey-': { in: 10, out: 30 }, 'cheap-': { in: 0.1, out: 0.2 } };
  assert.deepEqual(ids(s.order({ name: 'c', strategy: 'cost-optimized' }, priced, { overrides })), ['b', 'ant', 'a'], 'unknown price last');

  // Timings belong to the target (key + model), not the combo, so a fresh state here.
  const t = createComboState(); const lat = { name: 'lat', strategy: 'latency-optimized' };
  t.record(lat, list[0], true, 900); t.record(lat, list[1], true, 200);
  assert.deepEqual(ids(t.order(lat, list)), ['c', 'b', 'a'], 'untimed first so it gets timed, then fastest');
  t.record(lat, list[2], true, 500);
  assert.deepEqual(ids(t.order(lat, list)), ['b', 'c', 'a']);
});

test('best of two prefers the target with the better record', () => {
  const s = createComboState({ rand: seq(0, 0) });   // samples index 0 and index 1
  const list = [cand('a', 'm1'), cand('b', 'm2'), cand('c', 'm3')];
  const p = { name: 'p2c', strategy: 'p2c' };
  for (let i = 0; i < 5; i++) { s.record(p, list[0], false); s.record(p, list[1], true, 300); }
  assert.deepEqual(ids(s.order(p, list)), ['b', 'a', 'c']);
});

test('candidates per route: Anthropic keys native on /anthropic, the others translated', () => {
  const data = { keys: [...KEYS, key('nourl', 'custom')], chain: [{ keyId: 'c', model: 'llama-chain' }],
    settings: {} };
  const combo = { name: 'mix', targets: [{ keyId: 'ant', model: 'claude-x' }, { keyId: 'c', model: '' }, { keyId: 'old', model: 'm' }, { keyId: 'nourl', model: 'm' }, { keyId: 'gone', model: 'm' }] };
  assert.deepEqual(comboCandidates(combo, data, 'openai').map(c => [c.key.id, c.model, !!c.translate]),
    [['ant', 'claude-x', false], ['c', 'llama-chain', false]], 'retired, deleted and address-less keys are left out; blank model = chain model');
  assert.deepEqual(comboCandidates(combo, data, 'anthropic').map(c => [c.key.id, c.model, c.nativeModel || null, !!c.translate]),
    [['ant', 'claude-x', 'claude-x', false], ['c', 'llama-chain', null, true]]);
});

// ---- Through the gateway ----

const KA = 'test-fake-key-aaaaaaaaaaaaaaaaaaaaaaaa';
const KB = 'test-fake-key-bbbbbbbbbbbbbbbbbbbbbbbb';
const KANT = 'sk-ant-api03-FAKECOMBO00000000000000000000000';
let home, v, gw, base, mock, seen = [], failing = new Set(), aId, bId, antId;

before(async () => {
  home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  mock = http.createServer((q, res) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
    const body = b ? JSON.parse(b) : null;
    seen.push({ url: q.url, model: body?.model });
    const who = q.url.split('/')[1];
    if (failing.has(who)) { res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"down"}}'); }
    if (who === 'ant') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'native' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'x', model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: `from ${who}` } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  }); });
  const mport = await new Promise(r => mock.listen(0, '127.0.0.1', () => r(mock.address().port)));
  v = new Vault().init();
  aId = v.addKey({ name: 'KEY_A', provider: 'openai', secret: KA, baseUrl: `http://127.0.0.1:${mport}/a/v1` }).id;
  bId = v.addKey({ name: 'KEY_B', provider: 'mistral', secret: KB, baseUrl: `http://127.0.0.1:${mport}/b/v1` }).id;
  antId = v.addKey({ name: 'KEY_ANT', provider: 'anthropic', secret: KANT, baseUrl: `http://127.0.0.1:${mport}/ant` }).id;
  v.setChain([{ keyId: bId, model: 'chain-b' }]);
  v.updateSettings({ combos: [
    { name: 'duo', strategy: 'priority', targets: [{ keyId: aId, model: 'model-a', weight: 1 }, { keyId: bId, model: 'model-b', weight: 1 }] },
    { name: 'turns', strategy: 'round-robin', targets: [{ keyId: aId, model: 'model-a', weight: 1 }, { keyId: bId, model: 'model-b', weight: 1 }] },
    { name: 'claude-mix', strategy: 'priority', targets: [{ keyId: antId, model: 'claude-x', weight: 1 }, { keyId: aId, model: 'model-a', weight: 1 }] }
  ] });
});
after(async () => { await gw?.stop(); mock.closeAllConnections(); mock.close(); fs.rmSync(home, { recursive: true, force: true }); });

/** A new gateway (fresh cooldowns and strategy state) with every key healthy again. */
async function fresh() {
  if (gw) await gw.stop();
  for (const id of [aId, bId, antId]) v.setStatus(id, { state: 'valid' });
  const { createGateway } = await import('../src/core/gateway.js');
  gw = createGateway({ vault: v });
  base = `http://127.0.0.1:${await gw.start(0)}`;
  seen = []; failing = new Set();
}
const chat = (model, k = v.getSettings().universalKey) => fetch(`${base}/v1/chat/completions`, { method: 'POST',
  headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] }) });

test('gateway: a combo name (any case) is sent to its first target with that target\'s model', async () => {
  await fresh();
  const r = await chat('DUO');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).choices[0].message.content, 'from a');
  assert.deepEqual(seen, [{ url: '/a/v1/chat/completions', model: 'model-a' }]);
});

test('gateway: when a combo target fails, the next one answers in the same request', async () => {
  await fresh(); failing.add('a');
  const r = await chat('duo');
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-infinitykeys-attempts'), '2');
  assert.deepEqual(seen.map(s => [s.url.split('/')[1], s.model]), [['a', 'model-a'], ['b', 'model-b']]);
});

test('gateway: round-robin starts each request on the next target', async () => {
  await fresh();
  for (let i = 0; i < 4; i++) assert.equal((await chat('turns')).status, 200);
  assert.deepEqual(seen.map(s => s.url.split('/')[1]), ['a', 'b', 'a', 'b']);
});

test('gateway: on /anthropic an Anthropic target is native, the others are translated', async () => {
  await fresh();
  const ask = () => fetch(`${base}/anthropic/v1/messages`, { method: 'POST',
    headers: { 'x-api-key': v.getSettings().universalKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-mix', max_tokens: 20, messages: [{ role: 'user', content: 'hi' }] }) });
  let r = await ask();
  assert.equal(r.status, 200); assert.equal((await r.json()).content[0].text, 'native');
  assert.deepEqual(seen, [{ url: '/ant/v1/messages', model: 'claude-x' }]);
  seen = []; failing.add('ant');
  r = await ask();
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-infinitykeys-translated'), 'openai');
  const j = await r.json();
  assert.equal(j.content[0].text, 'from a'); assert.equal(j.model, 'claude-mix', 'the client sees the name it sent');
  assert.deepEqual(seen, [{ url: '/ant/v1/messages', model: 'claude-x' }, { url: '/a/v1/chat/completions', model: 'model-a' }]);
});

test('gateway: /v1/models lists combos; a shared key only sees and reaches combo keys in the chain', async () => {
  await fresh();
  const names = async (k) => (await (await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${k}` } })).json()).data.map(m => m.id);
  const all = await names(v.getSettings().universalKey);
  for (const n of ['duo', 'turns', 'claude-mix']) assert.ok(all.includes(n), n);

  const { key } = v.createScopedKey({ label: 'combo-agent' });
  const mine = await names(key);
  assert.ok(mine.includes('duo') && mine.includes('turns'), 'B is in the chain');
  assert.ok(!mine.includes('claude-mix'), 'neither of its keys is in the chain');
  const r = await chat('duo', key);
  assert.equal(r.status, 200);
  assert.deepEqual(seen.map(s => [s.url.split('/')[1], s.model]), [['b', 'model-b']], 'key A is not in the chain, so it is skipped');
  assert.equal((await chat('claude-mix', key)).status, 403);
});

test('gateway: a unique key limited to some models may use a combo, but only its allowed targets', async () => {
  await fresh();
  const { key } = v.createScopedKey({ label: 'combo-models', models: ['model-b'], providers: ['openai', 'mistral'] });
  const r = await chat('duo', key);
  assert.equal(r.status, 200, 'the combo name itself is not refused');
  assert.deepEqual(seen.map(s => s.model), ['model-b']);
  assert.equal((await chat('model-a', key)).status, 403, 'asking for a model outside the list still fails');
});

test('context fit requires pinned models and valid windows and includes tool schemas and output reservations', () => {
  const build = targets => cleanCombo({ name: 'fits', strategy: 'context-fit', targets }, KEYS);
  assert.throws(() => build([{ keyId: 'a', model: 'example' }]), /every target/);
  assert.throws(() => build([{ keyId: 'a', model: 'openrouter/free', contextTokens: 8192 }]), /specific model/);
  assert.throws(() => build([{ keyId: 'a', model: 'example', contextTokens: 1.5 }]), /whole number/);
  const c = build([{ keyId: 'a', model: 'example', contextTokens: '8192' }]);
  assert.equal(c.targets[0].contextTokens, 8192);
  assert.equal(previewCombos({ settings: { combos: [c] }, keys: KEYS })[0].targets[0].contextTokens, 8192);
  const plain = { messages: [{ role: 'user', content: 'hi' }] };
  assert.equal(contextRequirement(plain), 1024 + Math.ceil(Buffer.byteLength(JSON.stringify(plain)) / 3));
  assert.ok(contextRequirement({ ...plain, max_output_tokens: 9999 }) > 9999);
  assert.ok(contextRequirement({ ...plain, tools: [{ description: '😀'.repeat(1000) }] }) > contextRequirement(plain) + 1000);
});

test('context fit skips undersized targets, honors scoped keys, and refuses an oversized request before dispatch', async () => {
  await fresh();
  const combo = { name: 'fit-it', strategy: 'context-fit', targets: [
    { keyId: aId, model: 'small-fixture', contextTokens: 1400 },
    { keyId: bId, model: 'big-fixture', contextTokens: 5000 }
  ] };
  v.updateSettings({ combos: [...v.getSettings().combos, combo] });
  const ask = (length, key = v.getSettings().universalKey) => fetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'fit-it', messages: [{ role: 'user', content: 'a'.repeat(length) }] })
  });
  let r = await ask(10);
  assert.equal((await r.json()).choices[0].message.content, 'from a');
  r = await ask(2800);
  assert.equal((await r.json()).choices[0].message.content, 'from b');
  const scoped = v.createScopedKey({ label: 'small only', providers: ['openai'] }).key;
  r = await ask(2800, scoped);
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.type, 'infinitykeys_context_window');
  r = await ask(20000);
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.type, 'infinitykeys_context_window');
  assert.deepEqual(seen.map(x => x.model), ['small-fixture', 'big-fixture']);
});

test('random strategies draw from the secure generator, not Math.random', t => {
  t.mock.method(Math, 'random', () => { throw new Error('Math.random was used'); });
  const list = [cand('a', 'm1'), cand('b', 'm2'), cand('c', 'm3')];
  for (const strategy of ['random', 'weighted', 'p2c', 'strict-random'])
    assert.equal(createComboState().order({ name: strategy, strategy }, list).length, 3, strategy);
});
