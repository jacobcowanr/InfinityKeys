// Price labels for one provider/model: free, cheap, discounted, full or unknown.
// Used by model pickers (to group what a provider serves) and by tier keys (to
// decide what a key may reach). A price is never guessed: no known price is
// "unknown". Prices are USD per 1M tokens.
import { priceFor, listPriceFor } from './pricing.js';

export const PRICE_CLASSES = ['free', 'cheap', 'discounted', 'full', 'unknown'];
// Cheap: at most this much per 1M tokens on both sides, and no per-request fee.
export const LOW_COST_PER_MILLION = { input: 0.50, output: 2.00 };
// Discounted: at least this fraction below the model's list price (input + output blended).
export const DISCOUNT_MIN = 0.10;

/** price and list: { input, output } or null. Precedence: free → cheap → discounted → full → unknown. */
export function classifyPrice({ price, list = null, free = false, perRequest = false }) {
  if (free) return 'free';
  if (!price) return 'unknown';
  if (!perRequest && price.input === 0 && price.output === 0) return 'free';
  if (!perRequest && price.input <= LOW_COST_PER_MILLION.input && price.output <= LOW_COST_PER_MILLION.output) return 'cheap';
  if (list && price.input + price.output <= (1 - DISCOUNT_MIN) * (list.input + list.output)) return 'discounted';
  return 'full';
}

/**
 * Label a provider/model. catalogPrice ({ input, output, perRequest? }, from the provider's
 * own catalog) wins over InfinityKeys' price table. Only a catalog or override price can
 * be "discounted": the bundled table is the list price itself.
 */
export function priceClassFor(provider, model, overrides = {}, catalogPrice = null) {
  const lp = listPriceFor(model);
  const listPrice = lp ? { input: lp.in, output: lp.out } : null;
  let price = null, source = null, perRequest = false;
  if (catalogPrice && Number.isFinite(catalogPrice.input) && Number.isFinite(catalogPrice.output)) {
    price = { input: catalogPrice.input, output: catalogPrice.output };
    source = 'catalog';
    perRequest = catalogPrice.perRequest === true;
  } else {
    const p = priceFor(provider, model, overrides);
    if (p) { price = { input: p.in, output: p.out }; source = p.source; }
  }
  const compare = source === 'catalog' || source === 'override' ? listPrice : null;
  const priceClass = classifyPrice({ price, list: compare, free: false, perRequest });
  return { priceClass, price, listPrice, source };
}
