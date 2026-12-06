// Combos: named model lists you send as the "model". Each combo has a routing strategy that decides which of its
// targets (a saved key plus a model) is tried first; the rest follow as fallbacks in the same request.
// Stored in settings.combos = [{ name, strategy, targets: [{ keyId, model, weight }] }], replaced whole on save.
import { getProvider, isDirectNonChatCredential } from './providers.js';
import { isStrictFreeRoute } from './routing.js';
import { priceFor } from './pricing.js';
import { isRetired } from './lifecycle.js';
import { isTokenKey } from '../renderer/token-kind.js';

export const FREE_COMBO_STRATEGY = 'free-priority';
export const isFreeCodingName = name => typeof name === 'string' && /^free-coding(?:-[0-9]+)?$/i.test(name.trim());
export const STRATEGIES = {
  [FREE_COMBO_STRATEGY]: { label: 'Free only', about: 'Tries eligible OpenRouter free models in order. Never falls back to paid models.' },
  'priority': { label: 'Priority', about: 'Always in the order listed. The next one is used only when one fails.' },
  'round-robin': { label: 'Round robin', about: 'Takes turns: each request starts at the next target in the list.' },
  'weighted': { label: 'Weighted', about: 'Picks the first target at random, in proportion to each target\'s weight.' },
  'random': { label: 'Random', about: 'A fresh random order for every request.' },
  'strict-random': { label: 'Shuffled deck', about: 'Random, but every target is used once before any is used again.' },
  'least-used': { label: 'Least used', about: 'Starts with the target this gateway has sent the fewest requests to.' },
  'cost-optimized': { label: 'Cheapest first', about: 'Lowest known price per token first. Targets with no known price go last.' },
  'context-fit': { label: 'Context fit', about: 'Skip models whose configured context window is too small for the estimated request and reply. Keep your normal fallback order.' },
  'latency-optimized': { label: 'Fastest first', about: 'Lowest average response time first. Targets not timed yet are tried first, so each gets timed.' },
  'last-known-good': { label: 'Last known good', about: 'Starts with the target that answered last time, then the list order.' },
  'p2c': { label: 'Best of two', about: 'Samples two targets and starts with the one with the better success rate and speed.' }
};
export const STRATEGY_IDS = Object.keys(STRATEGIES);
export const MAX_COMBOS = 50;
export const MAX_TARGETS = 32;
export const MAX_CONTEXT_TOKENS = 10_000_000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const sendable = (k) => !!k && !isRetired(k) && !isTokenKey(k) && !isDirectNonChatCredential(k);
/** Can this key take a request on the OpenAI route, the Anthropic route, or both? */
export const keyRoutes = (k) => ({ openai: !!(k.baseUrl || getProvider(k.provider)?.openaiBaseUrl), anthropic: !!getProvider(k.provider)?.anthropic, gemini: !!getProvider(k.provider)?.gemini,
  deepseek: !!getProvider(k.provider)?.anthropicBaseUrl });

/**
 * A routing estimate, not a tokenizer. Include the whole JSON envelope so tool schemas, system
 * instructions and structured input count too. We never truncate or rewrite the request.
 */
export function contextRequirement(body) {
  const output = [body.max_tokens, body.max_completion_tokens, body.max_output_tokens, body.generationConfig?.maxOutputTokens]
    .filter(n => Number.isSafeInteger(n) && n > 0);
  return Math.ceil(Buffer.byteLength(JSON.stringify(body), 'utf8') / 3) + (output.length ? Math.max(...output) : 1024);
}

/** The combo with this name (case-insensitive), or null. */
export function findCombo(combos, name) {
  if (!Array.isArray(combos) || typeof name !== 'string' || !name) return null;
  const n = name.toLowerCase();
  return combos.find(c => c?.name?.toLowerCase() === n) || null;
}

