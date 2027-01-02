// How fast and how reliably each key answers, per model. Numbers only: never a key, a prompt, an answer, a header
// or a provider's error text. Kept on this computer in <profile>/performance.json.
//
// One sample = one real request sent to a provider (each failover try is its own sample).
//   ttft   start of the request -> first visible text in a stream (monotonic ms). Streams only.
//   total  start of the request -> the answer finished (monotonic ms). Successful answers only.
//   gen    first visible text -> finished (monotonic ms). Streams only.
//   tok    output tokens the provider itself reported, or null. Never estimated.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { performanceFile } from './paths.js';

export const SCHEMA = 1;
export const KEEP_PER_MODEL = 50;                 // newest samples kept per key, model and source
export const KEEP_TOTAL = 4000;                   // and in the whole file
export const KEEP_MS = 30 * 24 * 3600_000;        // nothing older than 30 days
export const STALE_MS = 7 * 24 * 3600_000;        // newest sample older than this: shown as out of date
export const P95_MIN = 20;                        // fewer samples than this say nothing about the slowest 5%
export const MIN_GENERATION_MS = 100;             // shorter than this, the text arrived in one burst: no speed
export const SOURCES = ['passive', 'benchmark'];
export const OUTCOMES = ['success', 'error', 'timeout', 'rate_limited', 'cancelled'];

/** Changes when the secret, provider or address changes, so an old key's numbers are never shown as the new one's. */
export function keyGeneration(key) {
  return crypto.createHash('sha256').update([key.id, key.rotatedAt || '', key.provider, key.baseUrl || ''].join('\n')).digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------- watching one stream
const words = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => (typeof p?.text === 'string' && (!p.type || /text$/.test(p.type)) ? p.text : '')).join('') : '');
const THINK = '<think>';

/** Finds the first visible text and the provider's own token count in a provider's stream. Holds no text it has read past. */
export class StreamWatch {
  constructor() {
    this.dec = new TextDecoder(); this.buf = ''; this.firstAt = null; this.lastAt = null; this.arrivals = 0;
    this.tokens = null; this.reasoningTokens = null; this.reasoned = false; this.toolFirst = false; this.failed = false; this.events = 0;
    this.head = ''; this.headAt = null; this.thinking = false; this.settled = false; this.broken = false;
  }
  feed(chunk, at) {
    if (this.broken) return;
    this.buf += this.dec.decode(chunk, { stream: true });
    let i; const before = this.lastAt;
    while ((i = this.buf.indexOf('\n')) >= 0) { const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); this.line(line, at); }
    if (this.buf.length > 2_000_000) { this.buf = ''; this.broken = true; }   // not a stream this can read: report nothing
    if (this.lastAt !== before) this.arrivals++;
  }
  end(at) { if (this.buf && !this.broken) { const l = this.buf; this.buf = ''; this.line(l, at); } }
  line(raw, at) {
    const line = raw.trim();
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let ev; try { ev = JSON.parse(data); } catch { return; }
    if (!ev || typeof ev !== 'object') return;
    this.events++;
    if (ev.error || ev.type === 'error' || ev.type === 'response.failed') { this.failed = true; return; }
    this.usage(ev);
    if (ev.type === 'content_block_delta') {
      if (ev.delta?.type === 'text_delta') this.text(ev.delta.text, at);
      else if (/thinking/.test(ev.delta?.type || '')) this.reasoned = true;
      else this.tool();
    } else if (ev.type === 'response.output_text.delta') this.text(ev.delta, at);
    else if (/^response\.reasoning/.test(ev.type || '')) this.reasoned = true;
    else if (/^response\.function_call/.test(ev.type || '')) this.tool();
    for (const c of Array.isArray(ev.choices) ? ev.choices : []) {
      const d = c?.delta || {};
      if (d.reasoning_content || d.reasoning || d.reasoning_details?.length) this.reasoned = true;
      this.text(words(d.content) || (typeof c?.text === 'string' ? c.text : ''), at);
      if (d.tool_calls?.length || d.function_call) this.tool();
    }
    for (const c of Array.isArray(ev.candidates) ? ev.candidates : []) for (const p of c?.content?.parts || []) {
      if (p?.thought) this.reasoned = true; else if (p?.functionCall) this.tool(); else if (typeof p?.text === 'string') this.text(p.text, at);
    }
  }
  tool() { if (this.firstAt === null) this.toolFirst = true; }
  text(t, at) {
    if (typeof t !== 'string' || !t) return;
    if (this.settled) { this.lastAt = at; if (this.firstAt === null) this.firstAt = at; return; }
    // Some models write their hidden reasoning into the text as <think>…</think>. That is not the answer yet.
    this.head += t;
    if (this.head.length > 64 * 1024) this.head = this.head.slice(-64 * 1024);
    if (this.thinking) {
      const close = this.head.indexOf('</think>');
      if (close < 0) { this.head = this.head.slice(-8); return; }
      const rest = this.head.slice(close + 8);
      if (!rest.trim()) { this.head = `</think>`; return; }
      return this.settle(at);
    }
    this.headAt ??= at;
    const start = this.head.trimStart();
    if (start.startsWith(THINK)) { this.thinking = this.reasoned = true; this.headAt = null; this.head = ''; const after = start.slice(THINK.length); if (after) this.text(after, at); return; }
    if (THINK.startsWith(start) && start.length < THINK.length) return;   // may still turn out to be <think>
    this.settle(this.headAt); this.lastAt = at;
  }
  settle(at) { this.settled = true; this.head = ''; this.firstAt = at; this.lastAt = at; }
  usage(ev) {
    const n = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
    const g = ev.usageMetadata;
    if (g) { this.tokens = n(g.candidatesTokenCount) ?? this.tokens; this.reasoningTokens = 0; return; }   // Gemini counts thinking apart
    // Not Anthropic's message_start: its output count is a placeholder, and a stream cut short would keep it.
    const u = ev.usage || ev.x_groq?.usage || ev.response?.usage;
    if (!u) return;
    const out = n(u.completion_tokens) ?? n(u.output_tokens);
    if (out !== null) this.tokens = out;
    const r = n(u.completion_tokens_details?.reasoning_tokens) ?? n(u.output_tokens_details?.reasoning_tokens);
    if (r !== null) this.reasoningTokens = r;
  }
  /** The first text once the stream is over: an answer that was only "<" or "<thi" was real text after all. */
  first() { return this.firstAt ?? (this.thinking ? null : this.headAt); }
  /** Output tokens written in the measured interval, or null when that can't be known. */
  answerTokens() {
    if (this.broken || this.tokens === null || this.toolFirst) return null;
    if (this.reasoningTokens > 0 || (this.reasoned && this.reasoningTokens !== null)) return Math.max(0, this.tokens - this.reasoningTokens);
    return this.reasoned ? null : this.tokens;   // it thought first, and nobody said how many tokens that took
  }
}

