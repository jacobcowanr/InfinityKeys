// Smart routing: model aliases (ik:cheap, ik:fast, ik:best, ik:free) that map to
// your healthy keys and models. Free tiers come first. Each alias can be
// overridden in settings.routes as an ordered list of { provider, model }.
import { getProvider, isDirectNonChatCredential } from './providers.js';
import { estimatedPrice, isFree } from './pricing.js';
import { isRetired } from './lifecycle.js';
import { isTokenKey } from '../renderer/token-kind.js';

export const EXPLICIT_ALIAS = 'ik:uncensored';
export const ALIASES = ['ik:cheap', 'ik:fast', 'ik:best', 'ik:free', EXPLICIT_ALIAS];
export const isAlias = (m) => typeof m === 'string' && /^ik:/i.test(m);

// Providers known for low latency, fastest first.
const FAST = ['groq', 'cerebras', 'sambanova', 'google', 'fireworks', 'together', 'deepseek', 'mistral', 'openai', 'xai', 'openrouter'];
// Rough capability ranking by model-name fragment, best first.
const BEST = ['claude-opus', 'gpt-5', 'o3', 'gemini-2.5-pro', 'claude-sonnet', 'grok-4', 'deepseek-reasoner', 'gpt-4.1', 'gpt-4o',
  'qwen3', 'deepseek', 'llama-3.3-70b', 'llama-4', 'gemini-2.5-flash', 'mistral-large', 'llama'];

const DEFAULT_ANTHROPIC = { 'ik:cheap': 'claude-haiku-4-5', 'ik:fast': 'claude-haiku-4-5', 'ik:best': 'claude-opus-4-1' };

const cost = (p) => (p ? p.in + p.out : Infinity);
const bestRank = (model = '') => { const m = model.toLowerCase(); const i = BEST.findIndex(f => m.includes(f)); return i < 0 ? BEST.length : i; };

/** Parse "provider/model, provider/model" (model may itself contain slashes). */
export function parseRouteText(text = '') {
  return String(text).split(/[,\n]/).map(s => s.trim()).filter(Boolean).map(s => {
    const i = s.indexOf('/');
    return i < 0 ? { provider: s, model: '' } : { provider: s.slice(0, i).trim(), model: s.slice(i + 1).trim() };
  });
}
export const routeText = (entries = []) => entries.map(e => (e.model ? `${e.provider}/${e.model}` : e.provider)).join(', ');

/**
 * Ordered { key, model } candidates for an alias on the OpenAI route.
 * data = vault.read(); settings.routes[alias] = [{ provider, model }] overrides the automatic order.
 */
export function resolveAlias(alias, data, overrides = {}) {
  const a = String(alias).toLowerCase();
  const routes = data.settings?.routes || {};
  const keys = data.keys.filter(k => !isRetired(k) && !isTokenKey(k) && !isDirectNonChatCredential(k) && (k.baseUrl || getProvider(k.provider)?.openaiBaseUrl));
  const chainModel = new Map(data.chain.map(c => [c.keyId, c.model]));
  const modelFor = (k, m) => m || chainModel.get(k.id) || getProvider(k.provider)?.defaultModel || '';

  const custom = routes[a];
  // Never infer an endpoint or model for this alias, even if a different key shares the provider.
  if (a === EXPLICIT_ALIAS) return (Array.isArray(custom) ? custom : []).flatMap(e => {
    if (!e?.keyId || typeof e.model !== 'string' || !e.model.trim() || isAlias(e.model.trim()) || e.model.trim().toLowerCase() === 'auto') return [];
    const key = keys.find(k => k.id === e.keyId && k.provider === e.provider);
    return key ? [{ key, model: e.model.trim() }] : [];
  });
  if (Array.isArray(custom) && custom.length) {
    const out = [];
    for (const e of custom) {
      for (const k of keys.filter(k => k.provider === e.provider || k.id === e.keyId)) out.push({ key: k, model: modelFor(k, e.model) });
    }
    // ik:free keeps its promise for your own list too. Set a model's price to 0 if your free tier covers it.
    return out.filter(c => c.model && (a !== 'ik:free' || isFree(c.key.provider, c.model, overrides)));
  }

  // Automatic: chain keys first (in chain order), then any other chain-ready keys.
  const inChain = data.chain.map(c => keys.find(k => k.id === c.keyId)).filter(Boolean);
  const pool = [...inChain, ...keys.filter(k => !inChain.includes(k))]
    .map((k, i) => ({ key: k, model: modelFor(k), i }))
    .filter(c => c.model)
    .map(c => ({ ...c, price: estimatedPrice(c.key.provider, c.model, overrides) }));
  const free = (c) => (isFree(c.key.provider, c.model, overrides) ? 0 : 1);
  let list;
  if (a === 'ik:free') list = pool.filter(c => free(c) === 0);
  else if (a === 'ik:cheap') list = [...pool].sort((x, y) => cost(x.price) - cost(y.price) || x.i - y.i);
  else if (a === 'ik:fast') list = [...pool].sort((x, y) => free(x) - free(y) || rankFast(x) - rankFast(y) || x.i - y.i);
  else if (a === 'ik:best') list = [...pool].sort((x, y) => bestRank(x.model) - bestRank(y.model) || free(x) - free(y) || x.i - y.i);
  else list = [];
  return list.map(({ key, model }) => ({ key, model }));
}

