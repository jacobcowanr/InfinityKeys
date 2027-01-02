// Token usage: read it from provider responses (JSON or SSE streams), keep a
// local per-day ledger (~/.infinitykeys/usage.json), and evaluate spend caps.
import fs from 'node:fs';
import path from 'node:path';
import { usageFile, replaceFile } from './paths.js';

const KEEP_DAYS = 400;

export const localDay = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA');   // YYYY-MM-DD, local time
export const localMonth = (t = Date.now()) => localDay(t).slice(0, 7);

const count = (...xs) => { const x = xs.find(v => v != null && Number.isFinite(Number(v))); return x === undefined ? undefined : Math.max(0, Number(x)); };
const orZero = (...xs) => count(...xs) ?? 0;
/** Only what the provider reported: a missing count is unknown, not zero. */
const reported = (cacheRead, cacheWrite) => ({ ...(cacheRead !== undefined ? { cacheRead } : {}), ...(cacheWrite !== undefined ? { cacheWrite } : {}) });

/**
 * Prompt cache tokens in a usage object: { cacheRead?, cacheWrite? }. OpenAI, OpenRouter and DeepSeek count them inside
 * the prompt tokens; Anthropic reports them beside input_tokens.
 */
function cacheCounts(u) {
  const d = u.prompt_tokens_details || u.input_tokens_details || {};
  return reported(count(d.cached_tokens, u.prompt_cache_hit_tokens, u.cache_read_input_tokens), count(d.cache_write_tokens, u.cache_creation_input_tokens));
}

/** Usage from a complete JSON response body (OpenAI chat/responses/embeddings, Anthropic messages or Gemini). */
export function usageFromJson(obj) {
  if (Array.isArray(obj)) return obj.length ? usageFromJson(obj.at(-1)) : null;   // Gemini streamGenerateContent without alt=sse
  const g = obj?.usageMetadata;
  if (g && typeof g === 'object') {
    const tokensIn = orZero(g.promptTokenCount);
    const tokensOut = orZero(g.candidatesTokenCount) + orZero(g.thoughtsTokenCount);
    if (!tokensIn && !tokensOut) return null;
    return { tokensIn, tokensOut, model: obj.modelVersion || '', ...reported(count(g.cachedContentTokenCount)) };
  }
  const u = obj?.usage || obj?.x_groq?.usage;
  if (!u || typeof u !== 'object') return null;
  // Anthropic's input_tokens leaves out the cached part; prompt_tokens never does, even beside Anthropic-style counts.
  const tokensIn = count(u.prompt_tokens) ?? orZero(u.input_tokens) + orZero(u.cache_creation_input_tokens) + orZero(u.cache_read_input_tokens);
  const tokensOut = orZero(u.completion_tokens, u.output_tokens);
  if (!tokensIn && !tokensOut) return null;
  return { tokensIn, tokensOut, model: obj.model || obj.message?.model || '', ...cacheCounts(u) };
}

/** Rough token estimate (≈4 characters per token) for text we can see. */
export const estimateTokens = (chars) => Math.ceil((chars || 0) / 4);

/** Characters of prompt text in an OpenAI- or Anthropic-style request, for estimates. */
export function promptChars(body) {
  if (!body || typeof body !== 'object') return 0;
  const parts = [];
  const take = (c) => {
    if (typeof c === 'string') parts.push(c);
    else if (Array.isArray(c)) c.forEach(x => take(typeof x === 'string' ? x : x?.text ?? x?.content));
  };
  for (const m of body.messages || []) take(m?.content);
  take(body.system); take(body.prompt); take(body.input);
  for (const c of Array.isArray(body.contents) ? body.contents : []) take(c?.parts);   // Gemini
  take(body.systemInstruction?.parts);
  return parts.reduce((n, s) => n + (typeof s === 'string' ? s.length : 0), 0);
}

/**
 * Incremental parser for a server-sent-events stream. Picks up real usage when
 * the provider sends it (OpenAI include_usage, Groq x_groq, Anthropic
 * message_start/message_delta) and counts visible output characters otherwise.
 */