// ---------------------------------------------------------------- one attempt
const statusClass = (s) => (Number.isInteger(s) && s >= 100 && s < 600 ? `${Math.floor(s / 100)}xx` : null);
export const outcomeFor = (status) => (status === 429 ? 'rate_limited' : status === 408 || status === 504 ? 'timeout' : 'error');

/**
 * Follow one request to one key. Every method is safe to call at any time and never throws: a fault in here must
 * not touch the request. `finish` counts once, whichever of "done", "failed" and "the client left" comes first.
 */
export function startAttempt({ key, model, source = 'passive', clock = () => performance.now(), wall = Date.now, stillCurrent = () => true, onSample = null, record = recordSample }) {
  const quiet = { chunk() {}, end() {}, finish() {} };
  try {
    if (!key?.id || !model) return quiet;
    const file = performanceFile();   // fixed now, so a profile switch can't move this sample to another profile
    const base = { id: crypto.randomUUID(), k: key.id, g: keyGeneration(key), p: String(key.provider), m: String(model).slice(0, 200), s: source, at: wall() };
    const t0 = clock(); let watch = null; let done = false;
    return {
      chunk(bytes) { try { if (!done) (watch ||= new StreamWatch()).feed(bytes, clock() - t0); } catch { if (watch) watch.broken = true; } },
      /** The provider finished sending. tokens: the provider's own count, for an answer that wasn't streamed. */
      end({ status, stream = false, tokens = null, failed = false, at = clock() } = {}) {
        const total = at - t0;
        try { watch?.end(total); } catch {}
        if (failed || (stream && (!watch?.events || watch.failed))) return this.finish('error', { status, stream });
        const ttft = stream && !watch.broken ? watch.first() : null;
        const gen = ttft === null ? null : total - ttft;
        this.finish('success', { status, stream, total, ttft, gen: gen > 0 && watch.arrivals > 1 ? gen : null, tok: stream ? watch.answerTokens() : tokens });
      },
      finish(outcome, { status = null, stream = false, total = null, ttft = null, gen = null, tok = null } = {}) {
        if (done) return; done = true;
        try {
          const sample = clean({ ...base, end: wall(), t: stream ? 'stream' : 'plain', o: outcome, h: statusClass(status), total, ttft, gen, tok });
          if (!sample) return;
          if (stillCurrent(base)) record(sample, file);
          onSample?.(sample);
        } catch {}
      }
    };
  } catch { return quiet; }
}

// ---------------------------------------------------------------- storage
const num = (v, max = 24 * 3600_000) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 10) / 10 : null);
/** A sample with only the known fields, or null. Used on the way in and on the way out of the file. */
function clean(s) {
  if (!s || typeof s !== 'object' || !SOURCES.includes(s.s) || !OUTCOMES.includes(s.o)) return null;
  for (const f of ['id', 'k', 'g', 'p', 'm']) if (typeof s[f] !== 'string' || !s[f] || s[f].length > 200) return null;
  if (!Number.isFinite(s.at) || !Number.isFinite(s.end)) return null;
  const ok = s.o === 'success';
  return { id: s.id, k: s.k, g: s.g, p: s.p, m: s.m, s: s.s, t: s.t === 'stream' ? 'stream' : 'plain', at: s.at, end: s.end, o: s.o,
    h: /^[1-5]xx$/.test(s.h) ? s.h : null, total: ok ? num(s.total) : null, ttft: ok ? num(s.ttft) : null, gen: ok ? num(s.gen) : null, tok: ok ? num(s.tok, 1e7) : null };
}

