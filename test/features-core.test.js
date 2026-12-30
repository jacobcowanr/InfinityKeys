// Core-module tests for usage, pricing, routing, cache, reminders, leak scan and audit. Fake keys only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempHome } from './helpers.js';

let home, Vault, usage, pricing, routing, cache, reminders, leak, audit, paths;

before(async () => {
  home = tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  usage = await import('../src/core/usage.js');
  pricing = await import('../src/core/pricing.js');
  routing = await import('../src/core/routing.js');
  cache = await import('../src/core/cache.js');
  reminders = await import('../src/core/reminders.js');
  leak = await import('../src/core/leakscan.js');
  audit = await import('../src/core/audit.js');
  paths = await import('../src/core/paths.js');
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('usage is read from OpenAI and Anthropic JSON responses', () => {
  assert.deepEqual(usage.usageFromJson({ model: 'gpt-4o-mini', usage: { prompt_tokens: 10, completion_tokens: 5 } }), { tokensIn: 10, tokensOut: 5, model: 'gpt-4o-mini' });
  assert.deepEqual(usage.usageFromJson({ type: 'message', model: 'claude-x', usage: { input_tokens: 7, cache_read_input_tokens: 3, output_tokens: 2 } }), { tokensIn: 10, tokensOut: 2, model: 'claude-x', cacheRead: 3 });
  assert.equal(usage.usageFromJson({ id: 'x' }), null);
});

test('cache tokens are read from each provider format and stay inside tokensIn', () => {
  const of = u => { const { tokensIn, cacheRead, cacheWrite } = usage.usageFromJson({ model: 'm', usage: u }); return [tokensIn, cacheRead, cacheWrite]; };
  assert.deepEqual(of({ input_tokens: 7, cache_read_input_tokens: 3, cache_creation_input_tokens: 5, output_tokens: 2 }), [15, 3, 5], 'Anthropic: added to input');
  assert.deepEqual(of({ prompt_tokens: 100, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 80, cache_write_tokens: 10 } }), [100, 80, 10], 'OpenAI chat and OpenRouter: already in the prompt');
  assert.deepEqual(of({ input_tokens: 100, output_tokens: 1, input_tokens_details: { cached_tokens: 80 } }), [100, 80, undefined], 'OpenAI Responses');
  assert.deepEqual(of({ prompt_tokens: 100, completion_tokens: 1, prompt_cache_hit_tokens: 60, prompt_cache_miss_tokens: 40 }), [100, 60, undefined], 'DeepSeek');
  assert.deepEqual(of({ prompt_tokens: 100, completion_tokens: 1, cache_read_input_tokens: 80 }), [100, 80, undefined], 'both styles: not counted twice');
  assert.deepEqual(of({ prompt_tokens: 100, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 0 } }), [100, 0, undefined], 'a reported zero is known');
  assert.deepEqual(of({ prompt_tokens: 100, completion_tokens: 1 }), [100, undefined, undefined], 'not reported is unknown');
  const g = usage.usageFromJson({ usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 70, candidatesTokenCount: 1 } });
  assert.deepEqual([g.tokensIn, g.cacheRead], [100, 70], 'Gemini');
});

test('a Claude stream keeps its cached tokens when message_delta repeats input_tokens', () => {
  const s = new usage.SseUsage();
  s.feed('data: {"type":"message_start","message":{"model":"claude-y","usage":{"input_tokens":20,"cache_read_input_tokens":900,"cache_creation_input_tokens":80,"output_tokens":1}}}\n\n');
  s.feed('data: {"type":"message_delta","usage":{"input_tokens":20,"output_tokens":9}}\n\n');
  assert.deepEqual(s.result(), { tokensIn: 1000, tokensOut: 9, model: 'claude-y', cacheRead: 900, cacheWrite: 80, estimated: false });
});

test('an OpenAI stream reports its cached tokens', () => {
  const s = new usage.SseUsage();
  s.feed('data: {"model":"gpt-x","choices":[],"usage":{"prompt_tokens":100,"completion_tokens":3,"prompt_tokens_details":{"cached_tokens":80}}}\n\n');
  assert.deepEqual(s.result(), { tokensIn: 100, tokensOut: 3, model: 'gpt-x', cacheRead: 80, estimated: false });
  const r = new usage.SseUsage();
  r.feed('data: {"type":"response.completed","response":{"model":"gpt-x","usage":{"input_tokens":100,"output_tokens":3,"input_tokens_details":{"cached_tokens":70}}}}\n\n');
  assert.equal(r.result().cacheRead, 70);
});

