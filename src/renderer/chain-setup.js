// Proposes a fallback order from the chain picker's data (chain:options) and, when the owner has run it, the
// in-app key test (chain:test). Pure, so it is unit-tested. Before a test, each provider gets one turn before any
// provider gets a second, so when a provider is down the next key tried is somewhere else.

/** Out of action until the owner does something about it. The other bad states can clear on their own. */
export const NEEDS_FIXING = new Set(['invalid', 'no_credits']);

// Test codes. LASTING needs the owner to do something; TRANSIENT can clear on its own. Every other code (the gateway
// is off, a usage cap, a stopped server, no model chosen) says nothing about the key, so that result is ignored.
const LASTING = new Set(['key_rejected', 'no_credits', 'model_unavailable']);
const TRANSIENT = new Set(['timeout', 'rate_limited', 'error', 'no_answer', 'not_valid']);

const HEALTH = { valid: 0, unchecked: 1, rate_limited: 2, provider_down: 2, error: 2, no_credits: 3, invalid: 3 };
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
const passed = k => Number.isFinite(k.test?.ms);
const failed = k => !!k.test && !passed(k) && (!k.test.code || TRANSIENT.has(k.test.code) || LASTING.has(k.test.code));
const lasting = k => !!k.test && !passed(k) && LASTING.has(k.test.code);
const share = t => t.score / (t.total || 8);
const byScore = (a, b) => (passed(a) && passed(b) ? share(b.test) - share(a.test) || a.test.ms - b.test.ms : 0);

// ---- price
const positive = p => !!p && (p.in > 0 || p.out > 0);
/** [tier, amount]: 0 a verified zero price, 1 a free allowance, 2 paid, 3 unknown. The amount is the test's cost, else
 * the list price for a test-sized request (200 tokens in, 50 out), so tested and untested paid keys compare. */
function cost(k) {
  const c = k.test?.cost, p = k.price;
  if (k.zeroPrice && !positive(p) && !(c > 0)) return [0, 0];
  if (c > 0 || positive(p)) return [2, c > 0 ? c : (200 * p.in + 50 * p.out) / 1e6];
  if (p) return [1, 0];
  return [c === 0 ? 0 : 3, 0];
}
const byPrice = (a, b) => { const x = cost(a), y = cost(b); return x[0] - y[0] || x[1] - y[1]; };

// ---- measured speed and reliability
// Only like is compared with like: the in-app test (one prompt for every key), the response speed test (time to the
// first words, or to the whole answer when not streamed) and normal traffic (time to the first words only, because
// how long a whole real answer takes depends on what was asked). Each ranking uses one of these for every key.
const SOLID = 5;                 // fewer timed requests than this never outrank a better-measured key
const BASES = ['quiz', 'bench', 'live', 'benchTotal'];
function timing(k, basis) {
  if (basis === 'quiz') return passed(k) ? { ms: k.test.ms, n: 1, stale: false } : null;
  const s = k.perf?.[basis === 'live' ? 'passive' : 'benchmark'];
  const m = s?.[basis === 'benchTotal' ? 'total' : 'ttft'];
  return m?.n ? { ms: m.p50, n: m.n, stale: !!s.stale } : null;
}
/** One kind for the whole ranking: the in-app test if it covers every key that has a recent timing, else the kind
 * covering the most keys, then the one with the most well-measured keys. Old figures count only when all are old. */
