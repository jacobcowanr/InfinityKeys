// The price shown beside a model, in USD per 1M tokens. The cost under an answer uses the same number.
// Free means what the free-only rule means (tiers.js): a provider's free tier doesn't make its other models free.
import { listPriceFor, priceFor } from './pricing.js';
import { getProvider } from './providers.js';
import { tierClass } from './tiers.js';

/**
 * { in, out, basis } or null when unknown.
 *   basis: 'yours' (the owner's price) | 'free' (list = its normal price, if known) | 'list' | 'about' (a similar model's price)
 *   maybeFree: the provider has a free tier that may cover it. OpenRouter's free models are separate ones, so never there.
 * live: { input, output } from the provider's own list. official: the key goes to the provider's own address.
 */
export function shownPrice({ provider, model, overrides = {}, catalog = null, live = null, official = true }) {
  const o = priceFor(provider, model, overrides); if (o?.source === 'override') return { in: o.in, out: o.out, basis: 'yours' };
  const now = live && live.input >= 0 && live.output >= 0 && live.input + live.output > 0 ? { in: live.input, out: live.output } : null;
  const c = official ? now || catalog?.price(provider, model) : null, list = c ? { in: c.in, out: c.out } : null;
  if (tierClass(provider, model, overrides) === 'free') return { in: 0, out: 0, basis: 'free', ...(list ? { list } : {}) };
  const rough = list ? null : listPriceFor(model); if (!list && !rough) return null;
  return { ...(list || rough), basis: list ? 'list' : 'about', ...(getProvider(provider)?.free && provider !== 'openrouter' ? { maybeFree: true } : {}) };
}

export const costAt = (price, tokensIn, tokensOut) => (price ? (tokensIn * price.in + tokensOut * price.out) / 1e6 : null);