export class SseUsage {
  constructor() { this.buf = ''; this.tokensIn = 0; this.tokensOut = 0; this.chars = 0; this.model = ''; this.real = false; this.cache = {}; this.plainIn = 0; }
  /** Anthropic events: each one replaces only the counts it carries, and the cached part is added to the input. */
  anthropicInput(u) {
    this.plainIn = count(u.input_tokens) || this.plainIn;
    for (const [k, v] of Object.entries(cacheCounts(u))) if (v || this.cache[k] === undefined) this.cache[k] = v;
    this.tokensIn = this.plainIn + (this.cache.cacheRead || 0) + (this.cache.cacheWrite || 0);
  }
  feed(chunk) {
    this.buf += chunk.toString('utf8');
    if (this.buf.length > 1024 * 1024) this.buf = this.buf.slice(-1024);
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let ev; try { ev = JSON.parse(data); } catch { continue; }
      this.model = this.model || ev.model || ev.message?.model || ev.modelVersion || '';
      if (ev.type === 'message_start' && ev.message?.usage) {
        const u = ev.message.usage;
        this.anthropicInput(u);
        this.tokensOut = orZero(u.output_tokens); this.real = true;
      } else if (ev.type === 'message_delta' && ev.usage) {
        this.tokensOut = count(ev.usage.output_tokens) ?? this.tokensOut;
        this.anthropicInput(ev.usage);
        this.real = true;
      } else if (ev.type === 'content_block_delta') {
        this.chars += (ev.delta?.text || ev.delta?.partial_json || ev.delta?.thinking || '').length;
      } else {
        const u = usageFromJson(ev);
        if (u) { this.tokensIn = u.tokensIn; this.tokensOut = u.tokensOut; this.cache = reported(u.cacheRead, u.cacheWrite); this.real = true; }
        for (const c of ev.choices || []) this.chars += (c.delta?.content || c.delta?.reasoning_content || c.text || '').length;
        for (const c of ev.candidates || []) for (const p of c?.content?.parts || []) this.chars += (p?.text || '').length;
        if (ev.type === 'response.output_text.delta') this.chars += (ev.delta || '').length;
        if (ev.type === 'response.completed' && ev.response) {
          const u2 = usageFromJson(ev.response);
          if (u2) { this.tokensIn = u2.tokensIn; this.tokensOut = u2.tokensOut; this.cache = reported(u2.cacheRead, u2.cacheWrite); this.real = true; }
        }
      }
    }
  }
  result(promptCharCount = 0) {
    if (this.real) return { tokensIn: this.tokensIn, tokensOut: this.tokensOut, model: this.model, ...this.cache, estimated: false };
    return { tokensIn: estimateTokens(promptCharCount), tokensOut: estimateTokens(this.chars), model: this.model, estimated: true };
  }
}

// ---------------------------------------------------------------- ledger
// savedCache: what cache hits would have cost. savedFree: what free-tier answers would have cost at the same
// model's list price (only when that price is known).
// promptCache*: input tokens the provider read from or wrote to its own prompt cache. switches: answers that came from
// another key or model than the turn before; rebuilt*: what reading the prompt again added, rebuildUnknown when not known.
function emptyBucket() { return { requests: 0, tokensIn: 0, tokensOut: 0, cost: 0, unpriced: 0, cached: 0, errors: 0, savedCache: 0, savedFree: 0,
  promptCacheRead: 0, promptCacheWrite: 0, switches: 0, rebuiltTokens: 0, rebuildCost: 0, rebuildUnknown: 0 }; }
function addTo(map, id, e) {
  if (!id) return;
  const b = map[id] || (map[id] = emptyBucket());
  b.requests++; b.tokensIn += e.tokensIn || 0; b.tokensOut += e.tokensOut || 0;
  b.cost += e.cost || 0; if (e.cost == null && !e.cached && e.ok) b.unpriced++;
  if (e.cached) b.cached++; if (!e.ok) b.errors++;
  b.savedCache = (b.savedCache || 0) + (e.savedCache || 0); b.savedFree = (b.savedFree || 0) + (e.savedFree || 0);
  const add = (k, n) => { b[k] = (b[k] || 0) + (n || 0); };   // a bucket from an older version lacks these
  add('promptCacheRead', e.promptCacheRead); add('promptCacheWrite', e.promptCacheWrite);
  add('switches', e.switched ? 1 : 0); add('rebuiltTokens', e.rebuiltTokens); add('rebuildCost', e.rebuildCost);
  add('rebuildUnknown', e.switched && e.rebuildCost == null ? 1 : 0);
}

// ---------------------------------------------------------------- response times
// Per provider and day, a histogram of response times (ms) with these upper bounds; the last slot is "slower".
// Histograms add up across days, so a month's p95 is exact to the bucket, unlike averaging daily p95s.
export const LATENCY_BOUNDS = [100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 30000, 60000, 120000];

