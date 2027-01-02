// Model picker: ask a key's provider which models it serves (GET <base>/models).
import { getProvider, isTypeSafeCredential, isDirectNonChatCredential, keyDestinationConfirmed } from './providers.js';
import { secretSafeUrl, fetchSameOrigin } from './net.js';
import { LOW_COST_PER_MILLION, PRICE_CLASSES, priceClassFor } from './price-class.js';
import { tierClass } from './tiers.js';
import { strictListPriceFor } from './pricing.js';
import { livePrice } from './sale.js';

// Only explicit zero prices count. A name suffix, missing fields, a free account
// tier or InfinityKeys' cost estimates do not establish this model's price.
const zero = v => v === 0 || (typeof v === 'string' && /^0(?:\.0+)?$/.test(v) && v.trim() === v);
const catalogSaysFree = p => p && typeof p === 'object' && !Array.isArray(p)
  && Object.hasOwn(p, 'prompt') && Object.hasOwn(p, 'completion') && Object.values(p).every(zero);

// These catalog endpoints use USD per token for prompt and completion. Do
// not infer units or currency from a custom endpoint or relay.
const OPENROUTER_ORIGINS = new Set(['https://openrouter.ai', 'https://eu.openrouter.ai', 'https://us.openrouter.ai']);
const TOKEN_PRICE_ORIGINS = new Set([...OPENROUTER_ORIGINS, 'https://inference-api.nousresearch.com']);
const rate = v => {
  if (typeof v !== 'number' && !(typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v) && v.trim() === v)) return null;
  const n = Number(v) * 1_000_000;
  return Number.isFinite(n) && n >= 0 ? n : null;
};
function modelPrice(pricing) {
  const input = rate(pricing?.prompt), output = rate(pricing?.completion);
  if (input === null || output === null) return null;
  return { input, output, lowCost: (input > 0 || output > 0)
    && input <= LOW_COST_PER_MILLION.input && output <= LOW_COST_PER_MILLION.output
    && (!Object.hasOwn(pricing, 'request') || zero(pricing.request)) };
}

// When the provider reports one: Unix seconds ("created", OpenAI-style) or an ISO date ("created_at", Anthropic). Ms or null.
function createdAt(model) {
  if (Number.isFinite(model?.created) && model.created > 0) return model.created * 1000;
  const t = typeof model?.created_at === 'string' ? Date.parse(model.created_at) : NaN;
  return Number.isFinite(t) ? t : null;
}

const strictList = id => { const l = strictListPriceFor(id); return l ? { input: l.in, output: l.out } : null; };

// Same rules as tier keys, so the picker never calls a model free or cheap that a tier key would refuse.
// An owner's own rate can still show as discounted (a display label: no tier allows it either way).
function tierLabel(provider, id, overrides) {
  const priceClass = tierClass(provider, id, overrides);
  const discounted = priceClass === 'full' && priceClassFor(provider, id, overrides).priceClass === 'discounted';
  return { priceClass: discounted ? 'discounted' : priceClass, listPrice: strictList(id) };
}

/**
 * What this key's provider charges for one model right now: { price, sale } from its live catalog, or null when the
 * provider doesn't publish prices in a known unit. Only OpenRouter and Nous do, so nobody else is asked.
 */
