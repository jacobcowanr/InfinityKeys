// The Agent Workspace's Local / Uncensored choice: the models in the owner's ik:uncensored list that run on this
// computer, and nothing else. An address on the network, a rented server and a relay to a cloud service don't count.
import { EXPLICIT_ALIAS, resolveAlias } from './routing.js';
import { secretSafeUrl, fetchSameOrigin } from './net.js';
import { keyDestinationConfirmed } from './providers.js';

const HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']), RELAYS = new Set(['omniroute']);
const REMOTE_MODEL = /(^|[:._\/-])(?:cloud|remote)([:._\/-]|$)/i;   // Ollama's own names for models it doesn't run here

/** Does this key's address stay on this computer? gatewayPort: InfinityKeys' own gateway, which can reach cloud providers. */
export function onThisComputer(key, model, gatewayPort) {
  let u; try { u = new URL(key.baseUrl); } catch { return false; }
  return HOSTS.has(u.hostname) && Number(u.port) !== Number(gatewayPort) && !key.server && !RELAYS.has(key.provider) && !REMOTE_MODEL.test(model);
}

/** [{ key, model }] in the owner's order. With a pick, only that one. */
export function localTargets(data, { gatewayPort, keyId = '', model = '' } = {}) {
  return resolveAlias(EXPLICIT_ALIAS, data).filter(c => onThisComputer(c.key, c.model, gatewayPort) && (!keyId || (c.key.id === keyId && c.model === model)));
}

/** How many tokens the local server says this model can take, or 0 when it doesn't say. */
export async function localContext({ key, model }, fetchImpl = fetch) {
  if (!keyDestinationConfirmed(key)) return 0;
  try {
    const url = `${key.baseUrl.replace(/\/+$/, '')}/models`;
    if (!secretSafeUrl(url).ok) return 0;
    const r = await fetchSameOrigin(fetchImpl, url, { headers: { Authorization: `Bearer ${key.secret}` }, signal: AbortSignal.timeout(3000) });
    const body = r.ok ? await readJsonLimited(r, 1024 * 1024) : null;
    const m = body?.data?.find(x => x.id === model), n = Number(m?.max_model_len || m?.context_length || m?.context_window);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  } catch { return 0; }
}

const ANSWER = 1500, IMAGE = 1500, tokens = m => Math.ceil(Buffer.byteLength(m.text || '') / 4) + (m.images?.length || 0) * IMAGE + 8;
/**
 * The newest messages that fit, starting with one of the owner's. An estimate: a local model has too little room to
 * fail on. Cuts a quarter of the context at a time, so the start stays put for several turns and a server that
 * remembers what it already read can reuse it.
 */
export function fitHistory(history, { context, now }) {
  if (!context) return history;
  const sizes = history.map(tokens), sum = list => list.reduce((n, x) => n + x, 0), step = Math.ceil(context / 4);
  const over = sum(sizes) + sum(now.map(tokens)) + ANSWER - context;
  if (over <= 0) return history;
  let cut = Math.ceil(over / step) * step, from = 0;
  while (from < history.length && cut > 0) cut -= sizes[from++];
  while (from < history.length && history[from].role !== 'user') from++;
  return history.slice(from);
}

async function readJsonLimited(res, max) {
  if (!res.body?.getReader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > max) throw new Error('Response too large');
    return JSON.parse(text);
  }
  const reader = res.body.getReader();
  const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch {} throw new Error('Response too large'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
