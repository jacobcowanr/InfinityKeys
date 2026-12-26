// Proposes a fallback order from the chain picker's data (chain:options) and, when the owner has run it, the
// in-app key test (chain:test). Pure, so it is unit-tested. Before a test, each provider gets one turn before any
// provider gets a second, so when a provider is down the next key tried is somewhere else.

/** Out of action until the owner does something about it. The other bad states can clear on their own. */
export const NEEDS_FIXING = new Set(['invalid', 'no_credits']);

// The provider gave no answer to the test, so the key is not proposed. Anything else (the gateway is off, a usage
// cap, a stopped server, no model chosen) says nothing about the key itself.
const NO_ANSWER = new Set(['timeout', 'no_credits', 'key_rejected', 'rate_limited', 'model_unavailable', 'not_valid', 'error']);

const HEALTH = { valid: 0, unchecked: 1, rate_limited: 2, provider_down: 2, error: 2, no_credits: 3, invalid: 3 };
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
const passed = k => Number.isFinite(k.test?.ms);
const bySpeed = (a, b) => a.test.ms - b.test.ms;
const byScore = (a, b) => b.test.score - a.test.score || bySpeed(a, b);
const known = k => (Number.isFinite(k.test.cost) ? 0 : 1);   // an unknown price is never called cheap
const byCost = (a, b) => known(a) - known(b) || (known(a) ? 0 : a.test.cost - b.test.cost) || byScore(a, b);

/** Each category: `first` keys lead (the rest are the backup), then tested keys are put in order by `sort`. */
const CATEGORIES = {
  keep: { sort: byScore, first: k => k.free },
  fast: { sort: bySpeed },
  best: { sort: byScore },
  free: { sort: byScore, first: k => k.free },
  cheap: { sort: byCost },
  sale: { sort: (a, b) => (b.test.sale?.percent || 0) - (a.test.sale?.percent || 0) || byCost(a, b), first: k => !!k.test?.sale },
  uncensored: { sort: byScore, first: k => k.uncensored },
};
const list = (groups, tests, uncensored) => groups.flatMap(g => g.keys.map(k => ({ ...k, provider: g.provider, providerName: g.providerName, free: !!k.free, uncensored: uncensored.has(k.id), test: tests[k.id] || null })));

/**
 * mode: 'keep' (today's order, then the rest) or a category above. tests: { [keyId]: { ms, score, cost, sale } or
 * { message } }. uncensored: a Set of key ids. Tested keys go ahead of untested ones, and failed ones last. Returns
 * every key in order. `use` is the suggested tick: a key that got no answer in the test is left out, even one in the
 * chain today (the dialog says how many will leave). Without a test, one in the chain is never dropped.
 */
export function suggestChain(groups = [], mode = 'free', tests = {}, uncensored = new Set()) {
  const keys = list(groups, tests, uncensored);
  const { sort, first = () => false } = CATEGORIES[mode];
  const health = k => HEALTH[k.state] ?? 1;
  const group = k => (passed(k) ? 0 : k.test || health(k) >= 3 ? 2 : 1);
  const pinned = mode === 'keep' ? keys.filter(k => k.inChain).sort((a, b) => a.chainPosition - b.chainPosition) : [];
  const rest = keys.filter(k => !pinned.includes(k)).sort((a, b) => health(a) - health(b) || byName(a, b));
  const turns = new Map();
  for (const k of rest) { const id = `${health(k)}|${k.provider}`; k.turn = turns.get(id) || 0; turns.set(id, k.turn + 1); }
  rest.sort((a, b) => (group(a) === 2) - (group(b) === 2) || !!first(b) - !!first(a) || group(a) - group(b)
    || (passed(a) && passed(b) ? sort(a, b) : 0)
    || health(a) - health(b) || a.turn - b.turn || a.providerName.localeCompare(b.providerName) || byName(a, b));
  return [...pinned, ...rest].map(({ turn, ...k }) => ({ ...k, use: k.test && !passed(k) ? k.inChain && !NO_ANSWER.has(k.test.code) : passed(k) || k.inChain || !NEEDS_FIXING.has(k.state) }));
}

/** The top key of each category, as key ids. A category no tested key belongs to is left out. */
export function testWinners(groups = [], tests = {}, uncensored = new Set()) {
  const done = list(groups, tests, uncensored).filter(passed);
  const fits = { cheap: k => Number.isFinite(k.test.cost) };
  const wins = {};
  for (const [id, { sort, first }] of Object.entries(CATEGORIES)) {
    if (id === 'keep') continue;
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
