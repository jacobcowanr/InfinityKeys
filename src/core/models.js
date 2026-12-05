// Model picker: ask a key's provider which models it serves (GET <base>/models).
import { getProvider, isTypeSafeCredential } from './providers.js';
import { secretSafeUrl, fetchSameOrigin } from './net.js';

export async function listModels(key, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  if (isTypeSafeCredential(key)) throw new Error('TypeSafe uses a decision API, not a chat model list.');
  const p = getProvider(key.provider) || {};
  const base = (key.baseUrl || p.openaiBaseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('This provider has no chat /v1 endpoint');
  const url = `${base}/models`;
  if (!secretSafeUrl(url).ok) throw new Error('Refusing to send the key over plain http');
  const headers = { Accept: 'application/json', Authorization: `Bearer ${key.secret}` };
  const r = await fetchSameOrigin(fetchImpl, url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`The provider answered HTTP ${r.status}`);
  const j = await r.json().catch(() => ({}));
  const list = Array.isArray(j) ? j : Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [];
  const ids = list.map(m => (typeof m === 'string' ? m : m.id || m.name || '')).map(s => String(s).replace(/^models\//, '')).filter(Boolean);
  // Free variants first (OpenRouter-style ":free" suffixes and free routers), so a freshly inserted
  // key doesn't open on a wall of paid models; then alphabetical.
  const isFree = s => s.endsWith(':free') || s.endsWith('/free');
  return [...new Set(ids)].sort((a, b) => (Number(isFree(b)) - Number(isFree(a))) || a.localeCompare(b)).slice(0, 2000);
}