test('usage is read from SSE streams, or estimated when the stream has none', () => {
  const a = new usage.SseUsage();
  a.feed('data: {"model":"gpt-4o","choices":[{"delta":{"content":"hel"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3}}\n\ndata: [DONE]\n\n');
  assert.deepEqual(a.result(), { tokensIn: 12, tokensOut: 3, model: 'gpt-4o', estimated: false });
  const b = new usage.SseUsage();
  b.feed('event: message_start\ndata: {"type":"message_start","message":{"model":"claude-y","usage":{"input_tokens":20,"output_tokens":1}}}\n\n');
  b.feed('data: {"type":"content_block_delta","delta":{"text":"hi"}}\n\ndata: {"type":"message_delta","usage":{"output_tokens":9}}\n\n');
  assert.deepEqual(b.result(), { tokensIn: 20, tokensOut: 9, model: 'claude-y', estimated: false });
  const c = new usage.SseUsage();
  c.feed('data: {"choices":[{"delta":{"content":"12345678"}}]}\n');   // split mid-stream
  c.feed('\ndata: [DONE]\n\n');
  const r = c.result(40);
  assert.equal(r.estimated, true); assert.equal(r.tokensOut, 2); assert.equal(r.tokensIn, 10);
});

test('pricing: list prices, free tiers, overrides and unknown models', () => {
  assert.equal(pricing.priceFor('groq', 'llama-3.3-70b-versatile').in, 0, 'free-tier provider costs $0');
  assert.deepEqual(pricing.priceFor('openai', 'gpt-4o-mini-2024-07-18'), { in: 0.15, out: 0.6, source: 'list price (approx.)' });
  assert.equal(pricing.priceFor('openai', 'gpt-4o').in, 2.5, 'longest prefix wins');
  assert.equal(pricing.priceFor('openrouter', 'meta-llama/llama-3.3-70b-instruct:free').in, 0);
  assert.equal(pricing.priceFor('openrouter', 'openai/gpt-4o-mini').in, 0.15, 'provider-prefixed model names');
  assert.equal(pricing.isFree('openrouter', 'openrouter/free'), true);
  assert.equal(pricing.isFree('openrouter', 'openrouter/auto'), false);
  assert.equal(pricing.isFree('openrouter', 'openai/gpt-4o-mini'), false);
  assert.equal(pricing.priceFor('custom', 'mystery-model'), null);
  assert.equal(pricing.priceFor('custom', 'mystery-model', { 'custom/mystery': { in: 1, out: 2 } }).out, 2);
  assert.ok(Math.abs(pricing.estimateCost({ provider: 'openai', model: 'gpt-4o-mini', tokensIn: 1e6, tokensOut: 1e6 }) - 0.75) < 1e-9);
  assert.equal(pricing.estimateCost({ provider: 'custom', model: 'x', tokensIn: 5 }), null);
});

test('ledger aggregates by key, provider, model and agent; caps warn and trip', () => {
  usage.recordUsage({ keyId: 'k1', provider: 'openai', model: 'gpt-4o', agent: 'master', tokensIn: 100, tokensOut: 50, cost: 0.6, ok: true });
  usage.recordUsage({ keyId: 'k2', provider: 'groq', model: 'llama', agent: 'a1', tokensIn: 10, tokensOut: 10, cost: 0, ok: true });
  usage.recordUsage({ keyId: 'k3', provider: 'custom', model: 'x', agent: 'a1', tokensIn: 1, tokensOut: 1, cost: null, ok: true });
  const s = usage.usageSummary('today');
  assert.equal(s.total.requests, 3);
  assert.equal(s.byProvider.openai.tokensIn, 100);
  assert.equal(s.byModel['groq/llama'].requests, 1);
  assert.equal(s.byAgent.a1.requests, 2);
  assert.equal(s.byKey.k3.unpriced, 1);
  assert.ok(Math.abs(usage.spent({}, 'month') - 0.6) < 1e-9);
  assert.equal(usage.capStatus({ dailyUsd: 10 }).global.state, 'ok');
  assert.equal(usage.capStatus({ dailyUsd: 0.7, warnAtPct: 80 }).global.state, 'warn');
  const over = usage.capStatus({ monthlyUsd: 0.5, action: 'block', perKey: { k1: { dailyUsd: 0.1 } } });
  assert.equal(over.global.state, 'over'); assert.equal(over.action, 'block'); assert.equal(over.keys.k1.state, 'over');
  fs.rmSync(paths.usageFile());
});

