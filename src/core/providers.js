// Provider registry: bundled data/providers.json, optionally refreshed from a
// remote feed URL (cached in ~/.infinitykeys/providers-cache.json).
import { isManagementSecret } from '../renderer/token-kind.js';
import fs from 'node:fs';
import { bundledProvidersFile, providersCacheFile, bundledStorageFile } from './paths.js';

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

function valid(feed) {
  return feed && Array.isArray(feed.providers) && feed.providers.every(p => p && typeof p.id === 'string' && typeof p.name === 'string');
}

// Fields that decide where a secret is sent or how a key is recognised. A remote
// feed may describe providers (name, free tier, signup link) but must never be
// able to redirect a key that is already trusted to a different host.
export const SENSITIVE_FIELDS = ['check', 'openaiBaseUrl', 'anthropic', 'gemini', 'keyPrefixes', 'defaultModel', 'selfHosted', 'baseUrlRequired', 'accountBaseUrl', 'anthropicBaseUrl'];

const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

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

export function loadProviders() {
  const bundled = readJson(bundledProvidersFile()) || { version: '0', providers: [] };
  const cache = readJson(providersCacheFile());
  if (!valid(cache) || compareVersions(cache.version, bundled.version) <= 0) return { ...bundled, origin: 'bundled' };
  // Remote entries win for descriptive fields, but keep bundled entries the feed doesn't mention
  // and never let the feed change where a known provider's keys are sent.
  const byId = new Map(bundled.providers.map(p => [p.id, p]));
  for (const p of cache.providers) { const b = byId.get(p.id); byId.set(p.id, { ...b, ...sanitizeFeedEntry(p, b) }); }
  return { ...cache, providers: [...byId.values()], origin: 'feed' };
}

export function getProvider(id) {
  return loadProviders().providers.find(p => p.id === id) || null;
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
  if (!/^https:\/\//.test(url)) throw new Error('Feed URL must be https');
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Feed returned HTTP ${res.status}`);
  const feed = await res.json();
  if (!valid(feed)) throw new Error('Feed is not a valid providers document');
  fs.writeFileSync(providersCacheFile(), JSON.stringify(feed, null, 2));
  return { updated: true, version: feed.version, count: feed.providers.length };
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
