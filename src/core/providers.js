// Provider registry: bundled data/providers.json, optionally refreshed from a
// remote feed URL (cached in ~/.infinitykeys/providers-cache.json).
import crypto from 'node:crypto';
import { isManagementSecret } from '../renderer/token-kind.js';
import fs from 'node:fs';
import { bundledProvidersFile, providersCacheFile, bundledStorageFile, replaceFile } from './paths.js';
import { fetchSameOrigin } from './net.js';

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

function valid(feed) {
  return feed && typeof feed.version === 'string' && feed.version && Array.isArray(feed.providers) && feed.providers.every(p => p && typeof p.id === 'string' && typeof p.name === 'string');
}

async function readFeedJson(res, max = 2 * 1024 * 1024) {
  if (!res.body?.getReader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > max) throw new Error('Feed is too large');
    return JSON.parse(text);
  }
  const reader = res.body.getReader();
  const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch {} throw new Error('Feed is too large'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Fields that decide where a secret is sent or how a key is recognised. A remote
// feed may describe providers (name, free tier, signup link) but must never be
// able to redirect a key that is already trusted to a different host.
export const SENSITIVE_FIELDS = ['check', 'openaiBaseUrl', 'anthropic', 'gemini', 'keyPrefixes', 'defaultModel', 'selfHosted', 'baseUrlRequired', 'accountBaseUrl', 'anthropicBaseUrl'];

const canonicalJson = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
};

/** Digest of the destination fields a provider entry pins, independent of JSON key order. */
export function destinationPin(entry) {
  const picked = {};
  for (const f of SENSITIVE_FIELDS) if (entry && Object.hasOwn(entry, f)) picked[f] = entry[f];
  return crypto.createHash('sha256').update(canonicalJson(picked)).digest('hex');
}

const isHttps = (u) => {
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch { return false; }
};

/** Compare feed versions like "2026-11-18" or "1.10.2" numerically, part by part. */
export function compareVersions(a, b) {
  const pa = String(a ?? '').split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = String(b ?? '').split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return String(a ?? '').localeCompare(String(b ?? ''));
}

/** Clean one remote feed entry before it is merged over the bundled list. */
export function sanitizeFeedEntry(p, bundledEntry) {
  const out = { ...p };
  if (bundledEntry) {
    for (const f of SENSITIVE_FIELDS) {
      if (f in bundledEntry) out[f] = bundledEntry[f]; else delete out[f];
    }
    if (bundledEntry.id === 'nous') {
      for (const f of ['name', 'free', 'freeTier', 'signupUrl', 'docsUrl']) out[f] = bundledEntry[f];
    }
  } else {
    // New provider from the feed: only allow https endpoints.
    if (out.check && !isHttps(out.check.url)) delete out.check;
    if (out.openaiBaseUrl && !isHttps(out.openaiBaseUrl)) delete out.openaiBaseUrl;
    delete out.anthropic;   // only bundled providers may serve the Anthropic route
    delete out.gemini;      // nor the native Gemini route
    delete out.keyPrefixes; // nor may it claim key shapes: a longer prefix would capture other providers' keys
    delete out.accountBaseUrl; // nor build a key's address from an account ID
    delete out.anthropicBaseUrl; // nor serve DeepSeek Harness natively
  }
  for (const f of ['signupUrl', 'docsUrl']) if (out[f] && !isHttps(out[f])) delete out[f];
  return out;
}

function pinSensitive(entry, trusted) {
  if (!trusted) return entry;
  const out = { ...entry };
  for (const f of SENSITIVE_FIELDS) {
    if (f in trusted) out[f] = trusted[f]; else delete out[f];
  }
  return out;
}

function mergeTrusted(a, b) {
  const byId = new Map();
  for (const p of [...(a || []), ...(b || [])]) if (p?.id && !byId.has(p.id)) byId.set(p.id, p);
  return [...byId.values()];
}

function pinFeedProviders(providers, bundledProviders, previousProviders) {
  const bundledById = new Map((bundledProviders || []).map(p => [p.id, p]));
  const prevById = new Map((previousProviders || []).map(p => [p.id, sanitizeFeedEntry(p, bundledById.get(p.id))]));
  return (providers || []).map(p => {
    const clean = sanitizeFeedEntry(p, bundledById.get(p.id));
    if (bundledById.has(p.id)) return clean;
    return sanitizeFeedEntry(pinSensitive(clean, prevById.get(p.id)), bundledById.get(p.id));
  });
}