function addLatency(map, id, ms) {
  if (!id || !Number.isFinite(ms) || ms < 0) return;
  const h = map[id] || (map[id] = new Array(LATENCY_BOUNDS.length + 1).fill(0));
  const i = LATENCY_BOUNDS.findIndex(b => ms <= b);
  h[i < 0 ? LATENCY_BOUNDS.length : i]++;
}

/** The p-th percentile (0..1) of a histogram, interpolated inside its bucket; null when empty. */
export function percentile(h = [], p) {
  const n = h.reduce((a, b) => a + (b || 0), 0);
  if (!n) return null;
  const target = p * n; let seen = 0;
  for (let i = 0; i < h.length; i++) {
    const c = h[i] || 0;
    if (c && seen + c >= target) {
      const lo = i ? LATENCY_BOUNDS[i - 1] : 0;
      if (i >= LATENCY_BOUNDS.length) return lo;   // the open-ended slot: "at least this slow"
      const hi = LATENCY_BOUNDS[i];
      return Math.round(lo + (hi - lo) * Math.max(0, Math.min(1, (target - seen) / c)));
    }
    seen += c;
  }
  return LATENCY_BOUNDS.at(-1);
}

function mergeHist(into, from) {
  for (const [id, h] of Object.entries(from || {})) {
    const t = into[id] || (into[id] = new Array(LATENCY_BOUNDS.length + 1).fill(0));
    h.forEach((c, i) => { if (i < t.length) t[i] += c || 0; });
  }
  return into;
}

// The ledger is kept in memory and saved every few seconds: reading and writing a year of history for every request would
// take most of the gateway's time. The app, the CLI and the MCP server share the file, so its date is looked at each time.
const SAVE_MS = 2000;
const COPY_MS = 10 * 60_000;                             // how old the spare copy may get
const books = new Map();                                 // file -> { file, stamp, data, pending, timer }
const emptyLedger = () => ({ days: {}, totals: { byAgent: {} } });
const copyOf = file => file.replace(/\.json$/, '.copy.json');
let repairListener = null;
/** Called with { at, kept, from, copyAt } when this process finds the usage file damaged and replaces it. */
export function onUsageRepair(fn) { repairListener = fn; }

function stampOf(file) { try { const s = fs.statSync(file); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return ''; } }

function parseLedger(text) {
  const d = JSON.parse(text);
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('not a usage file');
  const out = { ...d, days: d.days || {}, totals: d.totals || {} };
  if (!out.totals.byAgent) {                             // a file from before lifetime totals: count the days it has
    out.totals.byAgent = {};
    for (const b of Object.values(out.days)) merge(out.totals.byAgent, b.byAgent);
  }
  return out;
}

/** The ledger as it is now: this process's own requests, and whatever another process saved. */
function book() {
  const file = usageFile(); const stamp = stampOf(file);
  let b = books.get(file);
  if (b && b.stamp === stamp) return b;
  const known = b?.data;
  if (!b) books.set(file, b = { file, stamp: '', data: emptyLedger(), pending: [], timer: null });
  if (!stamp) { b.data = emptyLedger(); b.pending = []; b.stamp = ''; return b; }   // the file was removed
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { b.data = known || emptyLedger(); return b; }   // can't be read right now: look again next time
  try { b.data = parseLedger(text); } catch { repair(b, known); return b; }
  b.stamp = stamp;
  for (const e of b.pending) apply(b.data, e);
  return b;
}

/** The file is damaged (a power cut, a full disk). Keep it under another name and go on from what this process knows, or else from the spare copy. */
function repair(b, known) {
  const at = new Date().toISOString();
  const kept = `usage.damaged-${at.replace(/[:.]/g, '-')}.json`;
  let from = null, copyAt = null;
  if (known) { b.data = known; from = 'memory'; } else {
    b.data = emptyLedger();
    try { b.data = parseLedger(fs.readFileSync(copyOf(b.file), 'utf8')); copyAt = fs.statSync(copyOf(b.file)).mtime.toISOString(); from = 'copy'; } catch {}
    for (const e of b.pending) apply(b.data, e);
  }
  b.data.repaired = { at, kept, from, ...(copyAt ? { copyAt } : {}) };
  try { fs.renameSync(b.file, path.join(path.dirname(b.file), kept)); write(b); } catch {}
  try { repairListener?.(b.data.repaired); } catch {}
}

function write(b) {
  const text = JSON.stringify(b.data);
  replaceFile(b.file, text);
  b.stamp = stampOf(b.file); b.pending = [];
  let age = Infinity; try { age = Date.now() - fs.statSync(copyOf(b.file)).mtimeMs; } catch {}
  if (!(age < COPY_MS)) try { replaceFile(copyOf(b.file), text); } catch {}
}

