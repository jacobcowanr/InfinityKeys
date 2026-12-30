// Spend estimates. Prices are approximate list prices (USD per 1M tokens) from
// data/pricing.json, overridable in settings. A provider's free tier makes only its default model $0.
import fs from 'node:fs';
import { pricingFile } from './paths.js';
import { getProvider } from './providers.js';

let bundled = null;
export function bundledPricing() {
  if (!bundled) { try { bundled = JSON.parse(fs.readFileSync(pricingFile(), 'utf8')); } catch { bundled = { models: {} }; } }
  return bundled;
}

const norm = (m = '') => String(m).toLowerCase().replace(/^models\//, '');

function longestPrefix(table, model) {
  let best = null;
  for (const [prefix, price] of Object.entries(table || {})) {
    const p = prefix.toLowerCase();
    if (model.startsWith(p) && (!best || p.length > best.len)) best = { len: p.length, price };
  }
  return best?.price || null;
}

/**
 * Price for a provider/model in USD per 1M tokens: { in, out, source } or null when unknown.
 * $0 only for a model known to be free: a provider's other models keep their list price, because its free tier may not cover them.
 * overrides: { "<model prefix>" or "<provider>/<model prefix>": { in, out } }
 */
export function priceFor(provider, model, overrides = {}) {
  const m = norm(model);
  const bare = m.includes('/') ? m.slice(m.lastIndexOf('/') + 1) : m;
  const scoped = {}; const plain = {};
  for (const [k, v] of Object.entries(overrides || {})) {
    if (!v || typeof v !== 'object') continue;
    const [p, rest] = k.includes('/') ? [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)] : [null, k];
    if (p === null) plain[k] = v; else if (p.toLowerCase() === String(provider).toLowerCase()) scoped[rest] = v;
  }
  const o = longestPrefix(scoped, m) || longestPrefix(scoped, bare) || longestPrefix(plain, m) || longestPrefix(plain, bare);
  if (o) return { in: Number(o.in) || 0, out: Number(o.out) || 0, source: 'override' };
  if (provider === 'openrouter') {
    if (m === 'openrouter/free' || m.endsWith(':free')) return { in: 0, out: 0, source: 'free model' };
  } else if (m && getProvider(provider)?.free && norm(getProvider(provider).defaultModel || '') === m) {
    return { in: 0, out: 0, source: 'free tier' };
  }
  const b = longestPrefix(bundledPricing().models, bare) || longestPrefix(bundledPricing().models, m);
  return b ? { in: b.in, out: b.out, source: 'list price (approx.)' } : null;
}

// Prices from the model catalog (model-catalog.js), for estimates only. priceFor doesn't use them, so a downloaded
// list can't make a model count as free, cheap or affordable for a limited key.
let catalog = null;
export function useCatalog(c) { catalog = c; }

/** priceFor, but with the catalog's exact price before data/pricing.json's similar model. For estimates and for sorting by price. */
export function estimatedPrice(provider, model, overrides) {
  const rough = priceFor(provider, model, overrides);
  return (!rough || rough.source.startsWith('list price') ? catalog?.price(provider, model) : null) || rough;
}

/**
 * USD for these tokens at a price, or null without one. tokensIn includes the prompt cache tokens; a price with no
 * cache rate bills them as ordinary input.
 */
export function costOf(p, { tokensIn = 0, tokensOut = 0, cacheRead = 0, cacheWrite = 0 }) {
  if (!p) return null;
  const read = Math.min(cacheRead, tokensIn); const write = Math.min(cacheWrite, tokensIn - read);
  return ((tokensIn - read - write) * p.in + read * (p.cacheRead ?? p.in) + write * (p.cacheWrite ?? p.in) + tokensOut * p.out) / 1e6;
}

/** Estimated cost in USD, or null when the model has no known price. */
export function estimateCost({ provider, model, ...tokens }, overrides) {
  return costOf(estimatedPrice(provider, model, overrides), tokens);
}

/**
 * What reading `rebuilt` prompt tokens again cost beyond reading them from a warm cache at the same model.
 * null when that isn't known: no count, no price, or no cache rate for the model.
 */
export function rebuildCost({ provider, model, rebuilt, tokensIn = 0, cacheRead = 0, cacheWrite = 0 }, overrides) {
  if (rebuilt == null) return null;
  if (!rebuilt) return 0;
  const p = estimatedPrice(provider, model, overrides);
  if (!p) return null;
  const uncached = tokensIn - Math.min(cacheRead, tokensIn);
  if (!uncached || (!p.in && !p.cacheWrite)) return 0;
  if (p.cacheRead == null) return null;
  const write = Math.min(cacheWrite, uncached);
  const rate = ((uncached - write) * p.in + write * (p.cacheWrite ?? p.in)) / uncached;
  return Math.max(0, rate - p.cacheRead) * rebuilt / 1e6;
}

/** True for a model known to cost nothing. ik:free uses only these, and only these still answer once a usage cap is reached. */
export function isFree(provider, model, overrides) {
  const p = priceFor(provider, model, overrides);
  return !!p && p.in === 0 && p.out === 0;
}

/**
 * What these tokens would cost at the model's list price, ignoring free tiers and overrides: the saving a free
 * tier gave. null when the model has no list price (most free-only models), so nothing is claimed for them.
 */
export function listPriceCost({ model, tokensIn = 0, tokensOut = 0 }) {
  const b = listPriceFor(model);
  if (!b) return null;
  return (tokensIn * b.in + tokensOut * b.out) / 1e6;
}

// A longer id is a different model ("grok-3-mini-fast" is not "grok-3-mini"): only a date or version suffix keeps the price.
const VERSION_SUFFIX = /^-(?:\d{4}-\d{2}-\d{2}|\d{3,}|latest)$/;
function strictMatch(table, model) {
  let best = null;
  for (const [prefix, price] of Object.entries(table || {})) {
    const p = prefix.toLowerCase();
    const hit = model === p || (model.startsWith(p) && VERSION_SUFFIX.test(model.slice(p.length)));
    if (hit && (!best || p.length > best.len)) best = { len: p.length, price };
  }
  return best?.price || null;
}

/** Like listPriceFor, but only for the listed model itself or a dated/versioned id of it. For tier checks. */
export function strictListPriceFor(model) {
  const m = norm(model).replace(/:free$/, '');
  if (!m || m === 'openrouter/free' || m === 'auto') return null;
  const bare = m.includes('/') ? m.slice(m.lastIndexOf('/') + 1) : m;
  const b = strictMatch(bundledPricing().models, bare) || strictMatch(bundledPricing().models, m);
  if (!b || (!b.in && !b.out)) return null;
  return { in: b.in, out: b.out };
}

/** The model's approximate list price ({ in, out } per 1M tokens), ignoring free tiers, ":free" and overrides; null when unknown. */
export function listPriceFor(model) {
  const m = norm(model).replace(/:free$/, '');
  if (!m || m === 'openrouter/free' || m === 'auto') return null;
  const bare = m.includes('/') ? m.slice(m.lastIndexOf('/') + 1) : m;
  const b = longestPrefix(bundledPricing().models, bare) || longestPrefix(bundledPricing().models, m);
  if (!b || (!b.in && !b.out)) return null;
  return { in: b.in, out: b.out };
}