const waiting = new Map();   // file -> samples not written yet
let timer = null;

function load(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return d?.v === SCHEMA && Array.isArray(d.samples) ? d.samples.map(clean).filter(Boolean) : [];
  } catch { return []; }   // missing, damaged or from another version: start again
}
export function trim(samples, now = Date.now()) {
  const n = new Map(); const seen = new Set();
  return samples.filter(s => s.end > now - KEEP_MS && s.end < now + 3600_000).sort((a, b) => b.end - a.end).filter(s => {
    if (seen.has(s.id)) return false; seen.add(s.id);
    const id = `${s.k}\n${s.m}\n${s.s}`; const c = (n.get(id) || 0) + 1; n.set(id, c);
    return c <= KEEP_PER_MODEL;
  }).slice(0, KEEP_TOTAL).reverse();
}
function save(file, samples) {
  if (!samples.length) { fs.rmSync(file, { force: true }); return; }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: SCHEMA, samples }), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
/** Kept in memory first and written a moment later, so a stream never waits for the disk. */
export function recordSample(sample, file = performanceFile()) {
  const s = clean(sample); if (!s) return;
  const list = waiting.get(file) || []; list.push(s); waiting.set(file, list.slice(-KEEP_TOTAL));
  if (!timer) { timer = setTimeout(flushPerformance, 400); timer.unref?.(); }
}
export function flushPerformance() {
  clearTimeout(timer); timer = null;
  for (const [file, list] of waiting) {
    waiting.delete(file);
    try { if (fs.existsSync(path.dirname(file))) save(file, trim([...load(file), ...list])); } catch { /* the numbers are lost, nothing else is */ }
  }
}

const belongs = (keys) => { const gen = new Map(keys.map(k => [k.id, keyGeneration(k)])); return (s) => gen.get(s.k) === s.g; };
/** This profile's samples for the keys it has now. Anything left from a deleted or replaced key is removed from the file. */
export function readSamples(keys, file = performanceFile()) {
  flushPerformance();
  const all = load(file); const live = trim(all.filter(belongs(keys)));
  if (live.length < all.length) try { save(file, live); } catch {}
  return live;
}
export function forgetPerformance(file = performanceFile()) {
  waiting.delete(file);
  try { fs.rmSync(file, { force: true }); } catch {}
}

// ---------------------------------------------------------------- figures
export function percentileOf(values, p) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = (v.length - 1) * p, lo = Math.floor(i);
  return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (i - lo);
}
const speedOf = (s) => (s.tok > 0 && s.gen >= MIN_GENERATION_MS ? s.tok / (s.gen / 1000) : null);
function metric(values) {
  const v = values.filter(x => x !== null);
  return { n: v.length, p50: percentileOf(v, 0.5), p95: v.length >= P95_MIN ? percentileOf(v, 0.95) : null };
}
/** Figures for one group of samples (one key, one model, one source). Cancelled requests are counted, never judged. */
export function summarize(samples, now = Date.now()) {
  const count = Object.fromEntries(OUTCOMES.map(o => [o, samples.filter(s => s.o === o).length]));
  const attempts = samples.length - count.cancelled;
  const judged = samples.filter(s => s.o !== 'cancelled');   // a cancelled request says nothing new about the key
  const lastAt = judged.length ? Math.max(...judged.map(s => s.end)) : null;
  return {
    attempts, ok: count.success, errors: count.error, timeouts: count.timeout, rateLimited: count.rate_limited, cancelled: count.cancelled,
    reliability: attempts ? count.success / attempts : null, lastAt, stale: lastAt !== null && now - lastAt > STALE_MS,
    ttft: metric(samples.map(s => s.ttft)), total: metric(samples.map(s => s.total)), speed: metric(samples.map(speedOf))
  };
}
/** One key: { model: { passive, benchmark, lastAt } }, newest model first. A source without samples is null. */
export function performanceByModel(samples, keyId, now = Date.now()) {
  const by = new Map();
  for (const s of samples) if (s.k === keyId) { if (!by.has(s.m)) by.set(s.m, []); by.get(s.m).push(s); }
  return [...by].map(([model, list]) => {
    const part = (src) => { const l = list.filter(s => s.s === src); return l.length ? summarize(l, now) : null; };
    return { model, passive: part('passive'), benchmark: part('benchmark'), lastAt: Math.max(...list.map(s => s.end)) };
  }).sort((a, b) => b.lastAt - a.lastAt);
}
