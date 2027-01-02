// Key health checks. Each provider defines a cheap authenticated request; the
// HTTP status tells us whether the key is good. Secrets never appear in output.
import { serverDown, stoppedStatus, serverControlled, serverUncensoredStatus, SERVER_ACCOUNT_PROVIDERS, isRunPodAccountKey } from './server-link.js';
import { isUncensored } from '../renderer/uncensored.js';
import { getProvider, isTypeSafeCredential, isOpenWhisprCredential, isDirectNonChatCredential, isManagementCredential, keyDestinationConfirmed, MANAGEMENT_ONLY, vaultOnlyNotice, noCheckNotice } from './providers.js';
import { secretSafeUrl, fetchSameOrigin, REDIRECT_REFUSED } from './net.js';
import { isRetired } from './lifecycle.js';
import { statusLine } from '../renderer/status-line.js';
import { discoverCheck, scanPlan, unscannableReason } from './discover.js';
import { isTokenKey } from '../renderer/token-kind.js';
import { isPodKey } from '../renderer/pod-key.js';

const CHECK_BODY_MAX = 64 * 1024;
async function readCheckBody(res, max = CHECK_BODY_MAX) {
  if (res?.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader(), chunks = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > max) { try { await reader.cancel(); } catch {} throw Object.assign(new Error('The health-check response was too large.'), { code: 'BODY_TOO_LARGE' }); }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const body = await res.text().catch(() => '');
  if (body.length > max) throw Object.assign(new Error('The health-check response was too large.'), { code: 'BODY_TOO_LARGE' });
  return body;
}


export function buildRequest(check, secret) {
  const url = new URL(check.url);
  const headers = { Accept: 'application/json', 'User-Agent': 'InfinityKeys/0.1', ...(check.headers || {}) };
  const auth = check.auth || 'bearer';
  if (auth === 'bearer') headers.Authorization = `Bearer ${secret}`;
  else if (auth === 'basic') headers.Authorization = `Basic ${Buffer.from(`${secret}:`).toString('base64')}`;
  else if (auth.startsWith('header:')) headers[auth.slice(7)] = secret;
  else if (auth.startsWith('query:')) url.searchParams.set(auth.slice(6), secret);
  const init = { method: check.method || 'GET', headers };
  if (check.body !== undefined) { init.body = JSON.stringify(check.body); headers['Content-Type'] = 'application/json'; }
  return { url: url.toString(), init };
}

// Some providers (e.g. Gemini) answer a bad key with HTTP 400 instead of 401.
const BAD_KEY_BODY = /api[ _-]?key[^.]{0,40}(not valid|invalid|incorrect|expired)|invalid[^.]{0,20}(api[ _-]?key|token)|API_KEY_INVALID/i;

export function classify(status, check = {}, body = '') {
  if ((check.validStatuses || []).includes(status)) return 'valid';
  if ((check.invalidStatuses || []).includes(status)) return 'invalid';   // e.g. Vast.ai answers a wrong key with 404
  if (status >= 200 && status < 300) return 'valid';
  if (status === 401 || status === 403) return 'invalid';
  if (status === 400 && BAD_KEY_BODY.test(body)) return 'invalid';
  if (status === 402) return 'no_credits';
  if (status === 429) return 'rate_limited';
  return 'error';
}

const MESSAGES = {
  valid: 'Key works', invalid: 'Rejected by provider (revoked, expired or wrong key)',
  no_credits: 'Key is valid but out of credits', rate_limited: 'Key is valid but currently rate-limited',
  error: 'Provider returned an unexpected response'
};

// Cloudflare has three kinds of credential and a different way to verify each (developers.cloudflare.com, "Token formats"):
// a user token at /user/tokens/verify, an account token only at its own account's address, and the Global API Key only
// together with the owner's email. The wrong address calls a good token invalid, so it is never used for a verdict.
const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const CLOUDFLARE_GLOBAL = 'This is a Global API Key. Cloudflare only accepts it with your account email, so it is not checked. No request was sent.';
const CLOUDFLARE_AT_ACCOUNT = 'Cloudflare did not accept this token at this account. Check the Account ID under Edit; if it is right, the token is revoked, expired or wrong.';
// The prefix says Global API Key under any provider; the older bare-hex shape only means it under a Cloudflare one.
const isGlobalKey = (key) => /^cfk_/.test(key.secret || '') || (['cloudflare', 'cloudflare-api'].includes(key.provider) && /^[0-9a-f]{37,45}$/.test(key.secret || ''));