function basisFor(keys) {
  const count = (b, old, min = 1) => keys.filter(k => { const t = timing(k, b); return t && (old || !t.stale) && t.n >= min; }).length;
  const timed = keys.filter(k => BASES.some(b => timing(k, b)?.stale === false));
  if (timed.length && timed.every(passed)) return 'quiz';
  const old = !timed.length;
  return BASES.reduce((best, b) => ((count(b, old) - count(best, old) || count(b, old, SOLID) - count(best, old, SOLID)) > 0 ? b : best), 'quiz');
}
const rankTiming = (k, basis) => { const t = timing(k, basis); return !t ? [2, 0] : [basis === 'quiz' || (!t.stale && t.n >= SOLID) ? 0 : 1, t.ms]; };
/** Recent requests of both kinds. Old figures don't count for or against a key. */
function record(k) {
  let ok = 0, attempts = 0;
  for (const s of [k.perf?.passive, k.perf?.benchmark]) if (s && !s.stale) { ok += s.ok || 0; attempts += s.attempts || 0; }
  return { ok, attempts, rate: attempts ? ok / attempts : null };
}
const unreliable = k => { const r = record(k); return r.attempts >= 3 && r.rate < 0.8; };
const bySpeed = (a, b, basis = 'quiz') => { const x = rankTiming(a, basis), y = rankTiming(b, basis); return x[0] - y[0] || x[1] - y[1]; };
const byReliability = (a, b) => unreliable(a) - unreliable(b);
const proven = k => passed(k) || record(k).ok > 0;
const byCost = (a, b, basis) => byPrice(a, b) || byReliability(a, b) || bySpeed(a, b, basis) || byScore(a, b);
const tested = sort => (a, b) => passed(b) - passed(a) || sort(a, b);

/** Each category: `first` keys lead (the rest are the backup), then `sort` orders them by what is known. */
const CATEGORIES = {
  easy: { sort: (a, b, basis) => byReliability(a, b) || proven(b) - proven(a) || bySpeed(a, b, basis) || byScore(a, b) },
  freeOnly: { sort: tested(byScore) },
  keep: { sort: tested(byScore), first: k => k.free },
  fast: { sort: (a, b, basis) => byReliability(a, b) || bySpeed(a, b, basis) },
  best: { sort: tested((a, b) => byScore(a, b) || byReliability(a, b)) },
  free: { sort: tested(byScore), first: k => k.free },
  cheap: { sort: byCost },
  sale: { sort: (a, b, basis) => (b.test?.sale?.percent || 0) - (a.test?.sale?.percent || 0) || byCost(a, b, basis), first: k => !!k.test?.sale },
  uncensored: { sort: tested(byScore), first: k => k.uncensored },
};
const list = (groups, tests, uncensored) => groups.flatMap(g => g.keys.map(k => ({ ...k, provider: g.provider, providerName: g.providerName, free: !!k.free, uncensored: uncensored.has(k.id), test: tests[k.id] || null })));
const chainOrder = (a, b) => (a.chainPosition ?? Infinity) - (b.chainPosition ?? Infinity) || 0;
const verifiedFree = k => !!(k.zeroPrice && k.free && k.model && !positive(k.price) && !(k.test?.cost > 0));