function rankFast(c) { const i = FAST.indexOf(c.key.provider); return i < 0 ? FAST.length : i; }

/**
 * Validate a custom route: every entry must name a provider that has at least one saved key.
 * Returns the cleaned [{ provider, model }] list or throws.
 */
export function cleanRouteEntries(entries, keys, alias) {
  const have = new Set((keys || []).map(k => k.provider));
  const out = []; const seen = new Set();
  for (const e of entries || []) {
    const provider = String(e?.provider || '').trim(); const model = String(e?.model || '').trim().slice(0, 200);
    if (!have.has(provider)) throw new Error(`No saved key for provider "${provider}". Add a key for it first.`);
    const keyId = alias === EXPLICIT_ALIAS ? String(e?.keyId || '') : '';
    if (alias === EXPLICIT_ALIAS) {
      const key = (keys || []).find(k => k.id === keyId && k.provider === provider);
      if (!key || isRetired(key) || isTokenKey(key) || isDirectNonChatCredential(key) || !(key.baseUrl || getProvider(key.provider)?.openaiBaseUrl)) {
        throw new Error('Choose a specific saved key for an OpenAI-compatible chat endpoint.');
      }
      if (!model || model.toLowerCase() === 'auto' || isAlias(model)) throw new Error('Enter the exact upstream model ID for ik:uncensored.');
    }
    const tag = JSON.stringify([provider, keyId, model]); if (seen.has(tag)) continue; seen.add(tag);
    out.push({ provider, model, ...(keyId ? { keyId } : {}) });
  }
  return out;
}

/** Model to use for an alias on the Anthropic route (settings.routes may hold an anthropic entry). */
export function anthropicModelFor(alias, settings = {}) {
  const a = String(alias).toLowerCase();
  const custom = (settings.routes?.[a] || []).find(e => e.provider === 'anthropic' && e.model);
  return custom?.model || DEFAULT_ANTHROPIC[a] || null;
}

/** Preview every alias for the UI / MCP: [{ alias, custom, targets: [{ keyName, provider, model }] }]. */
export function previewRoutes(data, overrides) {
  return ALIASES.map(alias => ({
    alias, custom: !!(data.settings?.routes?.[alias]?.length), text: routeText(data.settings?.routes?.[alias] || []),
    entries: (data.settings?.routes?.[alias] || []).map(e => ({ provider: e.provider, model: e.model || '', ...(alias === EXPLICIT_ALIAS ? { keyId: e.keyId, keyName: data.keys.find(k => k.id === e.keyId)?.name } : {}) })),
    targets: resolveAlias(alias, data, overrides).map(c => ({ keyId: c.key.id, keyName: c.key.name, provider: c.key.provider, model: c.model, state: c.key.status?.state }))
  }));
}
