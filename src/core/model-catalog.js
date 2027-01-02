// What is known about models: context size, tools, pictures, list prices. Collected from public catalogs, checked, and
// kept as one local file with a copy inside the app. It is information only. It never decides where a key is sent
// (addresses in a catalog are ignored), whether a model is free or within a limit, or what a key may use.
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, baseHome } from './paths.js';
import { getProvider, loadProviders } from './providers.js';
import { listModels } from './models.js';

export const SOURCES = {
  'models.dev': { name: 'Models.dev', url: 'https://models.dev/api.json', max: 24e6 },
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1/models', max: 12e6 },
  opencode: { name: 'OpenCode Zen', url: 'https://opencode.ai/zen/v1/models', max: 4e6 },
  'opencode-go': { name: 'OpenCode Go', url: 'https://opencode.ai/inference/go/v1/models', max: 4e6 },
  nous: { name: 'Nous Portal', url: 'https://inference-api.nousresearch.com/v1/models', max: 8e6 },
  // The address in the Hermes docs redirects here; redirects are refused, so the final one is used.
  hermes: { name: 'Hermes picks', url: 'https://nousresearch.github.io/hermes-agent/docs/api/model-catalog.json', max: 1e6 },
};
const VERSION = 1, PER_PROVIDER = 4000;
const bundledFile = () => path.join(APP_ROOT, 'data', 'models-catalog.json');

// ---- checking what a catalog says
const obj = v => v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\0-\x1f\x7f]/g, ' ').trim().slice(0, max) : '');
const okId = v => typeof v === 'string' && v.length > 0 && v.length <= 200 && !/[\0-\x20\x7f<>"'\\]/.test(v) && !/^(__proto__|constructor|prototype)$/.test(v);
const size = v => (Number.isSafeInteger(v) && v > 0 && v <= 1e8 ? v : null);
const flag = v => (typeof v === 'boolean' ? v : null);
const money = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e5 ? Math.round(v * 1e6) / 1e6 : null);
const perToken = v => (typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?(e-?\d+)?$/i.test(v)) ? money(Number(v) * 1e6) : null);
function price(i, o, r, w) { if (i === null || o === null) return null; return { in: i, out: o, ...(r !== null ? { cacheRead: r } : {}), ...(w !== null ? { cacheWrite: w } : {}) }; }
const day = v => (typeof v === 'string' && /^\d{4}-\d{2}(-\d{2})?/.test(v) ? v.slice(0, 10) : Number.isFinite(v) && v > 0 && v < 1e11 ? new Date(v * 1000).toISOString().slice(0, 10) : null);
const clean = e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false || v === false));
const drop = e => { for (const k of Object.keys(e)) if (e[k] === null || e[k] === undefined || e[k] === '') delete e[k]; return clean(e); };
function table(entries) { const out = {}; let n = 0; for (const [id, e] of entries) if (okId(id) && n++ < PER_PROVIDER) out[id] = drop(e); return out; }

// Models.dev ids that differ from ours. Any other provider is matched only when the id and the host both agree.
const SAME = ['google', 'groq', 'cerebras', 'mistral', 'cohere', 'anthropic', 'openai', 'xai', 'deepinfra', 'openrouter'];
const RENAMED = { fireworks: 'fireworks-ai', coreweave: 'wandb', primeintellect: 'prime', radeon: 'amd', ovh: 'ovhcloud', ollama: 'ollama-cloud', zhipu: 'zai', together: 'togetherai' };
const hostOf = u => { try { return new URL(u).hostname.replace(/^(api|www)\./, ''); } catch { return null; } };

