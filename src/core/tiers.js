// Tier keys: a unique (scoped) key can be locked to a price tier. "auto" from a
// tier key goes through the tier's smart-routing alias, and every candidate must
// carry a price label the tier allows. Limits (budget, expiry) are separate and
// work on any key.
import { PRICE_CLASSES, classifyPrice } from './price-class.js';
import { priceFor, strictListPriceFor } from './pricing.js';
import { getProvider } from './providers.js';

export const TIERS = {
  free: { alias: 'ik:free', allows: ['free'] },
  cheap: { alias: 'ik:cheap', allows: ['free', 'cheap'] },
  paid: { alias: 'ik:best', allows: null }   // any model, priced or not
};
export const TIER_IDS = Object.keys(TIERS);

/** Does this tier allow a model with this price label? */
export function tierAllows(tier, priceClass) {
  const t = Object.hasOwn(TIERS, tier) ? TIERS[tier] : null;
  if (!t) throw new Error('Unknown tier');
  return t.allows === null || t.allows.includes(priceClass);
}

const norm = m => String(m || '').toLowerCase().replace(/^models\//, '').trim();

/**
 * Label from InfinityKeys' own rules, before overrides. A provider's free tier covers only its default model
 * or the model the owner pinned (trustedModel); any other model needs a listed price of its own.
 */
function baseClass(provider, model, trustedModel) {
  const m = norm(model);
  if (provider === 'openrouter' && (m === 'openrouter/free' || m.endsWith(':free'))) return 'free';
  const p = getProvider(provider);
  if (p?.free && m && [trustedModel, p.defaultModel].some(t => t && norm(t) === m)) return 'free';
  const lp = strictListPriceFor(m);
  return lp ? classifyPrice({ price: { input: lp.in, output: lp.out } }) : 'unknown';
}

/**
 * Price label for tier checks. A price override can only tighten a listed model's label; it can label an
 * unlisted model, but a $0 override never makes a model free and a negative one makes it unknown.
 */
export function tierClass(provider, model, overrides = {}, { trustedModel = null } = {}) {
  const base = baseClass(provider, model, trustedModel);
  const o = priceFor(provider, model, overrides);
  if (o?.source !== 'override') return base;
  if (!(o.in >= 0 && o.out >= 0)) return 'unknown';
  if (o.in === 0 && o.out === 0) return base;
  const own = classifyPrice({ price: { input: o.in, output: o.out } });
  if (base === 'unknown') return own;
  return PRICE_CLASSES[Math.max(PRICE_CLASSES.indexOf(base), PRICE_CLASSES.indexOf(own))];
}
