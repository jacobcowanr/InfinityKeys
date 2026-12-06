// Catalog-only planning for hosted text workflows. This module must never
// accept an API key, transmit workflow input, or issue an inference request.
const MODEL_CATALOG = 'https://openrouter.ai/api/v1/models';
const NOUS_CATALOG = 'https://inference-api.nousresearch.com/v1/models';
const CATALOG_MAX_BYTES = 4 * 1024 * 1024;
const CATALOG_TIMEOUT_MS = 8000;
const FREE_MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,143}:free(?![\s\S])/;
const exactFreeModelId = id => typeof id === 'string' && FREE_MODEL_ID.test(id) && !id.startsWith('openrouter/');
const exactZero = price => price === 0 || (typeof price === 'string' && /^0(?:\.0+)?(?![\s\S])/.test(price));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const zeroPricing = pricing => object(pricing) && Object.hasOwn(pricing, 'prompt') && Object.hasOwn(pricing, 'completion')
  && Object.values(pricing).every(exactZero);

async function catalogJson(fetchImpl, endpoint = MODEL_CATALOG) {
  const res = await fetchImpl(endpoint, {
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
    const free = zeroPricing(entry.pricing);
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

// Accept only exact advertised free variants (not $0 promotional aliases), and
// require capped text chat. Listing a model is not authorization to dispatch.
export async function listHostedFreeCandidates(provider, { fetchImpl = globalThis.fetch } = {}) {
  const endpoint = provider === 'nous' ? NOUS_CATALOG : provider === 'openrouter' ? MODEL_CATALOG : null;
  if (!endpoint) throw new Error('Select nous or openrouter.');
  const result = { provider, executionAvailable: false, models: [] };
  try {
    const catalog = await catalogJson(fetchImpl, endpoint);
    const seen = new Map();
    for (const e of catalog) {
      if (!object(e) || !exactFreeModelId(e.id)) continue;
      const duplicate = seen.has(e.id);
      seen.set(e.id, !duplicate && zeroPricing(e.pricing)
        && Array.isArray(e.architecture?.input_modalities) && e.architecture.input_modalities.includes('text')
        && Array.isArray(e.architecture?.output_modalities) && e.architecture.output_modalities.includes('text')
        && Array.isArray(e.supported_parameters) && e.supported_parameters.includes('max_tokens'));
    }
    result.models = [...seen.entries()].filter(([, eligible]) => eligible).map(([id]) => id).sort().slice(0, 48);
  } catch { return { ...result, catalogPricingVerified: false, reason: 'catalog-unavailable' }; }
  return {
    ...result,
    catalogPricingVerified: true,
    reason: provider === 'nous' ? 'account-credit-safety-unverified' : 'billing-and-byok-safety-unverified'
  };
}