const READ = {
  'models.dev'(j) {
    const out = {};
    for (const p of loadProviders().providers) {
      const theirs = RENAMED[p.id] || p.id, src = Object.hasOwn(j, theirs) ? j[theirs] : null; if (!obj(src?.models)) continue;
      if (!SAME.includes(p.id) && !RENAMED[p.id] && (!p.openaiBaseUrl || hostOf(src.api) !== hostOf(p.openaiBaseUrl))) continue;
      out[p.id] = table(Object.values(src.models).filter(obj).map(m => [m.id, { name: text(m.name, 80), context: size(m.limit?.context), output: size(m.limit?.output), tools: flag(m.tool_call), reasoning: flag(m.reasoning), structured: flag(m.structured_output),
        images: Array.isArray(m.modalities?.input) ? m.modalities.input.includes('image') : null, chat: Array.isArray(m.modalities?.output) ? m.modalities.output.includes('text') : null,
        price: price(money(m.cost?.input), money(m.cost?.output), money(m.cost?.cache_read), money(m.cost?.cache_write)), updated: day(m.last_updated), retired: m.status === 'deprecated' || null }]));
    }
    if (Object.keys(out).length < 8) throw new Error('almost empty');
    return out;
  },
  openrouter: j => ({ openrouter: routerList(j) }),
  nous: j => ({ nous: routerList(j) }),
  opencode: j => ({ opencode: openCodeList(j) }),
  'opencode-go': j => ({ 'opencode-go': openCodeList(j) }),
  hermes(j) {
    if (j.version !== 1 || !obj(j.providers)) throw new Error('unknown version');
    const out = {}; for (const id of ['openrouter', 'nous']) if (Array.isArray(j.providers[id]?.models)) out[id] = table(j.providers[id].models.filter(obj).map(m => [m.id, { recommended: true }]));
    return out;
  },
};
const rows = j => { const l = (Array.isArray(j?.data) ? j.data : []).filter(obj); if (!l.length) throw new Error('empty'); return l; };
function routerList(j) {
  return table(rows(j).map(m => {
    const p = m.pricing || {}, i = perToken(p.prompt), o = perToken(p.completion), outs = m.architecture?.output_modalities, chat = Array.isArray(outs) ? outs.includes('text') : null, params = Array.isArray(m.supported_parameters) ? m.supported_parameters : null;
    // A negative price is the sign for a router that bills whatever model it chooses (Auto, Auto Code, Fusion...).
    const router = [p.prompt, p.completion].some(v => Number(v) < 0) || null, zero = i === 0 && o === 0 && Object.values(p).every(v => Number(v) === 0);
    return [m.id, { name: text(m.name, 80), context: size(m.context_length), output: size(m.top_provider?.max_completion_tokens), tools: params ? params.includes('tools') : null, reasoning: params ? params.includes('reasoning') : null, structured: params ? params.includes('structured_outputs') : null,
      images: Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities.includes('image') : null, chat, price: router ? null : price(i, o, perToken(p.input_cache_read), perToken(p.input_cache_write)), router,
      free: zero && chat !== false && (/:free$/.test(m.id) || m.id === 'openrouter/free') ? true : null, updated: day(m.created), ends: day(m.expiration_date) }];
  }));
}
function openCodeList(j) {
  return table(rows(j).map(m => {
    const c = m.cost?.text, i = money(c?.input?.price), o = money(c?.output?.price), inputs = m.modalities?.input, apis = obj(m.api) ? Object.keys(m.api) : null;
    // OpenCode's documentation: free models answer 403 outside OpenCode itself, even with a key.
    const unusable = m.type && m.type !== 'chat' ? 'not-chat' : i === 0 && o === 0 ? 'opencode-only' : apis && !apis.includes('chat-completions') ? 'protocol' : null;
    return [m.id, { name: text(m.name, 80), context: size(m.limit?.context), output: size(m.limit?.output), tools: flag(m.capabilities?.tools?.supported), reasoning: flag(m.capabilities?.reasoning?.supported), structured: flag(m.capabilities?.structured_output),
      images: Array.isArray(inputs) ? inputs.some(x => String(x).startsWith('image')) : null, chat: m.type ? m.type === 'chat' : null, price: price(i, o, money(c?.input?.cache?.read), money(c?.input?.cache?.write)), updated: day(m.last_updated), unusable }];
  }));
}
/** Turns one downloaded catalog into { provider: { modelId: facts } }, or throws. */
export function readSource(id, json) { if (!obj(json)) throw new Error('not a catalog'); return READ[id](json); }