function confirmedFeedPins(cache) {
  const pins = cache?.confirmedFeedPins;
  if (!pins || typeof pins !== 'object' || Array.isArray(pins)) return {};
  return Object.fromEntries(Object.entries(pins).filter(([id, digest]) => typeof id === 'string' && typeof digest === 'string'));
}

function withholdUnconfirmed(entry, pins) {
  if (entry?.id && pins[entry.id] === destinationPin(entry)) return entry;
  const pending = {};
  for (const f of SENSITIVE_FIELDS) if (entry && f in entry) pending[f] = entry[f];
  const out = { ...entry, unconfirmed: true, pendingDestination: pending };
  for (const f of SENSITIVE_FIELDS) delete out[f];
  return out;
}

// The list is asked for with every key on screen and every request, so it stays in memory until a file changes.
// It is frozen: everyone gets the same one.
let list = null;   // { stamp, all, byId }
let trustedFeedProviders = null;
let trustedFeedFile = '';
const stampOf = (file) => { try { const s = fs.statSync(file); return `${file}:${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return `${file}:`; } };
function freeze(x) { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } return x; }
function current() {
  const stamp = `${stampOf(bundledProvidersFile())}|${stampOf(providersCacheFile())}`;
  if (list?.stamp !== stamp) {
    const all = freeze(readProviders());
    list = { stamp, all, byId: new Map(all.providers.toReversed().map(p => [p.id, p])) };
  }
  return list;
}

export const loadProviders = () => current().all;

function readProviders() {
  const bundled = readJson(bundledProvidersFile()) || { version: '0', providers: [] };
  const cacheFile = providersCacheFile();
  if (trustedFeedFile !== cacheFile) { trustedFeedProviders = null; trustedFeedFile = cacheFile; }
  const cache = readJson(cacheFile);
  if (!valid(cache) || compareVersions(cache.version, bundled.version) <= 0) return { ...bundled, providers: bundled.providers.map(p => ({ ...p, bundled: true })), origin: 'bundled' };
  // Remote entries win for descriptive fields, but keep bundled entries the feed doesn't mention
  // and never let the feed change where a known provider's keys are sent.
  const byId = new Map(bundled.providers.map(p => [p.id, p]));
  // Non-bundled destinations stay at the first cached values for this process, so a newer
  // feed document cannot silently redirect keys that were already stored against them.
  const pinned = pinFeedProviders(cache.providers, bundled.providers, trustedFeedProviders);
  if (!trustedFeedProviders) trustedFeedProviders = pinned.filter(p => !bundled.providers.some(b => b.id === p.id));
  const pins = confirmedFeedPins(cache);
  const bundledIds = new Set(bundled.providers.map(x => x.id));
  const rawById = new Map((cache.providers || []).map(p => [p?.id, sanitizeFeedEntry(p, null)]));
  for (const p of pinned) {
    const b = byId.get(p.id);
    const isBundled = bundledIds.has(p.id);
    let next = p;
    if (!isBundled) {
      const raw = rawById.get(p.id);
      if (!raw || pins[p.id] !== destinationPin(raw)) {
        // The cache no longer matches the pinned destination: withhold even if the in-memory pin
        // would otherwise restore an older value.
        const base = { ...p };
        for (const f of SENSITIVE_FIELDS) delete base[f];
        if (raw) for (const f of SENSITIVE_FIELDS) if (Object.hasOwn(raw, f)) base[f] = raw[f];
        next = withholdUnconfirmed(base, pins);
      } else next = withholdUnconfirmed(p, pins);
    }
    byId.set(p.id, { ...b, ...next, bundled: isBundled });
  }
  return { ...cache, providers: [...byId.values()].map(p => ({ ...p, bundled: p.bundled === true || bundled.providers.some(b => b.id === p.id) })), origin: 'feed' };
}

export function pendingFeedDestinations() {
  return loadProviders().providers.filter(p => p.unconfirmed).map(p => ({
    id: p.id, name: p.name, openaiBaseUrl: p.pendingDestination?.openaiBaseUrl || null, checkUrl: p.pendingDestination?.check?.url || null,
    pin: destinationPin(p.pendingDestination || {})
  }));
}

export function confirmFeedDestination(id, expectedPin) {
  const cacheFile = providersCacheFile();
  const cache = readJson(cacheFile);
  if (!valid(cache)) throw new Error('No provider feed is loaded.');
  const bundled = readJson(bundledProvidersFile()) || { version: '0', providers: [] };
  if (bundled.providers.some(p => p.id === id)) throw new Error('Bundled providers do not need feed confirmation.');
  const entry = (cache.providers || []).findLast(p => p?.id === id);
  if (!entry) throw new Error('That feed provider is not in the current list.');
  const pin = destinationPin(sanitizeFeedEntry(entry, null));
  if (expectedPin != null && expectedPin !== '' && pin !== expectedPin) {
    throw new Error('That provider destination changed before confirmation. Reload and review it again.');
  }
  const pins = confirmedFeedPins(cache);
  pins[id] = pin;
  const next = { ...cache, confirmedFeedPins: pins };
  delete next.confirmedFeedIds;
  replaceFile(cacheFile, JSON.stringify(next, null, 2));
  list = null;
  return pendingFeedDestinations();
}

export function getProvider(id) {
  return current().byId.get(id) || null;
}

/** True only for a provider deliberately bundled with the app (never "custom" or a feed-only entry). */
export function isBundledTrustedProvider(id) {
  if (!id || id === 'custom') return false;
  const bundled = readJson(bundledProvidersFile()) || { version: '0', providers: [] };
  return Array.isArray(bundled.providers) && bundled.providers.some(p => p?.id === id);
}

/** Whether a saved key's destination is confirmed. New inferred keys are saved false; legacy keys stay compatible. */
export function keyDestinationConfirmed(key, provider = getProvider(key?.provider)) {
  if (!key) return false;
  if (key.destinationConfirmed === true) return true;
  if (key.destinationConfirmed === false) return false;
  if (provider?.unconfirmed && !key.baseUrl) return false;
  return true;
}

export const BAD_STATES = ['invalid', 'no_credits', 'provider_down', 'error'];

/** Where to get a replacement key: per-key override, else the provider's API-key page. */
export function keyPageFor(key) {
  if (key.keyPageUrl) return key.keyPageUrl;
  const p = getProvider(key.provider);
  return p?.signupUrl || null;
}

/**
 * Guess the provider from a pasted secret's prefix (longest prefix wins).
 * A bare "sk-" is NOT enough: many providers (DeepSeek, Moonshot, CometAPI, …) use it, so it never
 * counts as OpenAI. Only OpenAI's own shapes do: sk-proj-, sk-svcacct-, sk-admin-, and the legacy
 * sk-… keys that carry OpenAI's "T3BlbkFJ" marker ("OpenAI" in base64).
 */
export const isTypeSafeSecret = (secret = '') => /^ts_[A-Za-z0-9_-]{16,}$/.test(secret);
export const isTypeSafeCredential = (key) => key?.provider === 'typesafe' || isTypeSafeSecret(key?.secret);

// Known non-chat credentials are never sent through gateway routing, even if mislabeled or given a custom URL.
export const isOpenWhisprSecret = (secret = '') => typeof secret === 'string' && /^(?:owk_live_|ow_wks_live_)[A-Za-z0-9_-]+$/.test(secret);
export const isOpenWhisprCredential = (key) => key?.provider === 'openwhispr' || isOpenWhisprSecret(key?.secret);
// A general Cloudflare token manages an account (DNS, Workers, R2). Chat goes through the separate Workers AI provider.
// A Global API Key (cfk_) opens the whole account and is no bearer token, so it is never sent as one, whatever it was filed under.
export const isDirectNonChatCredential = (key) => isOpenWhisprCredential(key) || isTypeSafeCredential(key) || isManagementCredential(key);
// Keys that manage an account or organization instead of running a model. They can create keys, move money or read
// everyone's usage, so they are stored but never sent with a request. Recognised by the prefixes OpenAI (sk-admin-),
// Anthropic (sk-ant-admin…) and Cloudflare (cfk_) document. Others (xAI, OpenRouter…) look like normal keys: the
// owner marks those under Edit.
export { isManagementSecret };
export const isManagementCredential = (key) => key?.management === true || key?.provider === 'cloudflare-api' || isManagementSecret(key?.secret);
export const MANAGEMENT_ONLY = 'This is a management key. It is stored, but InfinityKeys never uses it for AI requests and does not check it. No request was sent.';
export function vaultOnlyNotice(provider) {
  return provider === 'openwhispr' ? OPENWHISPR_VAULT_ONLY : '';
}
// Nous Portal serves chat (pay-as-you-go), but its /v1/models answers without a key and it has no free
// authenticated endpoint, so a "check" would pass any key or spend credits. Its keys are not probed.
export const NOUS_NO_CHECK = 'Nous Portal has no free way to verify a key, so InfinityKeys does not check it. Its first request through the chain shows whether it works. No request was sent.';
export function noCheckNotice(provider) {
  return provider === 'nous' ? NOUS_NO_CHECK : '';
}
export const OPENWHISPR_VAULT_ONLY = 'OpenWhispr API keys are stored in the vault without automatic verification or chat routing. No request was sent.';

export function detectProvider(secret = '') {
  if (isOpenWhisprSecret(secret)) return 'openwhispr';
  if (isTypeSafeSecret(secret)) return 'typesafe';
  if (/^sk-[A-Za-z0-9_-]*T3BlbkFJ/.test(secret)) return 'openai';
  // OmniRoute's client keys: sk-{16-char machine id}-{6 hex key id}-{8 hex check}.
  if (/^sk-[A-Za-z0-9]{16}-[0-9a-f]{6}-[0-9a-f]{8}$/.test(secret)) return 'omniroute';
  let best = null;
  for (const p of loadProviders().providers) {
    if (p.id === 'typesafe' || p.id === 'openwhispr') continue; // handled explicitly above
    for (const prefix of p.keyPrefixes || []) {
      if (secret.startsWith(prefix) && (!best || prefix.length > best.len)) best = { id: p.id, len: prefix.length };
    }
  }
  return best ? best.id : null;
}

export async function updateProvidersFromFeed(url, { fetchImpl = fetch } = {}) {
  if (!url) return { updated: false, reason: 'No feed URL configured' };
  if (!isHttps(url)) throw new Error('Feed URL must be https');
  const res = await fetchSameOrigin(fetchImpl, url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Feed returned HTTP ${res.status}`);
  const feed = await readFeedJson(res);
  if (!valid(feed)) throw new Error('Feed is not a valid providers document');
  const bundled = readJson(bundledProvidersFile()) || { version: '0', providers: [] };
  const previous = readJson(providersCacheFile());
  const remembered = mergeTrusted(trustedFeedProviders, valid(previous) ? previous.providers : []);
  const pinnedProviders = pinFeedProviders(feed.providers, bundled.providers, remembered);
  const present = new Set(pinnedProviders.map(p => p.id));
  const bundledIds = new Set(bundled.providers.map(p => p.id));
  // Keep previously trusted non-bundled destinations even if a later feed omits them,
  // so drop-then-readd cannot install a new credential endpoint.
  const kept = remembered.filter(p => p?.id && !bundledIds.has(p.id) && !present.has(p.id))
    .map(p => sanitizeFeedEntry(p, null));
  const merged = [...pinnedProviders, ...kept];
  const keptIds = new Set(merged.map(p => p.id));
  const prevPins = confirmedFeedPins(previous);
  const pins = Object.fromEntries(Object.entries(prevPins).filter(([id]) => keptIds.has(id)));
  const pinned = { ...feed, providers: merged, confirmedFeedPins: pins };
  delete pinned.confirmedFeedIds;
  trustedFeedProviders = pinned.providers.filter(p => !bundledIds.has(p.id));
  replaceFile(providersCacheFile(), JSON.stringify(pinned, null, 2));
  list = null;
  return { updated: true, version: pinned.version, count: pinned.providers.length };
}

/** Free cloud storage directory (bundled data/storage.json). Only https links survive, so the list can only ever open a web page. */
export function loadStorage() {
  const j = readJson(bundledStorageFile()) || { version: '0', storage: [] };
  const https = (u) => (u && isHttps(u) ? u : '');
  const storage = (Array.isArray(j.storage) ? j.storage : []).filter(s => s && typeof s.id === 'string' && typeof s.name === 'string')
    .map(s => ({ id: s.id, name: s.name, kind: s.kind === 'drive' ? 'drive' : 'object', s3: !!s.s3, cloudId: s.cloudId || '',
      free: String(s.free || ''), signupUrl: https(s.signupUrl), keysUrl: https(s.keysUrl) }));
  return { version: j.version, note: j.note || '', storage };
}