/** Check and tidy one combo. Throws a message the user can act on. */
export function cleanCombo(input, keys, others = []) {
  const name = String(input?.name || '').trim();
  if (!NAME.test(name)) throw new Error('Name the combo with letters, digits, dots, dashes or underscores (up to 64), starting with a letter or digit.');
  if (name.toLowerCase() === 'auto') throw new Error('"auto" is taken: it means the fallback chain.');
  if (findCombo(others, name)) throw new Error(`There is already a combo called "${name}".`);
  const strategy = String(input?.strategy || 'priority');
  if (isFreeCodingName(name) && strategy !== FREE_COMBO_STRATEGY) throw new Error('Free coding preset names require the Free only strategy.');
  if (!STRATEGIES[strategy]) throw new Error(`Unknown strategy "${strategy}". Use one of: ${STRATEGY_IDS.join(', ')}.`);
  const byId = new Map((keys || []).map(k => [k.id, k]));
  const targets = []; const seen = new Set();
  for (const t of input?.targets || []) {
    const k = byId.get(String(t?.keyId || ''));
    if (!k) throw new Error('A combo target points at a key that is not saved. Pick saved keys only.');
    if (isDirectNonChatCredential(k)) throw new Error('This provider uses a separate API and is not a chat fallback.');
    if (!sendable(k)) throw new Error(`"${k.name}" can't be used: it is retired, or it is a token rather than an API key.`);
    const r = keyRoutes(k);
    if (!r.openai && !r.anthropic) throw new Error(`"${k.name}" has no API address InfinityKeys can send requests to. Give it a base URL first.`);
    const model = String(t?.model || '').trim().slice(0, 200);
    if (strategy === FREE_COMBO_STRATEGY && !isStrictFreeRoute(k, model)) {
      throw new Error('Free only needs an OpenRouter key on the official endpoint and an explicit openrouter/free or provider/model:free target.');
    }
    const tag = `${k.id}|${model.toLowerCase()}`; if (seen.has(tag)) continue; seen.add(tag);
    const weight = Math.min(100, Math.max(1, Math.round(Number(t?.weight) || 1)));
    const contextTokens = t.contextTokens === '' || t.contextTokens == null ? null : Number(t.contextTokens);
    if (contextTokens != null && (!Number.isSafeInteger(contextTokens) || contextTokens < 1 || contextTokens > MAX_CONTEXT_TOKENS)) {
      throw new Error(`Set context tokens to a whole number from 1 to ${MAX_CONTEXT_TOKENS.toLocaleString('en-US')}.`);
    }
    if (strategy === 'context-fit') {
      if (contextTokens == null) throw new Error('Context fit needs a context window in tokens for every target.');
      if (!model || /^(auto|openrouter\/(?:auto|free)|ik:.*)$/i.test(model)) throw new Error('Context fit needs a specific model ID for each target, not an automatic router.');
    }
    targets.push({ keyId: k.id, model, weight, ...(contextTokens == null ? {} : { contextTokens }) });
  }
  if (!targets.length) throw new Error('Add at least one key to the combo.');
  if (targets.length > MAX_TARGETS) throw new Error(`A combo can hold up to ${MAX_TARGETS} targets.`);
  return { name, strategy, targets };
}

/**
 * Save (add or replace) a combo in a combo list. previousName renames. Returns the new list.
 */
export function upsertCombo(combos, input, keys, previousName = '') {
  const list = Array.isArray(combos) ? combos : [];
  const prev = previousName ? findCombo(list, previousName) : findCombo(list, input?.name);
  const others = list.filter(c => c !== prev);
  const clean = cleanCombo(input, keys, others);
  if (!prev && list.length >= MAX_COMBOS) throw new Error(`You can have up to ${MAX_COMBOS} combos.`);
  return prev ? list.map(c => (c === prev ? clean : c)) : [...list, clean];
}

export function removeCombo(combos, name) {
  const list = Array.isArray(combos) ? combos : [];
  const c = findCombo(list, name);
  if (!c) throw new Error(`No combo called "${name}".`);
  return list.filter(x => x !== c);
}