/** Fetch and parse JSON from a URL with redirect refusal, timeout, and strict byte limit. */
export async function fetchJsonBounded(url, { fetchImpl = fetch, maxBytes, timeoutMs = 30_000, headers = {} } = {}) {
  const r = await fetchImpl(url, { redirect: 'error', headers, signal: AbortSignal.timeout(timeoutMs) });
  if (r.status === 304) return { same: true, status: 304, headers: r.headers };
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (maxBytes && Number(r.headers.get('content-length')) > maxBytes) throw new Error('too large');
  const parts = []; let n = 0;
  for await (const c of r.body) { n += c.length; if (maxBytes && n > maxBytes) throw new Error('too large'); parts.push(c); }
  return { json: JSON.parse(Buffer.concat(parts).toString('utf8')), headers: r.headers };
}

async function download(id, { fetchImpl, etag, timeoutMs }) {
  const { url, max } = SOURCES[id];
  const res = await fetchJsonBounded(url, { fetchImpl, maxBytes: max, timeoutMs, headers: { Accept: 'application/json', ...(etag ? { 'If-None-Match': etag } : {}) } });
  if (res.same) return { same: true };
  return { json: res.json, etag: text(res.headers.get('etag'), 200) || null };
}

const valid = j => obj(j) && j.v === VERSION && obj(j.sources);
const load = file => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return valid(j) ? j.sources : {}; } catch { return {}; } };

const DATED = /-(?:\d{4}-\d{2}-\d{2}|20\d{6})$/;

/** Cache prices that would make a prompt look almost free are left out: caching never costs less than reading once, and a read is never listed at 0 for certain. */
function plausibleCache({ cacheRead, cacheWrite, ...p }) {
  if (!(p.in > 0)) return { ...p, ...(cacheRead != null ? { cacheRead } : {}), ...(cacheWrite != null ? { cacheWrite } : {}) };
  return { ...p, ...(cacheRead > 0 && cacheRead <= p.in ? { cacheRead } : {}), ...(cacheWrite != null ? { cacheWrite: Math.max(p.in, cacheWrite) } : {}) };
}