function save(b) {
  clearTimeout(b.timer); b.timer = null;
  if (!b.pending.length) return;
  // Another process may have saved in the meantime. Its requests are read first, then this process's are added again.
  const stamp = stampOf(b.file);
  if (stamp && stamp !== b.stamp) {
    let text;
    try { text = fs.readFileSync(b.file, 'utf8'); } catch { return later(b); }   // busy: not damaged, so tried again
    try { const d = parseLedger(text); for (const e of b.pending) apply(d, e); b.data = d; } catch { return repair(b, b.data); }
  }
  const again = stampOf(b.file);
  if (again && b.stamp && again !== b.stamp) return later(b);
  try { write(b); } catch { later(b); }                  // a full disk: still in memory, tried again
}
function later(b) { if (!b.timer) { b.timer = setTimeout(() => save(b), SAVE_MS); b.timer.unref?.(); } }

/** Save what is still only in memory. Also runs when the program ends. */
export function saveUsage() { for (const b of books.values()) save(b); }
process.once('exit', saveUsage);

/** Erase the history: the file, its copies, and what is not saved yet. */
export function forgetUsage() {
  const file = usageFile(); const b = books.get(file);
  if (b) { clearTimeout(b.timer); books.delete(file); }
  const dir = path.dirname(file);
  for (const f of fs.readdirSync(dir)) if (/^usage(\.copy|\.damaged-.*)?\.json$/.test(f)) try { fs.rmSync(path.join(dir, f), { force: true }); } catch {}
}

/** A copy of the whole ledger, after saving it. */
export function readLedger() { const b = book(); save(b); return structuredClone(b.data); }

/**
 * Record one request. e = { at?, keyId, keyName, provider, model, agent, tokensIn, tokensOut, cost, ok, cached }
 * Returns the updated ledger (not a copy).
 */
export function recordUsage(e) {
  const b = book(); const entry = { ...e, at: e.at || new Date().toISOString() };
  apply(b.data, entry); b.pending.push(entry);
  if (!b.stamp) save(b); else later(b);                  // the first one makes the file
  return b.data;
}

