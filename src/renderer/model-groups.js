// Group a provider's models by price label for the model pickers. Pure: no DOM.
// The order mirrors PRICE_CLASSES in src/core/price-class.js (a test keeps them equal);
// the core module reads files, so the renderer cannot import it.
export const GROUP_ORDER = ['free', 'cheap', 'discounted', 'full', 'unknown'];
export const GROUP_LABELS = { free: 'Free', cheap: 'Cheap', discounted: 'Discounted', full: 'Full price', unknown: 'Price unknown' };

/** [{ priceClass, label, models }] in price order, keeping each model's order; empty groups dropped. */
export function groupModels(models = []) {
  const byClass = new Map(GROUP_ORDER.map(c => [c, []]));
  for (const m of models) byClass.get(GROUP_ORDER.includes(m?.priceClass) ? m.priceClass : 'unknown').push(m);
  return GROUP_ORDER.filter(c => byClass.get(c).length).map(c => ({ priceClass: c, label: GROUP_LABELS[c], models: byClass.get(c) }));
}

/** Catalog metadata only; never infer moderation from a model ID. */
export function moderationLabel(model) {
  if (model?.moderation === 'top-moderated') return 'Top provider: moderated';
  if (model?.moderation === 'top-not-moderated') return 'Top provider: not moderated';
  return 'Moderation unknown';
}