test('routing aliases: free first, cheapest, fastest, best, and custom overrides', () => {
  const k = (id, provider, extra = {}) => ({ id, name: id, provider, secret: 'x', status: { state: 'valid' }, ...extra });
  const data = {
    keys: [k('oa', 'openai'), k('gq', 'groq'), k('gg', 'google'), k('an', 'anthropic'), k('cu', 'custom', { baseUrl: 'http://127.0.0.1:1/v1' })],
    chain: [{ keyId: 'oa', model: 'gpt-4o' }, { keyId: 'gq', model: '' }, { keyId: 'gg', model: '' }, { keyId: 'cu', model: 'local' }],
    settings: { routes: {} }
  };
  const ids = (a) => routing.resolveAlias(a, data).map(c => c.key.id);
  assert.deepEqual(ids('ik:free'), ['gq', 'gg']);
  assert.deepEqual(ids('ik:cheap').slice(0, 2), ['gq', 'gg']);
  assert.equal(ids('ik:fast')[0], 'gq');
  const best = ids('ik:best');
  assert.ok(best.indexOf('oa') < best.indexOf('gq') && best.indexOf('oa') < best.indexOf('gg'), 'gpt-4o ranks above free llama/gemini-flash');
  assert.equal(routing.resolveAlias('ik:free', data).find(c => c.key.id === 'gq').model, 'llama-3.3-70b-versatile', 'provider default model');
  data.settings.routes['ik:fast'] = routing.parseRouteText('google/gemini-2.5-flash-lite, openai/gpt-4o-mini');
  assert.deepEqual(routing.resolveAlias('ik:fast', data).map(c => `${c.key.id}:${c.model}`), ['gg:gemini-2.5-flash-lite', 'oa:gpt-4o-mini']);
  assert.equal(routing.routeText(data.settings.routes['ik:fast']), 'google/gemini-2.5-flash-lite, openai/gpt-4o-mini');
  assert.equal(routing.anthropicModelFor('ik:best', {}), 'claude-opus-4-1');
  assert.equal(routing.anthropicModelFor('ik:free', {}), null);
  assert.equal(routing.parseRouteText('openrouter/meta-llama/llama-3:free')[0].model, 'meta-llama/llama-3:free');
});

test('cache: opt-outs, TTL, size cap and stats', async () => {
  const { Vault } = await import('../src/core/vault.js');
  new Vault().init();   // entries are encrypted with the vault's key
  assert.equal(cache.cacheable({ method: 'POST', body: { messages: [] } }), true);
  assert.equal(cache.cacheable({ method: 'POST', body: { stream: true } }), false);
  assert.equal(cache.cacheable({ method: 'POST', headers: { 'cache-control': 'no-store' }, body: {} }), false);
  assert.equal(cache.cacheable({ method: 'POST', headers: { 'x-infinitykeys-cache': 'off' }, body: {} }), false);
  assert.equal(cache.cacheable({ method: 'GET', body: {} }), false);
  const k1 = cache.cacheKey({ route: 'openai', path: '/x', body: { b: 1, a: 2 } });
  assert.equal(k1, cache.cacheKey({ route: 'openai', path: '/x', body: { a: 2, b: 1 } }), 'key ignores property order');
  assert.notEqual(k1, cache.cacheKey({ scope: 'agent2', route: 'openai', path: '/x', body: { a: 2, b: 1 } }), 'agents do not share entries');
  const t = 1_000_000;
  assert.equal(cache.cacheGet(k1, 60, t), null);
  cache.cachePut(k1, { status: 200, headers: {}, body: Buffer.from('hello'), meta: {} }, 50, t);
  assert.equal(cache.cacheGet(k1, 60, t + 1000).body.toString(), 'hello');
  assert.equal(cache.cacheGet(k1, 60, t + 61_000), null, 'expired');
  const big = Buffer.alloc(200 * 1024, 97);
  for (let i = 0; i < 12; i++) cache.cachePut(`k${i}`.padEnd(64, '0'), { status: 200, headers: {}, body: big, meta: {} }, 1, t + i);
  const st = cache.cacheStats();
  assert.ok(st.bytes <= 1024 * 1024 + 1024, 'evicted down to the size cap');
  assert.ok(st.hits >= 1 && st.misses >= 2);
  assert.ok(cache.cacheClear({ resetStats: true }) > 0);
});

