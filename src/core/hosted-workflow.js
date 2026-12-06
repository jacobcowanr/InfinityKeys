// Catalog-only planning for hosted text workflows. This module must never
// accept an API key, transmit workflow input, or issue an inference request.
const MODEL_CATALOG = 'https://openrouter.ai/api/v1/models';
const CATALOG_MAX_BYTES = 4 * 1024 * 1024;
const CATALOG_TIMEOUT_MS = 8000;
const FREE_MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,143}:free(?![\s\S])/;
const exactFreeModelId = id => typeof id === 'string' && FREE_MODEL_ID.test(id) && !id.startsWith('openrouter/');
const exactZero = price => price === 0 || (typeof price === 'string' && /^0(?:\.0+)?(?![\s\S])/.test(price));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function catalogJson(fetchImpl) {
  const res = await fetchImpl(MODEL_CATALOG, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS)
  });
  if (!res.ok || !res.body) {
    void res.body?.cancel().catch(() => {});
    throw new Error();
  }
  const reader = res.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > CATALOG_MAX_BYTES) throw new Error();
      chunks.push(Buffer.from(value));
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8')).data;
    if (!Array.isArray(data)) throw new Error();
    return data;
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/**
 * Verify one two-stage pipeline or three-stage fusion selection against the
 * public catalog. Catalog pricing reflects OpenRouter's listings; it does
 * not certify prices charged by an account's own provider integrations.
 */
export async function previewOpenRouterFreeWorkflow(models, { fetchImpl = globalThis.fetch } = {}) {
  const selected = Array.isArray(models) && [2, 3].includes(models.length) ? Array.from(models) : null;
  if (!selected?.every(exactFreeModelId)) {
    throw new Error('Select two or three exact OpenRouter model IDs ending in :free.');
  }
  let catalog;
  try {
    catalog = await catalogJson(fetchImpl);
  } catch {
    throw new Error('Could not verify prices in the public OpenRouter model catalog.');
  }
  const wanted = new Set(selected);
  const prices = new Map();
  for (const entry of catalog) {
    if (!object(entry) || !wanted.has(entry.id)) continue;
    const pricing = entry.pricing;
    const free = object(pricing) && Object.hasOwn(pricing, 'prompt') && Object.hasOwn(pricing, 'completion')
      && Object.values(pricing).every(exactZero);
    prices.set(entry.id, !prices.has(entry.id) && free);
  }
  if (selected.some(id => prices.get(id) !== true)) {
    throw new Error('At least one selected OpenRouter model is unavailable or does not list exclusively zero prices.');
  }
  return {
    provider: 'openrouter',
    models: selected,
    catalogPricingVerified: true,
    executionAvailable: false,
    reason: 'Hosted execution is unavailable: public pricing does not rule out charges through your own provider keys (BYOK) or private endpoints.'
  };
}
