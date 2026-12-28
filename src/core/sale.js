// Is this model on sale right now? Only from prices the provider publishes in its live catalog: a timed price
// (some OpenRouter models are cheaper at certain hours) or a live price far under the model's list price.
// Prices are USD per 1M tokens. Nothing is guessed: no live price means no sale.
export const SALE_MIN = 0.5;   // at least half off

const rate = v => { const n = Number(v) * 1_000_000; return (typeof v === 'string' || typeof v === 'number') && v !== '' && Number.isFinite(n) && n >= 0 ? n : null; };
const pair = p => { const input = rate(p?.prompt), output = rate(p?.completion); return input === null || output === null ? null : { input, output }; };
const sum = p => p.input + p.output;
/** 1530 means 15:30 UTC. Minutes after midnight, or null. */
const clock = v => (Number.isInteger(v) && v >= 0 && v <= 2400 && v % 100 < 60 ? (Math.floor(v / 100) * 60 + v % 100) % 1440 : null);

/** Live price for a catalog entry's `pricing`: { price, sale } where sale is null or { percent, until } (until: ISO time a timed price ends). */
export function livePrice(pricing, list = null, now = new Date()) {
  const base = pair(pricing); if (!base) return null;
  const timed = (Array.isArray(pricing.overrides) ? pricing.overrides : [])
    .map(o => ({ from: clock(o?.utc_start), to: clock(o?.utc_end), price: pair(o) })).filter(o => o.from !== null && o.to !== null && o.price);
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const active = timed.find(o => (o.from < o.to ? minute >= o.from && minute < o.to : minute >= o.from || minute < o.to));
  const price = active?.price || base;
  const off = full => (full > 0 ? 1 - sum(price) / full : 0);
  const percent = f => Math.round(f * 100);
  if (!sum(price)) return { price, sale: null };   // free is free, not a sale
  if (active) {
    const cut = off(Math.max(...timed.map(o => sum(o.price))));
    if (cut >= SALE_MIN - 1e-9) return { price, sale: { percent: percent(cut), until: new Date(now.getTime() + (((active.to - minute + 1440) % 1440) || 1440) * 60_000 - now.getUTCSeconds() * 1000).toISOString() } };
  }
  const cut = list ? off(list.in + list.out) : 0;
  return { price, sale: cut >= SALE_MIN - 1e-9 ? { percent: percent(cut), until: null } : null };
}