test('reminders: expiry and rotation due dates, one notification per day', () => {
  const now = Date.parse('2026-11-17T12:00:00Z');
  const day = 86400000;
  const keys = [
    { id: 'a', name: 'A', provider: 'groq', expiresAt: new Date(now + 3 * day).toISOString() },
    { id: 'b', name: 'B', provider: 'openai', rotateEveryDays: 30, rotatedAt: new Date(now - 31 * day).toISOString() },
    { id: 'c', name: 'C', provider: 'openai', rotateEveryDays: 90, rotatedAt: new Date(now - day).toISOString() },
    { id: 'd', name: 'D', provider: 'openai' }
  ];
  const due = reminders.dueKeys(keys, { now, leadDays: 7 });
  assert.deepEqual(due.map(r => `${r.id}:${r.kind}:${r.overdue}`), ['b:rotate:true', 'a:expires:false']);
  assert.equal(due[1].daysLeft, 3);
  assert.equal(due[1].keyPageUrl, 'https://console.groq.com/keys');
  assert.match(reminders.reminderText(due[1]), /expires in 3 days/);
  assert.equal(reminders.takeUnnotified(due, { now }).length, 2);
  assert.equal(reminders.takeUnnotified(due, { now }).length, 0, 'not again the same day');
  assert.equal(reminders.takeUnnotified(due, { now: now + day }).length, 2, 'again the next day');
});

test('vault: rotation fields and rotatedAt on secret change', () => {
  const v = new Vault().init();
  const k = v.addKey({ name: 'rot', provider: 'openai', secret: 'sk-fake-rotation-0000000000', rotateEveryDays: 30, expiresAt: '2027-01-01T00:00:00Z' });
  assert.equal(k.rotateEveryDays, 30); assert.ok(k.rotatedAt);
  const before = k.rotatedAt;
  const u = v.updateKey(k.id, { secret: 'sk-fake-rotation-1111111111', rotateEveryDays: '45' });
  assert.equal(u.rotateEveryDays, 45);
  assert.ok(u.rotatedAt >= before);
  assert.equal(v.updateKey(k.id, { expiresAt: null }).expiresAt, null);
  v.removeKey(k.id);
});

test('scoped keys: hashed storage, lookup, revoke', () => {
  const v = new Vault().init();
  const { scoped, key } = v.createScopedKey({ label: 'Hermes', providers: ['groq'], budgetUsd: 2, budgetPeriod: 'daily', expiresAt: '2030-01-01' });
  assert.match(key, /^ik-/);
  assert.equal(scoped.hash, undefined, 'hash never leaves the vault');
  const raw = fs.readFileSync(paths.vaultFile(), 'utf8');
  assert.ok(!raw.includes(key));
  assert.equal(v.matchScopedToken(key).id, scoped.id);
  assert.equal(v.matchScopedToken(key + 'x'), null);
  assert.throws(() => v.createScopedKey({ label: 'hermes' }), /already exists/);
  assert.throws(() => v.createScopedKey({ label: 'x', budgetPeriod: 'weekly' }), /budgetPeriod/);
  assert.ok(v.revokeScopedKey('Hermes').revokedAt);
  assert.equal(v.listScopedKeys().length, 1);
});