/** Read Cloudflare's verify reply: { state, message? }. A 200 is only good when the token says it is active. */
function judgeCloudflare(state, body) {
  let reply = null;
  try { reply = JSON.parse(body); } catch { /* not JSON */ }
  if (state === 'valid') {
    const token = reply?.success === false ? null : reply?.result;
    if (token?.status === 'expired') return { state: 'invalid', message: 'Cloudflare says this token has expired.' };
    if (token?.status === 'disabled') return { state: 'invalid', message: 'Cloudflare says this token is disabled.' };
    if (token?.status !== 'active') return { state: 'error' };
    if (Date.parse(token.not_before) > Date.now()) return { state: 'unchecked', message: 'Cloudflare says this token is not active yet. Check again after its start date.' };
    return { state };
  }
  // Cloudflare's own refusals are JSON with success:false. A 401/403 without that came from something in between (firewall, proxy).
  if (state === 'invalid' && reply?.success !== false) return { state: 'error' };
  if (state === 'rate_limited') return { state, message: 'Cloudflare is limiting requests, so the key was not verified. Try again in a few minutes.' };
  return { state };
}

async function checkCloudflare(key, opts) {
  const secret = String(key.secret || '');
  const account = (String(key.baseUrl || '').match(/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/([0-9a-f]{32})(?:\/|$)/i) || [])[1];
  const at = (where) => checkKey({ ...key, check: { method: 'GET', url: `${CLOUDFLARE_API}/${where}/tokens/verify`, auth: 'bearer' } }, { ...opts, judge: judgeCloudflare });
  // A refusal here may only mean the Account ID is wrong. Workers AI keys need that ID to work at all, so they stay "invalid".
  const atAccount = async () => {
    const r = await at(`accounts/${account}`);
    if (r.state !== 'invalid' || r.httpStatus < 300) return r;
    return { ...r, state: key.provider === 'cloudflare' ? 'invalid' : 'error', message: CLOUDFLARE_AT_ACCOUNT };
  };
  const skip = (message) => ({ state: 'unchecked', checkedAt: new Date().toISOString(), httpStatus: null, latencyMs: null, message });
  if (/^cfat_/.test(secret)) return account ? atAccount() : skip('This token belongs to an account. Add the Account ID under Edit to check it. No request was sent.');
  const user = await at('user');
  // A 200 that names the token disabled or expired is final: only a refusal leaves the kind of token open.
  if (user.state !== 'invalid' || user.httpStatus < 300 || /^cfut_/.test(secret)) return user;
  // An older token without a prefix could be either kind.
  return account ? atAccount() : { ...user, state: 'unchecked', message: 'Cloudflare does not know this as a user token. If it belongs to an account, add the Account ID under Edit and check again.' };
}

const destinationUnconfirmed = (checkedAt = new Date().toISOString()) => ({
  state: 'unchecked', checkedAt, httpStatus: null, latencyMs: null, needsDestinationConfirm: true,
  message: 'Not checked: confirm this key’s destination before sending the credential.'
});

