// Tier keys: a unique (scoped) key can be locked to a price tier. "auto" from a
// tier key goes through the tier's smart-routing alias, and every candidate must
// carry a price label the tier allows. Limits (budget, expiry) are separate and
// work on any key.
import { priceClassFor } from './price-class.js';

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

/** Price label for tier checks. A $0 price override never makes a model free for a tier key. */
export function tierClass(provider, model, overrides = {}) {
  const withOverrides = priceClassFor(provider, model, overrides).priceClass;
  if (withOverrides !== 'free') return withOverrides;
  return priceClassFor(provider, model, {}).priceClass;
}
