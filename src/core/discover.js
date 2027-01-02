// Finding a key's health-check URL automatically.
//
// A key with no health check used to just say "add a custom check URL". Now the app scans for one, in a way that
// never hands a key to a host nobody vetted. A key is only ever sent to:
//   1. the key's own base URL (typed by you), or
//   2. the provider's own endpoint from the bundled provider list.
// A key name is not enough to send the secret to a guessed host. Names that match none of these are not scanned:
// the message says what to add instead. Every probe is a plain GET
// that reads something (a model list, "who am I"), over https (or a local address), with a short timeout.
import { getProvider, keyDestinationConfirmed } from './providers.js';
import { secretSafeUrl, fetchSameOrigin } from './net.js';

// Services we know by name. (Bot and OAuth tokens, such as Discord's, are not API keys: they are kept in Tokens and never checked.) `names` matches the key's name; `checks` are tried in order. Sources: each service's
// public API docs (verified 2026-11-19). A path that has since moved simply fails and the scan moves on.
export const KNOWN_SERVICES = [
  { id: 'vercel-ai-gateway', name: 'Vercel AI Gateway', names: /VERCEL[_-]?AI[_-]?GATEWAY|^AI_GATEWAY_API_KEY$/i,
    checks: [{ url: 'https://ai-gateway.vercel.sh/v1/models', auth: 'bearer' }] },
  { id: 'nous', name: 'Nous Portal', names: /^NOUS[_-]/i,
    checks: [{ url: 'https://inference-api.nousresearch.com/v1/models', auth: 'bearer' }] },
  { id: 'cometapi', name: 'CometAPI', names: /^COMET(API)?[_-]/i,
    checks: [{ url: 'https://api.cometapi.com/v1/models', auth: 'bearer' }] },
  { id: 'v0', name: 'v0', names: /^V0[_-]/i,
    checks: [{ url: 'https://api.v0.dev/v1/models', auth: 'bearer' }, { url: 'https://api.v0.dev/v1/user', auth: 'bearer' }] },
  { id: 'browse-ai', name: 'Browse AI', names: /^BROWSE[_-]?AI[_-]/i,
    checks: [{ url: 'https://api.browse.ai/v2/status', auth: 'bearer' }] },
  { id: 'devin', name: 'Devin', names: /^DEVIN([_-]AI)?[_-]/i,
    checks: [{ url: 'https://api.devin.ai/v1/sessions', auth: 'bearer' }] }
];

// Paths tried under a base URL (yours or the provider's), cheapest and most common first.
export const BASE_PATHS = ['/models', '/v1/models', '/me', '/user', '/account', '/status'];

const trimSlash = (u) => String(u).replace(/\/+$/, '');

/** Every request the scan is allowed to make for this key, in order, each with where the host came from. */
export function scanPlan(key) {
  const plan = [];
  const add = (c, from) => {
    if (!secretSafeUrl(c.url).ok) return;
    if (!plan.some(p => p.url === c.url && p.auth === c.auth)) plan.push({ method: 'GET', auth: 'bearer', ...c, from });
  };
  if (key.baseUrl) {
    // An explicit base URL is the credential's origin. Do not fall through to a
    // name-matched service: a 404 on the guessed path must not send the secret elsewhere.
    for (const p of BASE_PATHS) add({ url: trimSlash(key.baseUrl) + p }, 'your base URL');
    return plan;
  }
  const prov = getProvider(key.provider);
  if (prov?.openaiBaseUrl) for (const p of ['/models']) add({ url: trimSlash(prov.openaiBaseUrl) + p }, `${prov.name} provider list`);
  return plan;
}

/** Why a key can't be scanned (shown to the user), or null when there is something to try. */
export function unscannableReason(key) {
  if (scanPlan(key).length) return null;
  return 'No health check found: this key has no base URL or catalog endpoint. Add its API base URL under Edit → Advanced and the app will find the check.';
}

async function probe(c, secret, { fetchImpl, timeoutMs, buildRequest, classify }) {
  const { url, init } = buildRequest(c, secret);
  try {
    const res = await fetchSameOrigin(fetchImpl, url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.text().catch(() => '');
    return { status: res.status, state: classify(res.status, c, body) };
  } catch { return { status: null, state: 'error' }; }
}

/**
 * Try the plan until a request proves the URL right. A 2xx is proof. For a known service, a 401 or 403 also proves
 * the URL (the service answered and refused this key). A guessed path under a base URL needs a 2xx.
 * Returns { check, from, status, state } or null.
 */
export async function discoverCheck(key, { fetchImpl = fetch, timeoutMs = 8000, buildRequest, classify } = {}) {
  if (!keyDestinationConfirmed(key)) return null;
  let rejected = null;
  for (const c of scanPlan(key)) {
    const r = await probe(c, key.secret, { fetchImpl, timeoutMs, buildRequest, classify });
    const found = { check: { method: c.method, url: c.url, auth: c.auth, discovered: true }, from: c.from, status: r.status, state: r.state };
    if (r.state === 'valid') return found;
    if (c.from !== 'your base URL' && c.from.indexOf('provider list') < 0 && r.state === 'invalid' && !rejected) rejected = found;
  }
  return rejected;
}