function apply(d, e) {
  const day = localDay(Date.parse(e.at)); const fresh = !d.days[day];
  const b = d.days[day] || (d.days[day] = { total: emptyBucket(), byKey: {}, byProvider: {}, byModel: {}, byAgent: {} });
  addTo(b, 'total', e);   // b.total
  addTo(b.byKey, e.keyId, e); addTo(b.byProvider, e.provider, e);
  addTo(b.byModel, e.model ? `${e.provider}/${e.model}` : null, e); addTo(b.byAgent, e.agent || 'master', e);
  if (e.ok && !e.cached && e.provider) {
    // firstByte: until the provider started answering (what you wait before text appears). total: the whole answer.
    const lat = b.latency || (b.latency = { firstByte: {}, total: {} });
    addLatency(lat.firstByte, e.provider, e.firstByteMs); addLatency(lat.total, e.provider, e.totalMs);
    if (e.scoped && e.agent) {   // a member's own key: the same two times, for that member
      addLatency(lat.agentFirstByte || (lat.agentFirstByte = {}), e.agent, e.firstByteMs); addLatency(lat.agentTotal || (lat.agentTotal = {}), e.agent, e.totalMs);
    }
  }
  d.totals.byAgent = d.totals.byAgent || {};
  addTo(d.totals.byAgent, e.agent || 'master', e);
  if (!fresh) return;
  const days = Object.keys(d.days).sort();
  for (const old of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete d.days[old];
}

function merge(into, from) {
  for (const [id, b] of Object.entries(from || {})) {
    const t = into[id] || (into[id] = emptyBucket());
    for (const k of Object.keys(t)) t[k] += b[k] || 0;
  }
  return into;
}

/** Aggregate for 'today' | 'month' | 'all' | a YYYY-MM-DD | a YYYY-MM. */
export function usageSummary(period = 'today', { ledger = book().data, now = Date.now() } = {}) {
  const want = period === 'today' ? localDay(now) : period === 'month' ? localMonth(now) : period === 'all' ? '' : String(period);
  const out = { period, ...(ledger.repaired ? { repaired: ledger.repaired } : {}), total: emptyBucket(), byKey: {}, byProvider: {}, byModel: {}, byAgent: {}, days: [] };
  const fb = {}; const tot = {}; const afb = {}; const atot = {};
  for (const [day, b] of Object.entries(ledger.days).sort()) {
    if (want && !day.startsWith(want)) continue;
    merge(out, { total: b.total }); merge(out.byKey, b.byKey); merge(out.byProvider, b.byProvider);
    merge(out.byModel, b.byModel); merge(out.byAgent, b.byAgent);
    mergeHist(fb, b.latency?.firstByte); mergeHist(tot, b.latency?.total);
    mergeHist(afb, b.latency?.agentFirstByte); mergeHist(atot, b.latency?.agentTotal);
    out.days.push({ day, ...b.total });
  }
  // What one unique key spent in all is kept apart from the days, which are only kept for so long.
  if (!want) for (const [id, b] of Object.entries(ledger.totals?.byAgent || {})) out.byAgent[id] = { ...out.byAgent[id], ...b };
  // Response times per provider, busiest first. "measured" counts the answers that were timed.
  const speedOf = (first, total, id) => ({ measured: (total[id] || first[id] || []).reduce((a, c) => a + c, 0),
    firstByteMs: { p50: percentile(first[id], 0.5), p95: percentile(first[id], 0.95) },
    totalMs: { p50: percentile(total[id], 0.5), p95: percentile(total[id], 0.95) } });
  out.speedByAgent = Object.fromEntries([...new Set([...Object.keys(afb), ...Object.keys(atot)])].map(id => [id, speedOf(afb, atot, id)]));
  out.speed = [...new Set([...Object.keys(fb), ...Object.keys(tot)])].map(provider => ({ provider, ...speedOf(fb, tot, provider) })).sort((a, b) => b.measured - a.measured || a.provider.localeCompare(b.provider));
  out.saved = { cache: out.total.savedCache, freeTier: out.total.savedFree, total: out.total.savedCache + out.total.savedFree };
  out.switches = { count: out.total.switches, tokens: out.total.rebuiltTokens, cost: out.total.rebuildCost, unknown: out.total.rebuildUnknown };
  return out;
}

/** Spend in USD for a scope over a period. scope: { agent } | { keyId } | {} (global). */
export function spent(scope = {}, period = 'today', { ledger = book().data, now = Date.now() } = {}) {
  const all = period === 'all' || period === 'total';
  // A key's lifetime total is kept apart from the days, which are only kept for so long.
  if (all && scope.agent) return ledger.totals?.byAgent?.[scope.agent]?.cost || 0;
  const want = period === 'today' ? localDay(now) : period === 'month' ? localMonth(now) : all ? '' : String(period);
  let sum = 0;
  for (const [day, b] of Object.entries(ledger.days)) {
    if (day.startsWith(want)) sum += (scope.agent ? b.byAgent?.[scope.agent] : scope.keyId ? b.byKey?.[scope.keyId] : b.total)?.cost || 0;
  }
  return sum;
}

export const DEFAULT_CAPS = { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: 'fallback', perKey: {} };

/**
 * Evaluate caps. Returns { global: { state: 'ok'|'warn'|'over', ... }, keys: { [keyId]: {...} } }.
 * A cap of 0 (or missing) means no cap.
 */
export function capStatus(caps = {}, opts = {}) {
  const c = { ...DEFAULT_CAPS, ...caps };
  const ledger = opts.ledger || book().data;
  const o = { ...opts, ledger };
  const judge = (spentDay, spentMonth, daily, monthly) => {
    const checks = [];
    if (daily > 0) checks.push({ period: 'daily', spent: spentDay, cap: daily });
    if (monthly > 0) checks.push({ period: 'monthly', spent: spentMonth, cap: monthly });
    let state = 'ok'; let worst = null;
    for (const ch of checks) {
      const s = ch.spent >= ch.cap ? 'over' : ch.spent >= ch.cap * (c.warnAtPct / 100) ? 'warn' : 'ok';
      if (s === 'over' || (s === 'warn' && state === 'ok')) { state = s; worst = ch; }
    }
    return { state, spentToday: spentDay, spentMonth, dailyUsd: daily || 0, monthlyUsd: monthly || 0, trigger: worst };
  };
  const global = judge(spent({}, 'today', o), spent({}, 'month', o), Number(c.dailyUsd) || 0, Number(c.monthlyUsd) || 0);
  const keys = {};
  for (const [keyId, kc] of Object.entries(c.perKey || {})) {
    keys[keyId] = judge(spent({ keyId }, 'today', o), spent({ keyId }, 'month', o), Number(kc?.dailyUsd) || 0, Number(kc?.monthlyUsd) || 0);
  }
  return { action: c.action === 'block' ? 'block' : 'fallback', warnAtPct: c.warnAtPct, global, keys };
}