/** Draft a named preset from saved keys only. No requests, changes to the chain, or secret values. */
export function previewFreeCodingCombo(data) {
  const pricing = data.settings?.pricingOverrides;
  const keys = data.keys.filter(k => sendable(k) && isStrictFreeRoute(k, 'openrouter/free', pricing));
  const byId = new Map(keys.map(k => [k.id, k]));
  const rows = [];
  const tags = new Set();
  const add = (key, model) => {
    if (!key || !isStrictFreeRoute(key, model, pricing)) return;
    const tag = key.id + '|' + model.toLowerCase();
    if (tags.has(tag) || rows.length >= MAX_TARGETS) return;
    tags.add(tag);
    rows.push({ keyId: key.id, model, weight: 1 });
  };
  for (const { keyId, model } of data.chain) if (model?.toLowerCase().endsWith(':free')) add(byId.get(keyId), model);
  for (const key of keys) add(key, 'openrouter/free');
  if (!rows.length) return null;
  let name = 'free-coding';
  for (let suffix = 2; findCombo(data.settings?.combos, name); suffix++) name = 'free-coding-' + suffix;
  return { name, strategy: FREE_COMBO_STRATEGY, targets: rows };
}

/** For the app and MCP: each combo with its targets' key names and states. Never secrets. */
export function previewCombos(data) {
  const byId = new Map((data.keys || []).map(k => [k.id, k]));
  const chainModel = new Map((data.chain || []).map(c => [c.keyId, c.model]));
  return (data.settings?.combos || []).map(c => ({
    name: c.name, strategy: c.strategy, strategyLabel: STRATEGIES[c.strategy]?.label || c.strategy,
    targets: (c.targets || []).map(t => {
      const k = byId.get(t.keyId);
      if (!k) return { keyId: t.keyId, keyName: '(deleted key)', provider: '', model: t.model || '', weight: t.weight || 1, missing: true };
      return { keyId: k.id, keyName: k.name, provider: k.provider, model: t.model || '', weight: t.weight || 1,
        shownModel: t.model || chainModel.get(k.id) || getProvider(k.provider)?.defaultModel || '',
        ...(t.contextTokens == null ? {} : { contextTokens: t.contextTokens }), state: k.status?.state || 'unknown', usable: sendable(k) };
    })
  }));
}