/** key = full vault record (with secret). Returns a status object. */
export async function checkKey(key, { fetchImpl = fetch, timeoutMs = 15000, judge = null } = {}) {
  if (isGlobalKey(key)) return { state: 'unchecked', checkedAt: new Date().toISOString(), httpStatus: null, latencyMs: null, message: CLOUDFLARE_GLOBAL };
  // The plain Cloudflare provider ignores custom check addresses; a Workers AI key keeps one you set.
  if (!judge && (key.provider === 'cloudflare-api' || (key.provider === 'cloudflare' && !key.check?.url))) return checkCloudflare(key, { fetchImpl, timeoutMs });
  const checkedAt = new Date().toISOString();
  if (!judge && isManagementCredential(key)) return { state: 'unchecked', checkedAt, httpStatus: null, latencyMs: null, message: MANAGEMENT_ONLY };
  const provider = getProvider(key.provider);
  const notice = vaultOnlyNotice(key.provider);
  if (notice || isOpenWhisprCredential(key)) {
    const message = notice || 'This looks like an OpenWhispr key. Edit it and select OpenWhispr. No request was sent.';
    return { state: 'unchecked', checkedAt, httpStatus: null, latencyMs: null, message };
  }
  // No noCheck flag: a key-less /models would "find" a check that passes any key, so no scan either.
  const noCheck = !key.check?.url && noCheckNotice(key.provider);
  if (noCheck) return { state: 'unchecked', checkedAt, httpStatus: null, latencyMs: null, message: noCheck };
  if (key.provider !== 'typesafe' && isTypeSafeCredential(key)) {
    return { state: 'unchecked', checkedAt, httpStatus: null, latencyMs: null, message: 'This looks like a TypeSafe key. Edit it and select TypeSafe (Jev), then check again. No request was sent.' };
  }
  if (!keyDestinationConfirmed(key, provider)) return destinationUnconfirmed(checkedAt);
  // A self-hosted provider (OmniRoute) runs wherever you put it, so your own base URL beats its default check address.
  const baseCheck = key.baseUrl ? { method: 'GET', url: `${key.baseUrl.replace(/\/$/, '')}/models`, auth: 'bearer' } : null;
  // A RunPod pod's model key belongs to that pod: RunPod's account API would only reject it.
  // The same holds for any server-account provider's instance key (a base URL on a Vast/Thunder/…
  // key is the instance's own address): check there, never at the account console. The account
  // key itself has no base URL, so it still goes to the console check below.
  // Direct TypeSafe keys only go to the bundled authenticated metadata endpoint; ignore old overrides.
  const check = key.provider === 'typesafe' ? provider?.check
    : key.check?.url ? key.check
    : (provider?.selfHosted || isPodKey(key) || (SERVER_ACCOUNT_PROVIDERS.has(key.provider) && !isRunPodAccountKey(key))) && baseCheck ? baseCheck
    : provider?.check ? provider.check
    : baseCheck;
  if (!check) return { state: 'unchecked', checkedAt, httpStatus: null, latencyMs: null, noCheck: true, message: 'No health check defined for this provider. Add a custom check URL to enable it.' };

  let req;
  try { req = buildRequest(check, key.secret); }
  catch { return { state: 'error', checkedAt, httpStatus: null, latencyMs: null, message: 'The health-check URL is not a valid URL.' }; }
  const { url, init } = req;
  const safe = secretSafeUrl(url);
  // Refusing to send the key (e.g. a plain-http instance address) means not checked, not rejected:
  // it must not file a good key under "Keys to swap".
  if (!safe.ok) return { state: 'unchecked', checkedAt, httpStatus: null, latencyMs: null, message: `Not checked: ${safe.reason}.` };
  const t0 = Date.now();
  try {
    const res = await fetchSameOrigin(fetchImpl, url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const latencyMs = Date.now() - t0;
    const body = await readCheckBody(res);
    const verdict = judge ? judge(classify(res.status, check, body), body) : { state: classify(res.status, check, body) };
    const { state } = verdict;
    // The provider body is only used to classify. It is not stored: it often echoes the key and a help URL.
    let message = verdict.message || MESSAGES[state];
    if (state === 'error' && res.status) message = `${message} (HTTP ${res.status})`;
    return { state, checkedAt, httpStatus: res.status, latencyMs, message: statusLine(message) };
  } catch (e) {
    if (e.code === 'BODY_TOO_LARGE') return { state: 'error', checkedAt, httpStatus: null, latencyMs: Date.now() - t0, message: 'The health-check response was too large.' };
    if (e.code === REDIRECT_REFUSED && judge) return { state: 'error', checkedAt, httpStatus: null, latencyMs: Date.now() - t0, message: 'Cloudflare redirected the check to another address (not followed). Try again later.' };
    if (e.code === REDIRECT_REFUSED) return { state: 'error', checkedAt, httpStatus: null, latencyMs: Date.now() - t0, message: 'The check was redirected to another address (not followed). Set the final URL under Edit → Advanced.' };
    const why = (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : (typeof e.cause?.code === 'string' ? e.cause.code : 'network error');
    return { state: 'error', checkedAt, httpStatus: null, latencyMs: Date.now() - t0,
      message: statusLine(`Could not reach provider: ${why.slice(0, 40)}`) };
  }
}

/**
 * Check a key. When it has no health check, scan for one (see discover.js), save what was found on the key and check
 * with it. An automatic scan runs at most once a day per key; pressing Check on that key (force) scans again.
 */
const DAY = 86_400_000;
async function discoverAndCheck(vault, k, { fetchImpl, timeoutMs, force = false } = {}) {
  if (!keyDestinationConfirmed(k, getProvider(k.provider))) return destinationUnconfirmed();
  // A token is not an API key: sending it to a provider's key check only produces a false "invalid" (and shares it with that host).
  if (isTokenKey(k))
    return { state: 'unchecked', checkedAt: new Date().toISOString(), httpStatus: null, latencyMs: null, message: 'This is a token, not an API key, so it is not health-checked. Move it to Tokens.' };
  const status = await checkKey(k, { fetchImpl, timeoutMs });
  // Scan when there is no check at all, or when the only check was a guess from the base URL ("<base>/models") and that path does not exist.
  if (isDirectNonChatCredential(k)) return status;
  const guessed = !k.check?.url && !getProvider(k.provider)?.check;
  const pathMissing = guessed && status.state === 'error' && [404, 405, 410].includes(status.httpStatus);
  if (!status.noCheck && !pathMissing) return status;
  const recent = k.checkScanAt && Date.now() - Date.parse(k.checkScanAt) < DAY;
  if (recent && !force) return { ...status, message: unscannableReason(k) || 'No health check found yet. Press Check to scan again, or add a custom check URL under Edit → Advanced.' };
  const stamp = () => { try { vault.updateKey(k.id, { checkScanAt: new Date().toISOString() }); } catch {} };
  if (!scanPlan(k).length) { stamp(); return { ...status, message: unscannableReason(k) }; }
  const found = await discoverCheck(k, { fetchImpl, timeoutMs, buildRequest, classify });
  stamp();
  if (!found) return { ...status, message: 'Scanned the endpoints this key could belong to and none accepted it. Add a custom check URL under Edit → Advanced.' };
  try { vault.updateKey(k.id, { check: found.check }); } catch {}
  const done = await checkKey({ ...k, check: found.check }, { fetchImpl, timeoutMs });
  return done.state === 'valid' ? { ...done, message: `Key works (health check found: ${found.from})` } : done;
}

export async function checkWithDiscovery(vault, k, opts = {}) {
  // A stopped server cannot answer; probing it would file a good key under "Keys to swap".
  if (serverDown(k)) return stoppedStatus();
  // An uncensored model on your own server is only as reachable as that server, so probing it
  // whenever the server is off would flag a good key as not working. Skip it entirely (like a
  // token); the gateway still uses it while the server is running and skips it when it is not.
  if (isUncensored(k) && serverControlled(k)) return serverUncensoredStatus();
  const { noCheck, ...status } = await discoverAndCheck(vault, k, opts);   // the flag is internal, never stored
  return status;
}

// Which keys are being health-checked right now (any caller: manual, scheduled, new key, MCP). The app shows "Checking…" for these.
const inFlight = new Map();   // key id -> number of checks running
const listeners = new Set();
export const checkingIds = () => [...inFlight.keys()];
export function onCheckingChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function mark(id, on) {
  const n = (inFlight.get(id) || 0) + (on ? 1 : -1);
  if (n > 0) inFlight.set(id, n); else inFlight.delete(id);
  for (const fn of listeners) { try { fn(checkingIds()); } catch {} }
}

/** Check every key in the vault (limited concurrency) and persist results. */
export async function checkAllKeys(vault, { concurrency = 4, fetchImpl, onResult } = {}) {
  // Superseded / revoked keys are skipped: probing a revoked key is pointless, and a superseded
  // one is kept only for the record. "Check" on a single key still works.
  const keys = vault.read().keys.filter(k => !isRetired(k));
  const results = [];
  let i = 0;
  async function worker() {
    while (i < keys.length) {
      const k = keys[i++];
      mark(k.id, true);
      let status = await checkWithDiscovery(vault, k, { fetchImpl }).finally(() => mark(k.id, false));
      if (serverDown(vault.getKey(k.id))) status = stoppedStatus();
      vault.setStatus(k.id, status);
      const r = { id: k.id, name: k.name, provider: k.provider, ...status };
      results.push(r);
      onResult?.(r);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, keys.length) }, worker));
  return results;
}

export async function checkOne(vault, id, opts = {}) {
  const k = vault.read().keys.find(x => x.id === id);
  if (!k) throw new Error('Key not found');
  mark(id, true);
  let status = await checkWithDiscovery(vault, k, { ...opts, force: true }).finally(() => mark(id, false));
  if (serverDown(vault.getKey(id))) status = stoppedStatus();
  vault.setStatus(id, status);
  return { id, name: k.name, provider: k.provider, ...status };
}