// ---- why
// One fixed sentence per case (each is also its translation key), with any figures in the values.
const say = (text, values = {}) => [text, values];
/** Something that keeps a key from working until the owner acts, or null. */
function problem(k) {
  if (k.offline) return say('Its server is stopped.');
  if (k.state === 'invalid' && !passed(k)) return say('The provider rejected this key.');
  if (k.state === 'no_credits' && !passed(k)) return say('This key is out of credits.');
  if (!lasting(k)) return null;
  return say({ key_rejected: 'The provider rejected this key.', no_credits: 'This key is out of credits.', model_unavailable: 'Its model is not available.' }[k.test.code]);
}
function priceWhy(k) {
  const [tier] = cost(k);
  if (tier === 0) return say(k.price?.source === 'override' ? 'Your price override is zero. Provider charges may still apply.' : 'Listed as free.');
  if (tier === 1) return say('Free tier, so limits may apply.');
  if (tier === 3) return say('Price unknown, so it comes after keys with known prices.');
  return positive(k.price) ? say('Costs ${in} in and ${out} out per million tokens.', { in: k.price.in, out: k.price.out }) : say('Priced from what your test cost.');
}
function speedWhy(k, basis) {
  const t = timing(k, basis);
  if (!t) return say(BASES.some(b => timing(k, b)) ? 'Its timings are a different kind, so they are not compared.' : 'Speed not measured yet.');
  const ms = Math.round(t.ms), n = t.n;
  if (basis === 'quiz') return say('Answered the test in {ms} ms.', { ms });
  if (t.stale) return say('Last timed over a week ago, at about {ms} ms.', { ms });
  if (n < SOLID) return say('Few timed requests so far ({n}), at about {ms} ms.', { n, ms });
  return basis === 'benchTotal' ? say('Speed test answers finish in about {ms} ms over {n} requests.', { ms, n })
    : say('Answers start in about {ms} ms over {n} requests.', { ms, n });
}
function reason(k, mode, basis) {
  const bad = problem(k);
  if (bad) return bad;
  if (failed(k)) return say('The last test gave no usable answer. This may clear on its own.');
  if (!k.model) return say('No model is chosen for this key.');
  if (!passed(k)) {
    if (k.state === 'rate_limited') return say('Rate limited right now. This may clear on its own.');
    if (k.state === 'provider_down' || k.state === 'error') return say('The provider is not answering right now. This may clear on its own.');
    if (k.state === 'unchecked') return say('Not checked yet.');
  }
  if (mode === 'keep' && k.inChain) return say('Kept in your saved order.');
  if (mode === 'cheap') return priceWhy(k);
  if (mode === 'freeOnly') return priceWhy(k);
  if (mode === 'best') return passed(k) ? say('Got {n} of {total} test questions right.', { n: k.test.score, total: k.test.total || 8 }) : say('Quality not tested yet.');
  if (mode === 'sale') return k.test?.sale ? say('{percent}% off right now.', { percent: k.test.sale.percent }) : priceWhy(k);
  if (mode === 'free' || mode === 'keep') return say(k.free ? 'Free key, so it comes before paid keys.' : 'Paid key, kept as a backup.');
  if (mode === 'uncensored') return say(k.uncensored ? 'Marked uncensored, so it comes first.' : 'Not marked uncensored, so it is a backup.');
  const r = record(k), percent = Math.floor(r.rate * 100), t = timing(k, basis);
  if (unreliable(k)) return say('Only {percent}% of {n} recent requests succeeded.', { percent, n: r.attempts });
  if (mode === 'easy' && r.attempts) return t && !t.stale && (basis === 'bench' || basis === 'live')
    ? say('{percent}% of {n} recent requests succeeded, and answers start in about {ms} ms.', { percent, n: r.attempts, ms: Math.round(t.ms) })
    : say('{percent}% of {n} recent requests succeeded.', { percent, n: r.attempts });
  if (mode === 'easy' && !BASES.some(b => timing(k, b))) return say('Working key. Speed not measured yet.');
  return speedWhy(k, basis);
}

/**
 * mode: 'keep' (today's order, then the rest) or a category above. tests: { [keyId]: { ms, score, total, cost, sale }
 * or { code, message } }. uncensored: a Set of key ids. Returns every eligible key in order, broken ones last, each
 * with `why` and `whyValues`. `use` is the suggested tick. A key already in the chain stays ticked unless it needs the
 * owner (invalid, out of credits, stopped, or a test that showed a lasting problem); one that may recover on its own
 * moves behind the working keys, except in 'keep'.
 */