export function createCatalog({ cacheFile = () => path.join(baseHome(), 'model-catalog.json'), fetchImpl = (...a) => fetch(...a), timeoutMs = 30_000 } = {}) {
  const built = load(bundledFile()), saved = load(cacheFile()), src = {}; let running = null;
  for (const id of Object.keys(SOURCES)) {
    const b = built[id], s = saved[id], use = obj(s?.data) && Date.parse(s.at) > (Date.parse(b?.at) || 0) ? s : b && { ...b, bundled: true };
    if (use) src[id] = use;
  }
  const order = p => (src[p] ? [p, 'models.dev'] : ['models.dev']);   // a provider's own list beats Models.dev for the same model
  const own = (s, p, id) => { const t = src[s]?.data?.[p]; return t && Object.hasOwn(t, id) ? t[id] : null; };
  const api = {
    /** Facts about one model, or null. Missing facts are null: unknown, not no. */
    lookup(provider, model) {
      const id = String(model || '').replace(/^models\//, ''), from = order(provider).find(s => own(s, provider, id)); if (!from) return null;
      const e = own(from, provider, id), more = from !== 'models.dev' && own('models.dev', provider, id) || {};
      const facts = { name: null, context: null, output: null, tools: null, images: null, reasoning: null, structured: null, chat: null, price: null, free: false, ...more, ...e };
      if (e.router) facts.price = null; if (from !== 'models.dev') facts.free = e.free === true;
      return { ...facts, id, source: from, at: src[from].at, recommended: !!own('hermes', provider, id) };
    },
    /** A list price for estimates, or null. A listed zero proves nothing about what an account is charged, so it is unknown here. */
    price(provider, model) {
      // Providers often answer with a dated name ("gpt-x-2026-04-14") for a model listed without the date.
      const p = (api.lookup(provider, model) || api.lookup(provider, String(model || '').replace(DATED, '')))?.price;
      return p && p.in + p.out > 0 ? { ...plausibleCache(p), source: 'catalog list price' } : null;
    },
    /** Models whose name, id or provider contains every word. No words: the owner's providers (mine). Those also come first. */
    search(query, { mine = [], limit = 60 } = {}) {
      const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8), have = new Set(mine), hits = [];
      for (const provider of api.providers()) {
        if (!words.length && !have.has(provider)) continue;
        const label = `${provider} ${getProvider(provider)?.name || ''}`;
        for (const id of new Set(order(provider).flatMap(s => Object.keys(src[s]?.data?.[provider] || {})))) {
          const f = api.lookup(provider, id); if (!f || f.unusable || f.chat === false || f.retired) continue;
          const hay = `${label} ${id} ${f.name || ''}`.toLowerCase(); if (words.every(w => hay.includes(w))) hits.push({ provider, id, name: f.name, context: f.context, ...(f.router ? { router: true } : {}) });
        }
      }
      hits.sort((a, b) => have.has(b.provider) - have.has(a.provider) || a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id));
      return { total: hits.length, items: hits.slice(0, limit) };
    },
    providers: () => [...new Set(Object.values(src).flatMap(s => Object.keys(s.data)))],
    status() {
      const seen = new Set(); for (const s of Object.values(src)) for (const [p, t] of Object.entries(s.data)) for (const id of Object.keys(t)) seen.add(`${p} ${id}`);
      return { models: seen.size, sources: Object.entries(SOURCES).filter(([id]) => src[id]).map(([id, s]) => ({ id, name: s.name, at: src[id].at, bundled: !!src[id].bundled, models: Object.values(src[id].data).reduce((n, t) => n + Object.keys(t).length, 0) })) };
    },
    /** Downloads every list again. One that fails keeps what it had. Never throws. */
    refresh() {
      return running ||= (async () => {
        const failed = [];
        await Promise.all(Object.keys(SOURCES).map(async id => {
          try {
            const d = await download(id, { fetchImpl, timeoutMs, etag: src[id] && !src[id].bundled ? src[id].etag : null });
            const count = data => Object.values(data).reduce((n, t) => n + Object.keys(t).length, 0);
            const data = d.same ? src[id].data : readSource(id, d.json);
            if (!count(data)) throw new Error('empty');
            src[id] = { at: new Date().toISOString(), etag: d.same ? src[id].etag : d.etag, data };
          } catch (e) { failed.push({ source: id, name: SOURCES[id].name, error: text(e?.message, 120) || 'failed' }); }
        }));
        try {
          const file = cacheFile(), tmp = `${file}.${process.pid}.tmp`, keep = Object.fromEntries(Object.entries(src).filter(([, s]) => !s.bundled));
          if (Object.keys(keep).length) { fs.writeFileSync(tmp, JSON.stringify({ v: VERSION, sources: keep }), { mode: 0o600 }); fs.renameSync(tmp, file); }
        } catch {}
        return { failed, ...api.status() };
      })().finally(() => { running = null; });
    },
  };
  return api;
}

/** Is this key used at its provider's own address? A custom server may serve anything under the same names. */
export const atOwnAddress = key => !key.baseUrl || hostOf(key.baseUrl) === hostOf(getProvider(key.provider)?.openaiBaseUrl || '');

/**
 * The models this key can use, asked with the key itself (a list request, never a model request), with catalog facts.
 * OpenRouter has a list for the key's own account settings. Nous answers anyone, so its list doesn't prove access.
 */
export async function accessibleModels(key, { catalog, fetchImpl = fetch, overrides = {} } = {}) {
  const official = atOwnAddress(key), account = key.provider === 'openrouter' && official, open = key.provider === 'nous' && official;
  const list = await listModels(key, { fetchImpl: account ? (url, o) => fetchImpl(String(url).replace(/\/models$/, '/models/user'), o) : fetchImpl, withPricing: true, overrides });
  return list.flatMap(m => {
    const f = official ? catalog.lookup(key.provider, m.id) : null;
    if (f?.unusable || f?.chat === false || f?.retired) return [];
    return [{ id: m.id, priceClass: m.priceClass, price: m.price || f?.price || null, ...(open ? { unproven: true } : {}), ...(f ? { name: f.name, context: f.context, output: f.output, tools: f.tools, images: f.images, reasoning: f.reasoning, source: f.source, at: f.at, ...(f.router ? { router: true } : {}), ...(f.recommended ? { recommended: true } : {}), ...(f.ends ? { ends: f.ends } : {}) } : {}) }];
  });
}