export async function modelPriceNow(key, model, { fetchImpl = fetch, timeoutMs = 15000, now = new Date() } = {}) {
  if (!keyDestinationConfirmed(key, getProvider(key.provider))) return null;
  const base = (key.baseUrl || getProvider(key.provider)?.openaiBaseUrl || '').replace(/\/$/, '');
  let url; try { url = new URL(`${base}/models`); } catch { return null; }
  if (!TOKEN_PRICE_ORIGINS.has(url.origin) || !/^\/(?:api\/)?v1\/models$/.test(url.pathname)) return null;
  const r = await fetchSameOrigin(fetchImpl, url.href, { headers: { Accept: 'application/json', Authorization: `Bearer ${key.secret}` }, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) return null;
  const found = ((await r.json().catch(() => null))?.data || []).filter(m => m?.id === model);
  return found.length === 1 ? livePrice(found[0].pricing, strictListPriceFor(model), now) : null;
}

export async function listModels(key, { fetchImpl = fetch, timeoutMs = 15000, withPricing = false, overrides = {} } = {}) {
  if (isTypeSafeCredential(key)) throw new Error('TypeSafe uses a decision API, not a chat model list.');
  if (isDirectNonChatCredential(key)) throw new Error('This key is not used for AI requests, so it has no model list.');
  const p = getProvider(key.provider) || {};
  if (!keyDestinationConfirmed(key, p)) throw new Error('Not checked: confirm this key’s destination before sending the credential.');
  const base = (key.baseUrl || p.openaiBaseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('This provider has no chat /v1 endpoint');
  const url = `${base}/models`;
  if (!secretSafeUrl(url).ok) throw new Error('Refusing to send the key over plain http');
  const headers = { Accept: 'application/json', Authorization: `Bearer ${key.secret}` };
  const r = await fetchSameOrigin(fetchImpl, url, { headers, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`The provider answered HTTP ${r.status}`);
  const j = await readJsonLimited(r, 2 * 1024 * 1024).catch(() => { throw new Error('The provider did not return a model list.'); });
  const list = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [];
  const available = new Map();
  const { origin, pathname } = new URL(url);
  const knownUnits = withPricing && TOKEN_PRICE_ORIGINS.has(origin) && /^\/(?:api\/)?v1\/models$/.test(pathname);
  // Only the documented, first-party catalog. This field is about the top provider,
  // not the model's training or the provider that ultimately handles a request.
  const openRouterCatalog = withPricing && key.provider === 'openrouter' && OPENROUTER_ORIGINS.has(origin) && pathname === '/api/v1/models';
  for (const model of list) {
    const raw = typeof model === 'string' ? model : model?.id || model?.name;
    if (typeof raw !== 'string') continue;
    const id = raw.replace(/^models\//, '').trim();
    if (!id) continue;
    // Duplicates with conflicting (or missing) pricing must not look free.
    const previous = available.get(id);
    const free = (!previous || previous.free) && !!catalogSaysFree(model?.pricing);
    const found = knownUnits ? modelPrice(model?.pricing) : null;
    const price = !previous || (found && previous.price?.input === found.input && previous.price?.output === found.output
      && previous.price.lowCost === found.lowCost) ? found : null;
    const created = createdAt(model) ?? previous?.created ?? null;
    const perRequest = !!model?.pricing && Object.hasOwn(model.pricing, 'request') && !zero(model.pricing.request);
    const reported = openRouterCatalog ? model?.top_provider?.is_moderated : undefined;
    const currentModeration = reported === true ? 'top-moderated' : reported === false ? 'top-not-moderated' : 'unknown';
    const moderation = previous && previous.moderation !== currentModeration ? 'unknown' : currentModeration;
    available.set(id, { id, free, price, perRequest, created, moderation });
  }
  if (!withPricing) {
    const rank = m => (m.id.endsWith(':free') || m.id.endsWith('/free') ? 0 : 1);
    return [...available.keys()].map(id => ({ id })).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).slice(0, 2000).map(m => m.id);
  }
  // Grouped by price label (free, cheap, discounted, full, unknown), newest first within each, undated last.
  const choices = [...available.values()].map(({ id, free, price, perRequest, created, moderation }) => {
    // A catalog that reports prices is the authority: no usable price there means unknown, not a name-based guess.
    const label = free ? { priceClass: 'free', listPrice: null }
      : price ? priceClassFor(key.provider, id, overrides, { input: price.input, output: price.output, perRequest })
      : knownUnits ? { priceClass: 'unknown', listPrice: null }
      : tierLabel(key.provider, id, overrides);
    return { id, free, price, priceClass: label.priceClass, listPrice: label.listPrice ?? null, created, moderation };
  });
  const rank = m => PRICE_CLASSES.indexOf(m.priceClass);
  return choices.sort((a, b) => rank(a) - rank(b) || (b.created ?? -1) - (a.created ?? -1) || a.id.localeCompare(b.id)).slice(0, 2000);
}

async function readJsonLimited(res, max) {
  if (!res.body?.getReader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > max) throw new Error('Response too large');
    return JSON.parse(text);
  }
  const reader = res.body.getReader();
  const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch {} throw new Error('Response too large'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