export function suggestChain(groups = [], mode = 'free', tests = {}, uncensored = new Set()) {
  // Strictly filter *before* ranking. An unknown price, a free allowance, or
  // conflicting paid evidence cannot be opted back in by dragging or ticking.
  const keys = list(groups, tests, uncensored).filter(k => mode !== 'freeOnly' || verifiedFree(k));
  const { sort, first = () => false } = CATEGORIES[mode];
  const health = k => HEALTH[k.state] ?? 1;
  const stopped = k => k.offline && !(mode === 'keep' && k.inChain);
  const broken = k => stopped(k) || lasting(k) || (NEEDS_FIXING.has(k.state) && !passed(k)) || (failed(k) && !k.inChain);
  const late = k => failed(k) || (!passed(k) && (health(k) === 2 || (k.inChain && k.state === 'unchecked')));
  const basis = basisFor(keys.filter(k => !broken(k)));
  const pinned = mode === 'keep' ? keys.filter(k => k.inChain).sort(chainOrder) : [];
  const tie = (a, b) => byPrice(a, b) || chainOrder(a, b) || a.providerName.localeCompare(b.providerName) || byName(a, b);
  const rest = keys.filter(k => !pinned.includes(k)).sort((a, b) => health(a) - health(b) || tie(a, b));
  const turns = new Map(), turn = new Map();
  for (const k of rest) { const id = `${health(k)}|${k.provider}`; turn.set(k, turns.get(id) || 0); turns.set(id, turn.get(k) + 1); }
  rest.sort((a, b) => broken(a) - broken(b) || late(a) - late(b) || !!first(b) - !!first(a)
    || sort(a, b, basis) || health(a) - health(b) || turn.get(a) - turn.get(b) || tie(a, b));
  const hasHealthy = keys.some(k => !k.offline && k.model && (passed(k) || (!failed(k) && k.state === 'valid')));
  const suggested = k => {
    if (lasting(k) || stopped(k)) return false;
    if (['easy', 'freeOnly'].includes(mode) && NEEDS_FIXING.has(k.state)) return false;
    if (k.inChain) return true;
    if (failed(k)) return false;
    // Without a chosen model a key gets whatever model the app asks for, so only Balanced leaves it out.
    if (mode === 'easy') return !!k.model && (passed(k) || k.state === 'valid' || (!hasHealthy && k.state === 'unchecked'));
    return passed(k) || !NEEDS_FIXING.has(k.state);
  };
  return [...pinned, ...rest].map(k => { const [why, whyValues] = reason(k, mode, basis); return { ...k, use: suggested(k), why, whyValues }; });
}

/**
 * What saving `rows` would change in the saved chain. Takes the unfiltered groups, so a key filtered out before
 * ranking (free only) still shows as removed, and reads `use`, so hand-changed ticks count.
 */
export function chainChanges(groups = [], rows = []) {
  const saved = list(groups, {}, new Set()).filter(k => k.inChain).sort(chainOrder);
  const before = new Set(saved.map(k => k.id));
  const picked = rows.filter(k => k.use);
  const after = new Set(picked.map(k => k.id));
  const kept = picked.filter(k => before.has(k.id));
  const removed = saved.filter(k => !after.has(k.id)).map(k => {
    const row = rows.find(r => r.id === k.id);
    const [text, values] = problem(row || k) || (!row && !verifiedFree(k) ? say('It has no verified free price.') : say('It is unticked in this proposal.'));
    return { ...(row || k), reason: text, reasonValues: values };
  });
  const was = saved.filter(k => after.has(k.id)).map(k => k.id);
  return { added: picked.filter(k => !before.has(k.id)), removed, kept, reordered: kept.some((k, i) => k.id !== was[i]) };
}

/** The top key of each category, as key ids. A category no tested key belongs to is left out. */
export function testWinners(groups = [], tests = {}, uncensored = new Set()) {
  const done = list(groups, tests, uncensored).filter(passed);
  const fits = { cheap: k => Number.isFinite(k.test.cost) };
  const wins = {};
  for (const [id, { sort, first }] of Object.entries(CATEGORIES)) {
    if (['keep', 'easy', 'freeOnly'].includes(id)) continue;
    const top = done.filter(fits[id] || first || (() => true)).sort(sort)[0];
    if (top) wins[id] = top.id;
  }
  return wins;
}

/** Tested keys as smart-routing lists: { 'ik:fast': [{ provider, model }], … }. ik:free only ever gets free keys. */
export function smartRoutes(groups = [], tests = {}, use = () => true) {
  const out = {};
  for (const id of ['fast', 'best', 'cheap', 'free']) {
    const picked = suggestChain(groups, id, tests).filter(k => passed(k) && k.model && use(k.id) && (id !== 'free' || k.free));
    const seen = new Set();
    const entries = picked.map(k => ({ provider: k.provider, model: k.model })).filter(e => { const t = `${e.provider}|${e.model}`; return !seen.has(t) && seen.add(t); });
    if (entries.length) out[`ik:${id}`] = entries;
  }
  return out;
}