/** In-memory strategy state for one gateway: turn counters, decks, last good target, use counts and timings. */
export function createComboState({ rand = Math.random } = {}) {
  const rr = new Map(); const deck = new Map(); const lkg = new Map();
  const uses = new Map(); const perf = new Map();   // tag -> { ok, fail, ms (moving average) }
  const tagOf = (c) => `${c.key.id}|${c.model}`;

  const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const front = (list, first) => (first ? [first, ...list.filter(c => c !== first)] : list);
  const score = (c) => {
    const p = perf.get(tagOf(c));
    if (!p) return 1;                                  // untried: as good as a perfect target, so it gets a turn
    const rate = (p.ok + 1) / (p.ok + p.fail + 2);     // smoothed success rate
    return rate / (1 + (p.ms || 0) / 10_000);         // slower answers count against it a little
  };

  /** Order a combo's candidates ({ key, model, weight }) by its strategy. Unknown strategies keep the list order. */
  function order(combo, list, { overrides = {} } = {}) {
    const name = combo.name.toLowerCase();
    if (list.length < 2) return list;
    switch (combo.strategy) {
      case 'round-robin': {
        const i = (rr.get(name) || 0) % list.length; rr.set(name, i + 1);
        return [...list.slice(i), ...list.slice(0, i)];
      }
      case 'weighted': {
        const pool = list.slice(); const out = [];
        while (pool.length) {
          const total = pool.reduce((n, c) => n + (c.weight || 1), 0);
          let r = rand() * total; let i = 0;
          for (; i < pool.length - 1; i++) { r -= pool[i].weight || 1; if (r < 0) break; }
          out.push(pool.splice(i, 1)[0]);
        }
        return out;
      }
      case 'random': return shuffle(list);
      case 'strict-random': {
        const tags = list.map(tagOf);
        let d = (deck.get(name) || []).filter(t => tags.includes(t));
        if (!d.length) d = shuffle(tags);
        const t = d.pop(); deck.set(name, d);
        return front(list, list.find(c => tagOf(c) === t));
      }
      case 'least-used':
        return list.map((c, i) => ({ c, i, n: uses.get(tagOf(c)) || 0 })).sort((a, b) => a.n - b.n || a.i - b.i).map(x => x.c);
      case 'cost-optimized': {
        const cost = (c) => { const p = priceFor(c.key.provider, c.model, overrides); return p ? p.in + (p.out || 0) : Infinity; };
        return list.map((c, i) => ({ c, i, p: cost(c) })).sort((a, b) => a.p - b.p || a.i - b.i).map(x => x.c);
      }
      case 'latency-optimized': {
        const ms = (c) => { const p = perf.get(tagOf(c)); return p?.ms == null ? -1 : p.ms; };
        return list.map((c, i) => ({ c, i, m: ms(c) })).sort((a, b) => a.m - b.m || a.i - b.i).map(x => x.c);
      }
      case 'last-known-good': return front(list, list.find(c => tagOf(c) === lkg.get(name)));
      case 'p2c': {
        const i = Math.floor(rand() * list.length);
        let j = Math.floor(rand() * (list.length - 1)); if (j >= i) j++;
        const a = list[i]; const b = list[j];
        return front(list, score(b) > score(a) ? b : a);
      }
      default: return list;
    }
  }

  /** Note one attempt: counts toward least-used, and its outcome and time toward the timed strategies. */
  function record(combo, cand, ok, ms) {
    const tag = tagOf(cand);
    uses.set(tag, (uses.get(tag) || 0) + 1);
    const p = perf.get(tag) || { ok: 0, fail: 0, ms: null };
    if (ok) {
      p.ok++;
      if (Number.isFinite(ms)) p.ms = p.ms == null ? ms : Math.round(p.ms * 0.7 + ms * 0.3);
      if (combo) lkg.set(combo.name.toLowerCase(), tag);
    } else p.fail++;
    perf.set(tag, p);
  }

  return { order, record, stats: () => Object.fromEntries([...perf].map(([t, p]) => [t, { ...p, uses: uses.get(t) || 0 }])) };
}

/**
 * The candidates a combo gives on one route, before the gateway's health ordering.
 * OpenAI route: targets whose key speaks OpenAI. Anthropic route: Anthropic keys natively (nativeModel), others translated.
 * Gemini route: Google keys natively (nativeModel), others translated.
 */
export function comboCandidates(combo, data, route) {
  const byId = new Map((data.keys || []).filter(sendable).map(k => [k.id, k]));
  const chainModel = new Map((data.chain || []).map(c => [c.keyId, c.model]));
  const out = [];
  for (const t of combo.targets || []) {
    const k = byId.get(t.keyId); if (!k) continue;
    const r = keyRoutes(k);
    const model = t.model || chainModel.get(k.id) || getProvider(k.provider)?.defaultModel || '';
    if (!model || (combo.strategy === FREE_COMBO_STRATEGY && (!t.model || !isStrictFreeRoute(k, model, data.settings?.pricingOverrides)))) continue;
    const c = { key: k, model, weight: t.weight || 1, combo: combo.name, ...(t.contextTokens == null ? {} : { contextTokens: t.contextTokens }) };
    if (route === 'deepseek') {   // DeepSeek Harness: DeepSeek keys natively, the rest translated
      if (r.deepseek) out.push({ ...c, dshNative: true });
      else if (r.openai) out.push({ ...c, translate: true });
    } else if (route === 'anthropic') {
      if (r.anthropic) out.push({ ...c, nativeModel: model });
      else if (r.openai) out.push({ ...c, translate: true });
    } else if (route === 'gemini') {
      if (r.gemini) out.push({ ...c, nativeModel: model });
      else if (r.openai) out.push({ ...c, translate: true });
    } else if (r.openai) out.push(c);
  }
  return out;
}
