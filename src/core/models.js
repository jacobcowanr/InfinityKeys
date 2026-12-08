// Model picker: ask a key's provider which models it serves (GET <base>/models).
import { getProvider, isTypeSafeCredential } from './providers.js';
import { secretSafeUrl, fetchSameOrigin } from './net.js';

// Only explicit zero prices count. A name suffix, missing fields, a free account
// tier or InfinityKeys' cost estimates do not establish this model's price.
const zero = v => v === 0 || (typeof v === 'string' && /^0(?:\.0+)?$/.test(v) && v.trim() === v);
const catalogSaysFree = p => p && typeof p === 'object' && !Array.isArray(p)
  && Object.hasOwn(p, 'prompt') && Object.hasOwn(p, 'completion') && Object.values(p).every(zero);

// These catalog endpoints use USD per token for prompt and completion. Do
// not infer units or currency from a custom endpoint or relay.
const TOKEN_PRICE_ORIGINS = new Set([
  'https://openrouter.ai', 'https://eu.openrouter.ai', 'https://us.openrouter.ai',
  'https://inference-api.nousresearch.com'
]);
const LOW_COST_PER_MILLION = { input: 0.50, output: 2.00 };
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

export async function listModels(key, { fetchImpl = fetch, timeoutMs = 15000, withPricing = false } = {}) {
  if (isTypeSafeCredential(key)) throw new Error('TypeSafe uses a decision API, not a chat model list.');
  const p = getProvider(key.provider) || {};
  const base = (key.baseUrl || p.openaiBaseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('This provider has no chat /v1 endpoint');
  const url = `${base}/models`;
  if (!secretSafeUrl(url).ok) throw new Error('Refusing to send the key over plain http');
  const headers = { Accept: 'application/json', Authorization: `Bearer ${key.secret}` };
  const r = await fetchSameOrigin(fetchImpl, url, { headers, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`The provider answered HTTP ${r.status}`);
  const j = await r.json().catch(() => { throw new Error('The provider did not return a model list.'); });
  const list = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [];
  const available = new Map();
  const knownUnits = withPricing && TOKEN_PRICE_ORIGINS.has(new URL(url).origin)
    && /^\/(?:api\/)?v1\/models$/.test(new URL(url).pathname);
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
    available.set(id, { id, free, price });
  }
  const rank = m => withPricing ? (m.free ? 0 : m.price?.lowCost ? 1 : 2)
    : (m.id.endsWith(':free') || m.id.endsWith('/free') ? 0 : 1);
  const choices = [...available.values()].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).slice(0, 2000);
  return withPricing ? choices : choices.map(m => m.id);
}
