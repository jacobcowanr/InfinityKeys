import { Vault, chainHolder } from './vault.js';
import { isRetired } from './lifecycle.js';
import { fetchSameOrigin } from './net.js';

export const CONNECTION_MODEL = 'auto';

// Never send a completion: this checks the running local gateway, not upstream
// credentials, the client's own config, or whether a provider will serve a reply.
export async function checkClientConnection({ gateway, data, slot = 1, portBusy = false, fetchImpl = fetch }) {
  const port = gateway?.port;
  if (!gateway?.running || !Number.isInteger(port) || port < 1 || port > 65535) {
    return { status: portBusy ? 'port_in_use' : 'stopped' };
  }
  const from = chainHolder(data, slot);
  const key = from === data ? data.settings?.universalKey : from.key;
  if (!key) return { status: 'key_rejected' };
  try {
    const r = await fetchSameOrigin(fetchImpl, `http://127.0.0.1:${port}/v1/models`, {
      signal: AbortSignal.timeout(2000), headers: { Authorization: `Bearer ${key}` }
    });
    if (r.status === 401 || r.status === 403) return { status: 'key_rejected' };
    if (!r.ok) return { status: 'unreachable' };
    const result = await r.json();
    if (!Array.isArray(result?.data) || !result.data.some(model => model?.id === CONNECTION_MODEL)) return { status: 'model_missing' };
  } catch {
    return { status: 'unreachable' };
  }
  const keys = new Map((data.keys || []).map(k => [k.id, k]));
  const chain = (from.chain || []).map(c => keys.get(c.keyId)).filter(k => k && !isRetired(k) && Vault.chainable(k));
  if (!chain.length) return { status: 'no_targets' };
  if (!chain.some(k => k.status?.state === 'valid')) return { status: 'none_verified' };
  return { status: 'ready' };
}