test('leak scanner finds key formats and vault copies, masks values, skips junk, never writes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-leak-'));
  try {
    const v = new Vault().init();
    v.addKey({ name: 'odd-format', provider: 'custom', secret: 'Zq9xodd_format_secret_77777' });
    fs.writeFileSync(path.join(dir, '.env'), 'GROQ_API_KEY=gsk_fakeleakscan0000000000000000\nOTHER=Zq9xodd_format_secret_77777\nPLACE=your-api-key-here\n');
    fs.mkdirSync(path.join(dir, 'node_modules')); fs.writeFileSync(path.join(dir, 'node_modules', 'x.env'), 'K=gsk_ignored00000000000000000000\n');
    fs.writeFileSync(path.join(dir, 'pic.png'), 'gsk_ignored00000000000000000000');
    // git history: a key committed then removed
    const git = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
    git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
    fs.writeFileSync(path.join(dir, 'old.js'), 'const k = "csk-fakehistory00000000000000000";\n');
    git('add', 'old.js'); git('commit', '-qm', 'add'); fs.rmSync(path.join(dir, 'old.js')); git('commit', '-qam', 'remove');
    const mtimes = fs.readdirSync(dir).map(f => fs.statSync(path.join(dir, f)).mtimeMs);

    const r = await leak.scanForLeaks({ roots: [dir], vault: v });
    const groq = r.findings.find(f => f.provider === 'groq');
    assert.ok(groq && groq.kind === 'pattern' && groq.line === 1 && groq.file.endsWith('.env'));
    const odd = r.findings.find(f => f.vaultKey === 'odd-format');
    assert.ok(odd, 'value matching a stored key is found by hash');
    assert.ok(!r.findings.some(f => /ignored/.test(f.value)), 'node_modules and binaries skipped');
    assert.ok(!r.findings.some(f => f.inGitHistory), 'history off by default');
    const pub = r.findings.map(leak.publicFinding);
    assert.ok(!JSON.stringify(pub).includes('fakeleakscan0000'), 'public findings are masked');
    assert.ok(pub.every(f => f.masked && f.value === undefined && f.hash === undefined));

    const h = await leak.scanForLeaks({ roots: [dir], vault: v, includeGitHistory: true });
    const hist = h.findings.find(f => f.inGitHistory && f.provider === 'cerebras');
    assert.ok(hist && /^commit [0-9a-f]{12}$/.test(hist.line));
    assert.equal(h.stats.repos, 1);
    assert.deepEqual(fs.readdirSync(dir).map(f => fs.statSync(path.join(dir, f)).mtimeMs), mtimes, 'no file was modified');

    const dot = await leak.scanForLeaks({ roots: [{ path: dir, dotfilesOnly: true }], vault: v });
    assert.ok(dot.findings.every(f => path.basename(f.file).startsWith('.')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('audit: append-only, searchable, never stores secrets, rotates at the size cap', () => {
  audit.appendAudit({ event: 'request', agent: 'master', agentLabel: 'Universal key', provider: 'groq', keyName: 'g', status: 200, ok: true, tokensIn: 5, tokensOut: 6, secret: 'gsk_shouldnotappear000000000000' });
  audit.appendAudit({ event: 'request', agent: 'a1', agentLabel: 'Hermes', provider: 'openai', status: 429, ok: false, note: 'used sk-proj-leakedvalue123456789' });
  const raw = fs.readFileSync(paths.auditFile(), 'utf8');
  assert.ok(!raw.includes('shouldnotappear') && !raw.includes('leakedvalue123456789'));
  assert.equal(audit.searchAudit({ agent: 'Hermes' }).length, 1);
  assert.equal(audit.searchAudit({ status: 'error' })[0].provider, 'openai');
  assert.equal(audit.searchAudit({ q: 'groq' }).length, 1);
  assert.equal(audit.searchAudit({ status: '429' }).length, 1);
  assert.equal(audit.searchAudit({})[0].agent, 'a1', 'newest first');
  for (let i = 0; i < 30; i++) audit.appendAudit({ event: 'request', n: i, pad: 'x'.repeat(200) }, { maxBytes: 2000 });
  assert.ok(fs.existsSync(paths.auditFile().replace(/\.jsonl$/, '.1.jsonl')), 'rotated');
  assert.ok(fs.statSync(paths.auditFile()).size < 4000);
  assert.ok(audit.searchAudit({ limit: 1000 }).length > 0);
});

test('odd token counts from a provider never reach the ledger as text or below zero', () => {
  const u = usage.usageFromJson({ model: 'm', usage: { input_tokens: '20', cache_read_input_tokens: '5', output_tokens: '3' } });
  assert.deepEqual([u.tokensIn, u.tokensOut, u.cacheRead], [25, 3, 5]);
  assert.equal(usage.usageFromJson({ model: 'm', usage: { prompt_tokens: -50, completion_tokens: 4 } }).tokensIn, 0);
  const s = new usage.SseUsage();
  s.feed('data: {"type":"message_start","message":{"model":"c","usage":{"input_tokens":"20","output_tokens":"1"}}}\n\n');
  s.feed('data: {"type":"message_delta","usage":{"input_tokens":"20","output_tokens":"9"}}\n\n');
  const r = s.result(); assert.deepEqual([r.tokensIn, r.tokensOut], [20, 9]);
});
