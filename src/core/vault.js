// Encrypted key vault shared by the desktop app, MCP server and CLI.
// Every mutation is read-modify-write under a lockfile with an atomic rename,
// so separate processes can safely share one vault file.
import { classifyKey, isTokenKey } from '../renderer/token-kind.js';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { vaultFile, lockFile, replaceFile } from './paths.js';
import { getDataKey, encrypt, decrypt } from './crypto.js';
import { keyPageFor, getProvider, isDirectNonChatCredential, isManagementCredential, isManagementSecret, vaultOnlyNotice } from './providers.js';
import { newCredential, normalizeCredential, publicCredential, CLOUD_FIELDS } from './cloud.js';
import { isFree } from './pricing.js';
import { newOAuthToken, normalizeOAuth, publicOAuth, OAUTH_FIELDS } from './oauth.js';
import { LIFECYCLES, ENVIRONMENT_SUGGESTIONS, isRetired, regLabel } from './lifecycle.js';
import { statusLine } from '../renderer/status-line.js';
import { TIER_IDS } from './tiers.js';
import { emptyRemote } from './remote-connections.js';

export const STATES = ['valid', 'invalid', 'rate_limited', 'no_credits', 'provider_down', 'error', 'unchecked'];

// The filing categories a hand-set Category can take in the Add/Edit form ('' = Automatic: the
// renderer's heuristics decide). Labels live in src/renderer/vault-categories.js; tests pin the two lists together.
export const FILEABLE_CATEGORIES = ['providers', 'regular', 'uncensored', 'scrapers', 'secrets', 'ssh'];
const DESTINATION_SOURCES = ['user', 'bundled', 'inferred'];
export const WRITE_ACTIONS = ['add_key', 'import_keys', 'set_chain', 'create_scoped_key', 'revoke_scoped_key', 'scan_folders', 'set_rotation', 'set_combo', 'change_cache'];
const MAX_WRITE_GRANT_MS = 90 * 86_400_000;

// ---- key register fields (lifecycle, purpose, environment, issued date) ----------------------
export { LIFECYCLES, ENVIRONMENT_SUGGESTIONS, isRetired, regLabel };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** The expiry of a saved key. A date alone becomes noon of that day here, as the app saves it: midnight UTC is still the day before in the Americas. */
const expiry = (v) => (!v ? null : DAY_RE.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(`${v}T12:00:00`).toISOString() : v);
function cleanDay(v, field) {
  if (v === null || v === '' || v === undefined) return null;
  const s = String(v).slice(0, 10);
  if (!DAY_RE.test(s) || Number.isNaN(Date.parse(s))) throw new Error(`${field} must be a date (YYYY-MM-DD)`);
  return s;
}
const cleanText = (v, max) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
function nextRegNo(d) {
  const max = Math.max(Number(d.registerSeq) || 0, ...d.keys.map(k => Number(k.regNo) || 0));
  d.registerSeq = max + 1;
  return d.registerSeq;
}

export function newUniversalKey() {
  return 'ik-' + crypto.randomBytes(24).toString('base64url');
}

// ---- the three universal keys -------------------------------------------------------------
// Key 1 is settings.universalKey with data.chain. Keys 2 and 3 live in data.universals: [{ slot, name, key, chain }].
export const UNIVERSAL_SLOTS = [1, 2, 3];

/** The object whose .chain belongs to this universal key. */
export function chainHolder(d, slot = 1) {
  const n = Number(slot);
  if (!UNIVERSAL_SLOTS.includes(n)) throw new Error('Pick universal key 1, 2 or 3.');
  if (n === 1) return d;
  const u = (d.universals || []).find(x => x.slot === n);
  if (!u) throw new Error(`Universal key ${n} is not set up yet. Reopen InfinityKeys and try again.`);
  return u;
}
const allChains = (d) => [d, ...(d.universals || [])];
const dropFromChains = (d, keyId) => { for (const h of allChains(d)) h.chain = (h.chain || []).filter(c => c.keyId !== keyId); };

/** Every universal key's secret, so it can be recognised and kept from leaving. */
export const universalSecrets = (d) => [d.settings?.universalKey, ...(d.universals || []).map(u => u.key)].filter(Boolean);
/** Every secret in this vault with a label, for the guardrails: none of them may leave inside a message. */
export const vaultSecrets = (d) => {
  const found = [];
  const add = (value, label) => { if (typeof value === 'string' && value) found.push({ value, label }); };
  for (const k of d.keys || []) {
    add(k.secret, k.provider);
    for (const h of k.history || []) add(h.secret, k.provider);
  }
  for (const c of d.credentials || []) for (const f of CLOUD_FIELDS) if (f.secret || f.partial) add(c.fields?.[f.id], f.label || 'Cloud');
  for (const t of d.oauthTokens || []) for (const f of OAUTH_FIELDS) if (f.secret || f.partial) add(t.fields?.[f.id], f.label || 'OAuth');
  for (const value of universalSecrets(d)) add(value, 'InfinityKeys');
  add(d.settings?.network?.accessKey, 'InfinityKeys');
  for (const a of d.chatgptPlan?.accounts || []) {
    add(a.accessToken, 'ChatGPT');
    add(a.refreshToken, 'ChatGPT');
    add(a.idToken, 'ChatGPT');
  }
  add(d.settings?.alerts?.webhookUrl, 'Webhook');
  add(d.settings?.composioApiKey, 'Composio');
  add(d.remote?.privateKey, 'InfinityKeys');
  const seen = new Set();
  return found.filter(({ value }) => !seen.has(value) && seen.add(value));
};

/** Usage-report names for the universal keys, by the agent id the gateway records. */
export const universalNames = (d) => ({ master: d.settings?.universalName || 'Universal key', ...Object.fromEntries((d.universals || []).map(u => [`universal-${u.slot}`, u.name || `Universal key ${u.slot}`])) });

/** Make keys 2 and 3 if they are missing. True when something was added. */
function fillUniversals(d) {
  if (!Array.isArray(d.universals)) d.universals = [];
  const missing = UNIVERSAL_SLOTS.filter(n => n > 1 && !d.universals.some(u => u.slot === n));
  for (const slot of missing) d.universals.push({ slot, name: '', key: newUniversalKey(), chain: [] });
  d.universals.sort((a, b) => a.slot - b.slot);
  return missing.length > 0;
}

function defaults() {
  return {
    version: 1,
    keys: [],
    chain: [],          // [{ keyId, model }] — order = fallback order
    reports: [],        // Claude Code monitor reports
    scopedKeys: [],     // per-agent ik- keys (only a SHA-256 hash of each is stored)
    writeGrants: [],    // scoped, revocable, expiring authorization for one MCP agent + one write action
    honeyTokens: [],    // canary ik- keys planted where a leak would surface (hash-only, never served)
    credentials: [],    // cloud / storage credentials (multi-field; never in the LLM chain)
    oauthTokens: [],    // OAuth access/refresh tokens kept for the owner (never in the LLM chain, never sent anywhere)
    chatgptPlan: { hostId: '', activeId: '', accounts: [] },   // ChatGPT sign-ins for Agent Workspace (chatgpt-accounts.js); never in a backup
    remote: emptyRemote(),   // relay connections and this profile's signing key (remote-connections.js); never in a backup
    settings: {
      universalKey: newUniversalKey(),
      gatewayPort: Number(process.env.INFINITYKEYS_GATEWAY_PORT) || 8790,   // env: first-run default for a second install
      checkIntervalMin: 60,
      monitorIntervalMin: 0,
      allowAgentSecretRead: false,
      agentWriteAccess: 'ask',
      providersFeedUrl: '',
      autoUpdate: false,         // off until builds are Developer ID signed and notarized
      updateNotices: true,       // say when a newer release is out (public GitHub release metadata, at most daily)
      caps: { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: 'fallback', perKey: {} },
      cache: { enabled: false, ttlSeconds: 3600, maxMb: 50 },
      guardrails: { secrets: 'block', pii: 'redact', injection: 'log' },   // gateway request checks: off / log / redact / block (guardrails.js)
      routes: {},                // alias -> [{ provider, model, keyId? }]; empty = automatic except opt-in aliases
      combos: [],                // [{ name, strategy, targets: [{ keyId, model, weight }] }]; see combos.js
      pricingOverrides: {},      // model prefix -> { in, out } USD per 1M tokens
      reminderLeadDays: 7,
      gateway: { spreadLoad: false },                         // order healthy keys by rate-limit room left; optional first-byte waits (s): firstByteStreamSec, firstBytePlainSec, localFirstByteSec
      appearance: { theme: 'system', fontSize: 'm', effects: true, radius: 'normal' },
      monitor: { agent: 'universal', model: '' },     // monitor agent: universal / key:<id> / cli:<claude|codex|hermes|grok>
      zaiMcpKeyId: '',                                  // Z.ai provider key used by the local Z.ai MCP bridge
      network: { enabled: false, hosts: [], accessKey: '' },  // opt-in LAN / Tailscale access
      security: { autoLockMin: 0, touchId: false, clipboardClearSec: 30 }, // idle lock, Touch ID, secret clipboard TTL
      clipboardWatch: false,                                  // opt-in: offer to save copied API keys
      alerts: { webhookUrl: '' }                              // optional Discord/Telegram/generic POST; empty = off
    }
  };
}

export function emptyVault() { return defaults(); }

export const SECRET_ACCESS_MODES = ['off', 'ask', 'on'];
export const WRITE_ACCESS_MODES = ['ask', 'on'];

/** get_secret mode. Legacy vaults used allowAgentSecretRead (true = on); the default is 'ask'. */
export function secretAccessMode(settings = {}) {
  if (SECRET_ACCESS_MODES.includes(settings.secretAccess)) return settings.secretAccess;
  return settings.allowAgentSecretRead === true ? 'on' : 'ask';
}

/** Agent write approval. Independent of raw-secret access. Default is ask. */
export function agentWriteAccessMode(settings = {}) {
  return WRITE_ACCESS_MODES.includes(settings.agentWriteAccess) ? settings.agentWriteAccess : 'ask';
}

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

export function maskSecret(secret = '') {
  if (secret.length <= 12) return '•'.repeat(Math.max(4, secret.length));
  return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}

function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

/**
 * Is the process that wrote this lockfile gone? Only then may another process take the lock over.
 * After a crash its number can belong to another program: a lock from before the computer last started is gone for
 * sure, and `thorough` also asks the system (a few ms) whether that program started after the lock was written.
 */
export function lockIsStale(lf, { isAlive = pidAlive, now = Date.now(), thorough = false } = {}) {
  let text = ''; let st;
  try { st = fs.statSync(lf); text = fs.readFileSync(lf, 'utf8').trim(); } catch { return false; }
  const pid = Number(text);
  if (Number.isInteger(pid) && pid > 0) {
    if (!isAlive(pid) || st.mtimeMs < now - os.uptime() * 1000 - 60_000) return true;
    const ran = thorough ? runningFor(pid) : null;
    return ran !== null && now - ran > st.mtimeMs + 5000;
  }
  return now - st.mtimeMs > 5000;   // lockfile from an older version (no pid inside): age-based, as before
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** How long a program has been running, in ms; null when that can't be told (Windows). */
function runningFor(pid) {
  if (process.platform === 'win32') return null;
  try {
    const text = execFileSync('ps', ['-o', 'etime=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim();
    const [, d = 0, h = 0, m, s] = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(text).map(x => x ?? 0);
    return (d * 86400 + h * 3600 + m * 60 + Number(s)) * 1000;
  } catch { return null; }
}
/** Remove a dead lock. One process at a time, and it looks again first: another one may have taken the lock in the meantime. */
function clearStaleLock(lf, opts) {
  const turn = `${lf}.takeover`;
  try { if (Date.now() - fs.statSync(turn).mtimeMs > 5000) fs.rmSync(turn, { force: true }); } catch {}   // left by a crash
  let fd;
  try { fd = fs.openSync(turn, 'wx'); } catch { return; }
  try { if (lockIsStale(lf, opts)) fs.rmSync(lf, { force: true }); } finally { fs.closeSync(fd); fs.rmSync(turn, { force: true }); }
}

// Settings objects merged one level deep by updateSettings (a partial patch keeps the other fields).
// routes, combos and pricingOverrides are replaced whole on purpose (removing an alias or price must stick).
export const NESTED_SETTINGS = ['caps', 'cache', 'guardrails', 'gateway', 'appearance', 'monitor', 'network', 'security', 'alerts'];
export function mergeSettings(cur, patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (NESTED_SETTINGS.includes(k) && v && typeof v === 'object' && !Array.isArray(v) && cur[k] && typeof cur[k] === 'object') cur[k] = { ...cur[k], ...v };
    else cur[k] = v;
  }
  return cur;
}

function withLock(fn) {
  const lf = lockFile();
  const start = Date.now(); let look = start + 1000;
  let fd;
  for (;;) {
    try { fd = fs.openSync(lf, 'wx'); fs.writeSync(fd, String(process.pid)); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const thorough = Date.now() >= look; if (thorough) look = Date.now() + 1000;   // saves take milliseconds: after a second, look closer
      try { if (lockIsStale(lf, { thorough })) clearStaleLock(lf, { thorough }); } catch {}
      if (Date.now() - start > 8000) throw new Error('Timed out waiting for vault lock');
      sleepSync(25);
    }
  }
  try { return fn(); } finally { fs.closeSync(fd); fs.rmSync(lf, { force: true }); }
}

export class Vault {
  read() {
    const file = vaultFile();
    if (!fs.existsSync(file)) return defaults();
    const key = getDataKey({ allowCreate: false });
    const data = JSON.parse(decrypt(fs.readFileSync(file, 'utf8'), key));
    const d = defaults();
    const settings = { ...d.settings, ...data.settings };
    for (const k of NESTED_SETTINGS) if (d.settings[k] && data.settings?.[k] && typeof data.settings[k] === 'object') settings[k] = { ...d.settings[k], ...data.settings[k] };
    const out = { ...d, ...data, settings, scopedKeys: data.scopedKeys || [], writeGrants: data.writeGrants || [], honeyTokens: data.honeyTokens || [], credentials: data.credentials || [], oauthTokens: data.oauthTokens || [] };
    // Neither a token nor a management key is ever part of the fallback chain, even one chained before it was recognised: nothing reading the vault sees it there, and the next write drops it.
    const tokenIds = new Set((out.keys || []).filter(k => isTokenKey(k) || isManagementCredential(k)).map(k => k.id));
    if (tokenIds.size) for (const h of allChains(out)) h.chain = (h.chain || []).filter(c => !tokenIds.has(c.keyId));
    return out;
  }

  write(data) {
    const file = vaultFile();
    const key = getDataKey({ allowCreate: !fs.existsSync(file) });
    replaceFile(file, encrypt(JSON.stringify(data), key));
  }

  mutate(fn) {
    return withLock(() => {
      const data = this.read();
      const result = fn(data);
      fillUniversals(data);
      this.write(data);
      return result;
    });
  }

  init() { if (!fs.existsSync(vaultFile())) this.mutate(d => { d.settings.appearance.theme = 'steel'; }); return this; }

  // ---- keys ---------------------------------------------------------------
  static publicKey(k, chain = []) {
    const { secret, history, ...rest } = k;
    const pos = chain.findIndex(c => c.keyId === k.id);
    const status = rest.status ? { ...rest.status, message: statusLine(rest.status.message) } : rest.status;
    const pub = { ...rest, status, masked: maskSecret(secret), inChain: pos >= 0, chainPosition: pos >= 0 ? pos + 1 : null, keyPage: keyPageFor(k) };
    const tok = classifyKey(k);
    if (isManagementCredential(k)) pub.managementKey = isManagementSecret(secret) || k.provider === 'cloudflare-api' ? 'detected' : 'marked';
    if (tok) pub.token = { kind: tok.kind, provider: tok.provider };   // looks like a token, not an API key
    // History goes out masked only — raw earlier secrets never leave the vault process.
    if (history?.length) pub.history = history.map(h => ({ at: h.at, masked: maskSecret(h.secret) }));
    return pub;
  }

  listKeys(d = this.read()) {
    return d.keys.map(k => Vault.publicKey(k, d.chain));
  }

  getKey(idOrName) {
    const d = this.read();
    return d.keys.find(k => k.id === idOrName) || d.keys.find(k => k.name.toLowerCase() === String(idOrName).toLowerCase()) || null;
  }

  /** Every key a person may mean: by long id, by number (K-002) or by name. Names don't have to be unique. */
  matchKeys(ref) {
    const want = String(ref ?? '').trim().toLowerCase(); const keys = this.read().keys;
    const byId = keys.filter(k => String(k.id).toLowerCase() === want);
    const number = Number(/^k-(\d+)$/.exec(want)?.[1]) || 0;
    return byId.length || !want ? byId : keys.filter(k => k.name.toLowerCase() === want || (number && k.regNo === number));
  }

  addKey({ name, provider = 'custom', secret, tags = [], notes = '', baseUrl = '', check = null, keyPageUrl = '', expiresAt = null, rotateEveryDays = 0,
    purpose = '', environment = '', issuedAt = null, lifecycle = 'active', isApiKey = false, category = '', management = false,
    destinationConfirmed, destinationSource = '' }) {
    if (!secret || typeof secret !== 'string') throw new Error('secret is required');
    if (!LIFECYCLES.includes(lifecycle)) throw new Error(`Status must be one of: ${LIFECYCLES.join(', ')}`);
    if (!FILEABLE_CATEGORIES.includes(category)) category = '';   // '' = Automatic: the renderer's heuristics file the key
    secret = secret.trim();
    const notice = vaultOnlyNotice(provider);
    if (notice) { baseUrl = ''; check = null; }
    const now = new Date().toISOString();
    const key = {
      id: crypto.randomUUID(), name: (name || provider).trim(), provider, secret,
      tags, notes: String(notes ?? '').slice(0, 2000), baseUrl, check, keyPageUrl, expiresAt: expiry(expiresAt), rotateEveryDays: Number(rotateEveryDays) || 0,
      purpose: cleanText(purpose, 200), environment: cleanText(environment, 40), issuedAt: cleanDay(issuedAt, 'Issued date'),
      lifecycle, lifecycleAt: lifecycle === 'active' ? null : now, replacedBy: null,
      category,   // a filing set by hand; '' = Automatic
      createdAt: now, updatedAt: now, rotatedAt: now,
      ...(isApiKey ? { isApiKey: true } : {}),   // the user said it is an API key: never treat it as a token
      ...(management === true ? { management: true } : {}),   // marked by hand: stored, never used for requests
      ...(typeof destinationConfirmed === 'boolean' ? { destinationConfirmed } : {}),
      ...(DESTINATION_SOURCES.includes(destinationSource) ? { destinationSource } : {}),
      status: { state: 'unchecked', checkedAt: null, httpStatus: null, message: notice || 'Not checked yet', latencyMs: null }
    };
    return this.mutate(d => {
      if (d.keys.some(k => k.secret === secret)) throw new Error('That key is already in the vault');
      key.regNo = nextRegNo(d);
      d.keys.push(key);
      return Vault.publicKey(key, d.chain);
    });
  }

  updateKey(id, patch) {
    const allowed = ['name', 'provider', 'secret', 'tags', 'notes', 'baseUrl', 'check', 'checkScanAt', 'keyPageUrl', 'expiresAt', 'rotateEveryDays', 'category', 'destinationConfirmed', 'destinationSource'];
    if (patch.management !== undefined) patch = { ...patch, management: patch.management === true };
    return this.mutate(d => {
      const k = d.keys.find(x => x.id === id);
      if (!k) throw new Error('Key not found');
      // Archive the previous secret before anything overwrites it (newest last, capped). The vault
      // file is AES-encrypted at rest, so history entries get the same protection as the key itself.
      if (patch.secret !== undefined && patch.secret !== k.secret) {
        const prev = k.history || (k.history = []);
        prev.push({ secret: k.secret, at: new Date().toISOString() });
        if (prev.length > 20) k.history = prev.slice(-20);
      }
      const switchingToVaultOnly = !!vaultOnlyNotice(patch.provider) && k.provider !== patch.provider;
      const switchingToTypeSafe = patch.provider === 'typesafe' && k.provider !== 'typesafe';
      for (const f of allowed) if (patch[f] !== undefined) {
        if (f === 'destinationConfirmed') {
          if (typeof patch[f] === 'boolean') k[f] = patch[f];
          else if (patch[f] === null) delete k[f];
        } else if (f === 'destinationSource') {
          if (DESTINATION_SOURCES.includes(patch[f])) k[f] = patch[f];
          else if (patch[f] === null || patch[f] === '') delete k[f];
        } else k[f] = f === 'notes' ? String(patch[f] ?? '').slice(0, 2000) : f === 'category' ? (FILEABLE_CATEGORIES.includes(patch[f]) ? patch[f] : '') : patch[f];
      }
      if (k.provider === 'typesafe') {
        // Forget stale provider overrides, especially from a key previously filed as OpenRouter.
        k.baseUrl = ''; k.check = null; k.checkScanAt = null;
        if (switchingToTypeSafe) {
          k.keyPageUrl = '';
          k.status = { state: 'unchecked', checkedAt: null, httpStatus: null, message: 'Provider changed; check again', latencyMs: null };
        }
      }
      const notice = vaultOnlyNotice(k.provider);
      if (notice) {
        k.baseUrl = ''; k.check = null; k.checkScanAt = null;
        if (switchingToVaultOnly) k.keyPageUrl = '';
        k.status = { state: 'unchecked', checkedAt: null, httpStatus: null, message: notice, latencyMs: null };
      }
      if (patch.management === true) k.management = true; else if (patch.management === false) delete k.management;
      if (isDirectNonChatCredential(k)) dropFromChains(d, k.id);
      if (patch.rotateEveryDays !== undefined) k.rotateEveryDays = Math.max(0, Number(patch.rotateEveryDays) || 0);
      if (patch.expiresAt !== undefined) k.expiresAt = expiry(patch.expiresAt);
      // register fields
      if (patch.purpose !== undefined) k.purpose = cleanText(patch.purpose, 200);
      if (patch.environment !== undefined) k.environment = cleanText(patch.environment, 40);
      if (patch.issuedAt !== undefined) k.issuedAt = cleanDay(patch.issuedAt, 'Issued date');
      if (patch.replacedBy !== undefined) {
        const r = patch.replacedBy ? String(patch.replacedBy) : null;
        if (r && (r === k.id || !d.keys.some(x => x.id === r))) throw new Error('"Replaced by" must be another saved key');
        k.replacedBy = r;
      }
      if (patch.lifecycle !== undefined && patch.lifecycle !== (k.lifecycle || 'active')) {
        if (!LIFECYCLES.includes(patch.lifecycle)) throw new Error(`Status must be one of: ${LIFECYCLES.join(', ')}`);
        k.lifecycle = patch.lifecycle;
        k.lifecycleAt = new Date().toISOString();
        // A retired key leaves the fallback chain so the gateway can never pick it.
        if (isRetired(k)) dropFromChains(d, k.id);
        else k.replacedBy = null;
      }
      if (patch.secret !== undefined) {
        k.status = { state: 'unchecked', checkedAt: null, httpStatus: null, message: 'Secret changed', latencyMs: null };
        k.rotatedAt = new Date().toISOString();
      }
      if (patch.markRotated) k.rotatedAt = new Date().toISOString();
      if (!k.regNo) k.regNo = nextRegNo(d);
      k.updatedAt = new Date().toISOString();
      return Vault.publicKey(k, d.chain);
    });
  }

  /** The person confirmed where this key is sent, so checks and routing may use it. */
  confirmKeyDestination(id) {
    return this.mutate(d => {
      const k = d.keys.find(x => x.id === id);
      if (!k) throw new Error('Key not found');
      k.destinationConfirmed = true;
      k.destinationSource = 'user';
      k.updatedAt = new Date().toISOString();
      return Vault.publicKey(k, d.chain);
    });
  }

  /** Masked earlier secrets for one key, newest first. Raw secrets never leave the vault process. */
  keyHistory(id) {
    const k = this.read().keys.find(x => x.id === id);
    if (!k) throw new Error('Key not found');
    return (k.history || []).map(h => ({ at: h.at, masked: maskSecret(h.secret) })).reverse();
  }

  /** Forget a key's earlier secrets (an old one may still work at the provider). */
  clearKeyHistory(id) {
    return this.mutate(d => {
      const k = d.keys.find(x => x.id === id);
      if (!k) throw new Error('Key not found');
      const removed = k.history?.length || 0;
      delete k.history;
      return removed;
    });
  }

  /** Put an earlier secret back. The current secret is archived first, so restore is itself reversible. */
  restoreKeyVersion(id, at) {
    return this.mutate(d => {
      const k = d.keys.find(x => x.id === id);
      if (!k) throw new Error('Key not found');
      const entry = (k.history || []).find(h => h.at === at);
      if (!entry) throw new Error('That version is no longer in the history');
      if (entry.secret === k.secret) throw new Error('That version is already the current secret');
      const now = new Date().toISOString();
      const prev = k.history || (k.history = []);
      prev.push({ secret: k.secret, at: now });
      if (prev.length > 20) k.history = prev.slice(-20);
      k.secret = entry.secret;
      k.status = { state: 'unchecked', checkedAt: null, httpStatus: null, message: 'Secret restored from history', latencyMs: null };
      k.rotatedAt = now;
      k.updatedAt = now;
      return Vault.publicKey(k, d.chain);
    });
  }

  /** Give every key a stable register number (K-001…) in the order they were added. Idempotent. */
  assignRegisterNumbers() {
    const d = this.read();
    if (d.keys.every(k => k.regNo)) return 0;
    return this.mutate(dd => {
      let n = 0;
      for (const k of [...dd.keys].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
        if (!k.regNo) { k.regNo = nextRegNo(dd); n++; }
      }
      return n;
    });
  }

  removeKey(id) {
    return this.mutate(d => {
      const before = d.keys.length;
      // Deleting either key would leave a server billing with nothing watching it.
      const key = d.keys.find(k => k.id === id);
      if (key?.server) throw new Error(`${key.name} is linked to a server. Unlink it first (unlinking does not stop the server).`);
      const user = d.keys.find(k => k.server?.accountKeyId === id);
      if (key && user) throw new Error(`${key.name} is the account key for ${user.name}'s server. Unlink that server first.`);
      d.keys = d.keys.filter(k => k.id !== id);
      dropFromChains(d, id);
      return before !== d.keys.length;
    });
  }

  setStatus(id, status) {
    return this.mutate(d => {
      const k = d.keys.find(x => x.id === id);
      if (k) k.status = { ...k.status, ...status };
      return !!k;
    });
  }

  // ---- server link (start / stop a rented GPU server) ----------------------
  /** Link or unlink (null). Validate with cleanServerLink first; updateKey never writes this. */
  setServer(id, link) {
    return this.mutate(d => {
      const k = d.keys.find(x => x.id === id);
      if (!k) throw new Error('Key not found');
      if (link) k.server = { ...link }; else delete k.server;
      return Vault.publicKey(k, d.chain);
    });
  }

  /** Change part of an existing link. false when the key is not linked (any more). */
  patchServer(id, patch) {
    return this.mutate(d => {
      const k = d.keys.find(x => x.id === id);
      if (!k?.server) return false;
      k.server = { ...k.server, ...patch };
      return true;
    });
  }

  // ---- fallback chain -----------------------------------------------------
  getChain(d = this.read(), slot = 1) {
    const byId = new Map(d.keys.map(k => [k.id, k]));
    return chainHolder(d, slot).chain.map(c => {
      const k = byId.get(c.keyId);
      return k ? { ...c, name: k.name, provider: k.provider, state: k.status.state, notes: k.notes || '' } : null;
    }).filter(Boolean);
  }

  /**
   * Replace the chain. Entries must point at saved keys: an unknown id throws, except for
   * stale entries already in the chain (their key was deleted), which are dropped. Duplicates
   * keep their first position.
   * `check`, if given, sees the saved chain under the same lock and can throw to stop the change.
   */
  setChain(chain, slot = 1, check = null) {
    return this.mutate(d => {
      const h = chainHolder(d, slot);
      check?.(h.chain);
      const ids = new Set(d.keys.map(k => k.id));
      const stale = new Set(h.chain.map(c => c.keyId).filter(id => !ids.has(id)));
      const seen = new Set(); const next = [];
      for (const c of chain || []) {
        const id = String(c?.keyId || '');
        if (!ids.has(id)) { if (stale.has(id)) continue; throw new Error(`Unknown key id "${id}". Pick a saved key.`); }
        const k = d.keys.find(x => x.id === id);
        if (isRetired(k)) throw new Error(`"${k.name}" is ${k.lifecycle}, so it can't be in the chain. Set its status back to active first.`);
        if (isTokenKey(k) || isDirectNonChatCredential(k)) continue;   // neither can serve chat completions
        if (seen.has(id)) continue;
        seen.add(id); next.push({ keyId: id, model: String(c.model || '').trim() });
      }
      h.chain = next;
      return h.chain;
    });
  }

  /** Can this key serve the fallback chain? (its provider has an OpenAI base URL, or the key has its own) */
  static chainable(k) { return !isTokenKey(k) && !isDirectNonChatCredential(k) && !!(k?.baseUrl || getProvider(k?.provider)?.openaiBaseUrl); }

  /**
   * Chain picker data: only providers that have at least one saved chainable key, grouped by
   * provider, with each key's name, masked secret, health and chain position. No secrets.
   */
  chainOptions(slot = 1, d = this.read()) {
    const { chain } = chainHolder(d, slot);
    const pos = new Map(chain.map((c, i) => [c.keyId, i + 1]));
    const chosen = new Map(chain.map(c => [c.keyId, c.model]));
    const groups = new Map();
    for (const k of d.keys) {
      if (!Vault.chainable(k) || isRetired(k)) continue;
      const p = getProvider(k.provider);
      if (!groups.has(k.provider)) groups.set(k.provider, { provider: k.provider, providerName: p?.name || k.provider, free: !!p?.free, keys: [] });
      const model = chosen.get(k.id) || p?.defaultModel || '';
      const free = model ? isFree(k.provider, model, d.settings.pricingOverrides) : !!p?.free;
      groups.get(k.provider).keys.push({ model, free, id: k.id, name: k.name, masked: maskSecret(k.secret), state: k.status?.state || 'unchecked',
        notes: k.notes || '', inChain: pos.has(k.id), chainPosition: pos.get(k.id) || null });
    }
    return [...groups.values()].sort((a, b) => a.providerName.localeCompare(b.providerName));
  }

  /** Append saved chainable keys (ids) to the end of the chain, skipping ones already in it. */
  addToChain(keyIds = [], model = '', slot = 1) {
    return this.mutate(d => {
      const h = chainHolder(d, slot);
      const have = new Set(h.chain.map(c => c.keyId));
      for (const id of keyIds) {
        const k = d.keys.find(x => x.id === id);
        if (!k) throw new Error(`Unknown key id "${id}". Pick a saved key.`);
        if (isTokenKey(k)) throw new Error(`"${k.name}" is a token, not an API key, so it can't be in the chain. Move it to Tokens.`);
        if (isManagementCredential(k)) throw new Error(`"${k.name}" is a management key. It is stored, but never used for AI requests, so it can't be in the chain.`);
        if (!Vault.chainable(k)) throw new Error(`"${k.name}" is not a chain-ready key (its provider has no chat /v1 endpoint), so it can't be in the chain.`);
        if (isRetired(k)) throw new Error(`"${k.name}" is ${k.lifecycle}, so it can't be in the chain. Set its status back to active first.`);
        if (have.has(id)) continue;
        have.add(id); h.chain.push({ keyId: id, model: String(model || '').trim() });
      }
      return h.chain.length;
    });
  }

  /** Replace the chain with these keys in this order. A key already in the chain keeps the model chosen for it. */
  setChainOrder(keyIds = [], slot = 1) {
    const models = new Map(chainHolder(this.read(), slot).chain.map(c => [c.keyId, c.model]));
    return this.setChain(keyIds.map(id => ({ keyId: id, model: models.get(id) || '' })), slot).length;
  }

  removeFromChain(keyId, slot = 1) {
    return this.mutate(d => { const h = chainHolder(d, slot); const n = h.chain.length; h.chain = h.chain.filter(c => c.keyId !== keyId); return n !== h.chain.length; });
  }

  moveInChain(keyId, toIndex, slot = 1) {
    return this.mutate(d => {
      const { chain } = chainHolder(d, slot);
      const i = chain.findIndex(c => c.keyId === keyId);
      if (i < 0) throw new Error('That key is not in the chain.');
      const j = Math.max(0, Math.min(chain.length - 1, Number(toIndex) | 0));
      const [e] = chain.splice(i, 1); chain.splice(j, 0, e);
      return true;
    });
  }

  setChainModel(keyId, model, slot = 1) {
    return this.mutate(d => {
      const e = chainHolder(d, slot).chain.find(c => c.keyId === keyId);
      if (!e) throw new Error('That key is not in the chain.');
      e.model = String(model || '').trim().slice(0, 200);
      return true;
    });
  }

  /** Chain entries whose key was deleted: counted, then removed. Returns how many were dropped. */
  pruneChain() {
    const d0 = this.read(); const ids = new Set(d0.keys.map(k => k.id));
    if (allChains(d0).every(h => h.chain.every(c => ids.has(c.keyId)))) return 0;
    return this.mutate(d => {
      const live = new Set(d.keys.map(k => k.id)); let dropped = 0;
      for (const h of allChains(d)) { const n = h.chain.length; h.chain = h.chain.filter(c => live.has(c.keyId)); dropped += n - h.chain.length; }
      return dropped;
    });
  }

  // ---- settings / reports -------------------------------------------------
  getSettings() { return this.read().settings; }
  updateSettings(patch) { return this.mutate(d => mergeSettings(d.settings, patch)); }
  /** Replaced whole, unlike updateSettings' merge: a cleared color override must not survive. */
  setAppearance(appearance) { return this.mutate(d => { d.settings.appearance = appearance; return appearance; }); }
  rotateUniversalKey(slot = 1) {
    return this.mutate(d => { const h = chainHolder(d, slot); return h === d ? (d.settings.universalKey = newUniversalKey()) : (h.key = newUniversalKey()); });
  }
  /** Give an existing vault its keys 2 and 3 (once). */
  ensureUniversals() {
    if (UNIVERSAL_SLOTS.every(n => n === 1 || (this.read().universals || []).some(u => u.slot === n))) return;
    this.mutate(() => {});   // every write fills them in
  }
  universalSecret(slot = 1, d = this.read()) { const h = chainHolder(d, slot); return h === d ? d.settings.universalKey : h.key; }
  renameUniversal(slot, name) {
    return this.mutate(d => { const h = chainHolder(d, slot); const v = cleanText(name, 40); if (h === d) d.settings.universalName = v; else h.name = v; return true; });
  }
  /** The universal keys for display: masked, with each one's chain. */
  listUniversals(d = this.read()) {
    return [{ slot: 1, name: d.settings.universalName, key: d.settings.universalKey }, ...(d.universals || [])]
      .map(u => ({ slot: u.slot, name: u.name || `Universal key ${u.slot}`, masked: `${u.key.slice(0, 7)}…${u.key.slice(-4)}`, chain: this.getChain(d, u.slot) }));
  }

  // ---- per-agent unique keys --------------------------------------------
  static publicScoped(s) { const { hash, sealed, ...rest } = s; return rest; }

  /** What a scoped key may do, checked and cleaned. tier null = no price limit. Throws on anything it can't enforce. */
  static scopedLimits({ providers = [], models = [], budgetUsd = 0, budgetPeriod = 'monthly', expiresAt = null, tier = null } = {}) {
    // A tier locks the key to a price tier (see tiers.js); none (null or '') keeps a limits-only key.
    if (tier !== null && tier !== undefined && tier !== '' && !TIER_IDS.includes(tier)) throw new Error('tier must be free, cheap or paid');
    if (!Array.isArray(providers) || !Array.isArray(models)) throw new Error('providers and models must be lists');
    if (!['daily', 'monthly', 'total'].includes(budgetPeriod)) throw new Error('budgetPeriod must be daily, monthly or total');
    if (DAY_RE.test(expiresAt || '')) expiresAt = `${expiresAt}T23:59:59`;   // a date alone: until the end of that day here
    if (expiresAt && Number.isNaN(Date.parse(expiresAt))) throw new Error('expiresAt is not a valid date');
    const list = v => [...new Set(v.map(x => String(x).trim()).filter(Boolean))];
    return { providers: list(providers), models: list(models), budgetUsd: Math.max(0, Number(budgetUsd) || 0), budgetPeriod,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null, tier: tier || null };
  }

  /** Change what an active key may do. The key itself, its name and its history stay. The next request follows the new limits. */
  updateScopedKey(id, input) {
    const limits = Vault.scopedLimits(input);
    return this.mutate(d => {
      const s = d.scopedKeys.find(x => x.id === id);
      if (!s) throw new Error('That key no longer exists.');
      if (s.revokedAt) throw new Error('A revoked key can\'t be changed. Make a new one.');
      if (s.allowLocalWorkflows) throw new Error('A local workflow key can\'t be changed. Revoke it and make a new one.');
      const { tier, ...rest } = limits;
      Object.assign(s, rest);
      if (tier) s.tier = tier; else delete s.tier;
      return Vault.publicScoped(s);
    });
  }

  /** Reuse or mint a limited agent launch key. The plaintext is kept sealed in the vault so configure/run need not persist the universal key. */
  ensureAgentKey(label) {
    const name = String(label || '').trim().slice(0, 80);
    if (!name) throw new Error('label is required');
    const existing = this.read().scopedKeys.find(x => !x.revokedAt && x.agentLaunch === true && x.label.toLowerCase() === name.toLowerCase());
    if (existing?.sealed) {
      try { return { scoped: Vault.publicScoped(existing), key: decrypt(existing.sealed, getDataKey({ allowCreate: false })) }; }
      catch { /* fall through and mint a replacement */ }
    }
    if (existing) this.revokeScopedKey(existing.id);
    const created = this.createScopedKey({ label: name, kind: 'agent' });
    this.mutate(d => {
      const s = d.scopedKeys.find(x => x.id === created.scoped.id);
      if (s) { s.agentLaunch = true; s.sealed = encrypt(created.key, getDataKey({ allowCreate: false })); }
    });
    return created;
  }

  /** Mint a scoped key. Returns { scoped, key }; the plaintext key is only returned here, once. */
  createScopedKey({ label, providers = [], models = [], budgetUsd = 0, budgetPeriod = 'monthly', expiresAt = null, kind = 'agent', allowLocalWorkflows = false, tier = null, client = '' }) {
    const limits = Vault.scopedLimits({ providers, models, budgetUsd, budgetPeriod, expiresAt, tier });
    if (!['agent', 'member'].includes(kind)) throw new Error('kind must be "agent" or "member"');
    if (!label || !String(label).trim()) throw new Error('label is required');
    if (allowLocalWorkflows === true && (kind !== 'agent' || providers.length !== 1 || providers[0] !== 'ollama'
        || !models.length || !models.every(m => typeof m === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]*:[A-Za-z0-9][A-Za-z0-9._-]*$/.test(m)))) {
      throw new Error('Local workflows require an agent key limited to Ollama and explicit tagged model IDs (no wildcards).');
    }
    const key = newUniversalKey();
    const scoped = {
      id: crypto.randomUUID(), kind, label: String(label).trim().slice(0, 80), hash: hashToken(key), hint: `${key.slice(0, 5)}…${key.slice(-4)}`,
      providers: limits.providers, models: limits.models, budgetUsd: limits.budgetUsd, budgetPeriod: limits.budgetPeriod, expiresAt: limits.expiresAt,
      ...(allowLocalWorkflows === true ? { allowLocalWorkflows: true } : {}),
      ...(limits.tier ? { tier: limits.tier } : {}),
      ...(/^[a-z0-9-]{1,40}$/.test(client) ? { client } : {}),   // which preset made it, so a member keeps its identity after it is revoked
      revokedAt: null, createdAt: new Date().toISOString(), lastUsedAt: null
    };
    return this.mutate(d => {
      if (d.scopedKeys.some(x => !x.revokedAt && x.label.toLowerCase() === scoped.label.toLowerCase())) throw new Error(`An active unique key named "${scoped.label}" already exists`);
      d.scopedKeys.push(scoped);
      return { scoped: Vault.publicScoped(scoped), key };
    });
  }

  /** A new secret for an active unique key: the old one stops working at once. Its name, limits and history stay. Returns { scoped, key }. */
  rotateScopedKey(id) {
    const key = newUniversalKey();
    return this.mutate(d => {
      const s = d.scopedKeys.find(x => x.id === id);
      if (!s) throw new Error('That key no longer exists.');
      if (s.revokedAt) throw new Error('This key was revoked.');
      s.hash = hashToken(key); s.hint = `${key.slice(0, 5)}…${key.slice(-4)}`;
      return { scoped: Vault.publicScoped(s), key };
    });
  }

  listScopedKeys() { return this.read().scopedKeys.map(Vault.publicScoped); }

  findScopedKey(ref) {
    const list = this.read().scopedKeys;
    return list.find(s => s.id === ref) || list.filter(s => s.label.toLowerCase() === String(ref).toLowerCase()).sort((a, b) => !!a.revokedAt - !!b.revokedAt)[0] || null;
  }

  /** Look up a presented token by hash (constant-time compare). Returns the full record or null. */
  matchScopedToken(token, data = this.read()) {
    if (!token) return null;
    const h = Buffer.from(hashToken(token), 'hex');
    return data.scopedKeys.find(s => { const x = Buffer.from(s.hash, 'hex'); return x.length === h.length && crypto.timingSafeEqual(x, h); }) || null;
  }

  // ---- honey tokens: canary keys for catching leaks. Stored hash-only, kept OUT of keys[], the
  // register, exports and monitor snapshots, so a planted token looks like an ordinary key. The
  // gateway never serves one; if anything presents it, that is a leak signal and the app alerts.
  addHoneyToken({ label, note = '' }) {
    if (!label || !String(label).trim()) throw new Error('label is required');
    const token = newUniversalKey();
    const honey = {
      id: crypto.randomUUID(), label: String(label).trim().slice(0, 80), note: String(note ?? '').slice(0, 300),
      hash: hashToken(token), hint: `${token.slice(0, 5)}…${token.slice(-4)}`,
      createdAt: new Date().toISOString(), triggeredAt: null, triggerCount: 0, lastSource: null
    };
    return this.mutate(d => {
      d.honeyTokens = d.honeyTokens || [];
      if (d.honeyTokens.some(x => x.label.toLowerCase() === honey.label.toLowerCase())) throw new Error(`A honey token named "${honey.label}" already exists`);
      d.honeyTokens.push(honey);
      return { honey: Vault.publicHoney(honey), token };
    });
  }
  listHoneyTokens() { return (this.read().honeyTokens || []).map(Vault.publicHoney); }
  removeHoneyToken(id) {
    return this.mutate(d => {
      const before = (d.honeyTokens || []).length;
      d.honeyTokens = (d.honeyTokens || []).filter(x => x.id !== id);
      if (d.honeyTokens.length === before) throw new Error('Honey token not found');
      return true;
    });
  }
  matchHoneyToken(token, data = this.read()) {
    if (!token) return null;
    const h = Buffer.from(hashToken(token), 'hex');
    return (data.honeyTokens || []).find(x => { const y = Buffer.from(x.hash, 'hex'); return y.length === h.length && crypto.timingSafeEqual(y, h); }) || null;
  }
  recordHoneyTrigger(id, source = '') {
    return this.mutate(d => {
      const t = (d.honeyTokens || []).find(x => x.id === id);
      if (!t) throw new Error('Honey token not found');
      t.triggeredAt = new Date().toISOString();
      t.triggerCount = (t.triggerCount || 0) + 1;
      t.lastSource = String(source || '').slice(0, 80);
      return Vault.publicHoney(t);
    });
  }
  static publicHoney(h) { const { hash, ...rest } = h; return rest; }

  revokeScopedKey(ref) {
    const target = this.findScopedKey(ref);
    if (!target) throw new Error(`No unique key "${ref}"`);
    return this.mutate(d => {
      const s = d.scopedKeys.find(x => x.id === target.id);
      if (!s.revokedAt) s.revokedAt = new Date().toISOString();
      return Vault.publicScoped(s);
    });
  }

  touchScopedKey(id) {
    try { this.mutate(d => { const s = d.scopedKeys.find(x => x.id === id); if (s) s.lastUsedAt = new Date().toISOString(); }); } catch {}
  }

  // ---- scoped, revocable, expiring write grants ---------------------------
  createWriteGrant({ agent, action, expiresAt, note = '' } = {}, nowMs = Date.now()) {
    if (typeof agent !== 'string') throw new Error('Write grant agent must be a non-empty name of 80 characters or fewer, with no wildcards.');
    const agentName = agent.trim();
    if (!agentName || agentName.length > 80 || agentName.includes('*')) throw new Error('Write grant agent must be a non-empty name of 80 characters or fewer, with no wildcards.');
    if (typeof action !== 'string' || !WRITE_ACTIONS.includes(action)) throw new Error('Write grant action is not allowed.');
    const expiry = expiresAt instanceof Date ? expiresAt.getTime() : typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
    if (!Number.isFinite(expiry) || expiry <= nowMs || expiry > nowMs + MAX_WRITE_GRANT_MS) {
      throw new Error('Write grant expiry must be in the future and within 90 days.');
    }
    const grant = {
      id: crypto.randomUUID(), agent: agentName, action, note: cleanText(note, 200),
      createdAt: new Date(nowMs).toISOString(), expiresAt: new Date(expiry).toISOString(),
      revokedAt: null, lastUsedAt: null
    };
    return this.mutate(d => {
      d.writeGrants = d.writeGrants || [];
      d.writeGrants.push(grant);
      return { ...grant, active: true };
    });
  }

  revokeWriteGrant(id) {
    return this.mutate(d => {
      const g = (d.writeGrants || []).find(x => x.id === id);
      if (!g) throw new Error('Write grant not found.');
      if (!g.revokedAt) g.revokedAt = new Date().toISOString();
      return { ...g, active: false };
    });
  }

  listWriteGrants({ includeInactive = true, nowMs = Date.now() } = {}) {
    return (this.read().writeGrants || []).map(g => ({
      ...g, active: !g.revokedAt && Date.parse(g.expiresAt) > nowMs
    })).filter(g => includeInactive || g.active);
  }

  matchWriteGrant({ agent, action } = {}, data = this.read(), nowMs = Date.now()) {
    const who = String(agent || '').trim().toLowerCase();
    if (!who || typeof action !== 'string') return null;
    const g = (data.writeGrants || []).find(x => !x.revokedAt && Date.parse(x.expiresAt) > nowMs
      && String(x.agent || '').trim().toLowerCase() === who && x.action === action);
    return g ? { ...g, active: true } : null;
  }

  touchWriteGrant(id) {
    return this.mutate(d => {
      const g = (d.writeGrants || []).find(x => x.id === id);
      if (!g) return false;
      g.lastUsedAt = new Date().toISOString();
      return true;
    });
  }

  // ---- cloud / storage credentials ----------------------------------------
  listCredentials() { return this.read().credentials.map(publicCredential); }
  getCredential(ref) {
    const list = this.read().credentials;
    return list.find(c => c.id === ref) || list.find(c => c.name.toLowerCase() === String(ref).toLowerCase()) || null;
  }
  addCredential(input) {
    const c = newCredential(input);
    return this.mutate(d => {
      const sec = c.fields.secretAccessKey || c.fields.apiToken;
      if (d.credentials.some(x => (x.fields.secretAccessKey || x.fields.apiToken) === sec)) throw new Error('That credential is already in the vault');
      d.credentials.push(c);
      return publicCredential(c);
    });
  }
  /** Blank secret fields keep the stored value; send null to clear one. */
  updateCredential(id, patch = {}) {
    return this.mutate(d => {
      const c = d.credentials.find(x => x.id === id);
      if (!c) throw new Error('Credential not found');
      const fields = { ...(patch.fields || {}) };
      for (const f of CLOUD_FIELDS) {
        if (f.secret && fields[f.id] === '') delete fields[f.id];
        if (fields[f.id] === null) fields[f.id] = '';
      }
      if (patch.provider && patch.provider !== c.provider && fields.endpoint === undefined) fields.endpoint = '';
      Object.assign(c, normalizeCredential({ ...patch, fields }, c), { updatedAt: new Date().toISOString() });
      return publicCredential(c);
    });
  }
  removeCredential(id) {
    return this.mutate(d => { const n = d.credentials.length; d.credentials = d.credentials.filter(c => c.id !== id); return n !== d.credentials.length; });
  }

  // ---- OAuth tokens -----------------------------------------------------------
  listOAuthTokens() { return this.read().oauthTokens.map(t => publicOAuth(t)); }
  getOAuthToken(ref) {
    const list = this.read().oauthTokens;
    return list.find(t => t.id === ref) || list.find(t => t.name.toLowerCase() === String(ref).toLowerCase()) || null;
  }
  /**
   * Move keys that are really tokens into the Tokens section: the secret is copied into a token, then the key (and its
   * fallback-chain entry) is removed, all in one vault write. Nothing is removed unless its token was stored.
   */
  moveKeysToTokens(ids) {
    return this.mutate(d => {
      const moved = []; const skipped = [];
      for (const id of ids) {
        const k = d.keys.find(x => x.id === id);
        if (!k) { skipped.push({ id, why: 'not found' }); continue; }
        const tok = classifyKey(k);
        if (!tok) { skipped.push({ id, name: k.name, why: 'is an API key' }); continue; }
        let t; try { t = newOAuthToken({ provider: tok.provider, name: k.name, fields: { [tok.field]: k.secret }, notes: k.notes || '' }); }
        catch (e) { skipped.push({ id, name: k.name, why: e.message }); continue; }   // left exactly where it is
        const same = (x) => x.fields.accessToken === t.fields.accessToken || (t.fields.refreshToken && x.fields.refreshToken === t.fields.refreshToken);
        const dup = d.oauthTokens.some(same);
        if (!dup) d.oauthTokens.push(t);
        d.keys = d.keys.filter(x => x.id !== id);
        dropFromChains(d, id);
        moved.push({ name: k.name, alreadyStored: dup });
      }
      return { moved, skipped };
    });
  }

  addOAuthToken(input) {
    const t = newOAuthToken(input);
    return this.mutate(d => {
      const same = (x) => (t.fields.accessToken && x.fields.accessToken === t.fields.accessToken) || (t.fields.refreshToken && x.fields.refreshToken === t.fields.refreshToken);
      if (d.oauthTokens.some(same)) throw new Error('That token is already in the vault');
      d.oauthTokens.push(t);
      return publicOAuth(t);
    });
  }
  /** Blank secret fields keep the stored value; send null to clear one. */
  updateOAuthToken(id, patch = {}) {
    return this.mutate(d => {
      const t = d.oauthTokens.find(x => x.id === id);
      if (!t) throw new Error('Token not found');
      const fields = { ...(patch.fields || {}) };
      for (const f of OAUTH_FIELDS) {
        if (f.secret && fields[f.id] === '') delete fields[f.id];
        if (fields[f.id] === null) fields[f.id] = '';
      }
      Object.assign(t, normalizeOAuth({ ...patch, fields }, t), { updatedAt: new Date().toISOString() });
      return publicOAuth(t);
    });
  }
  removeOAuthToken(id) {
    return this.mutate(d => { const n = d.oauthTokens.length; d.oauthTokens = d.oauthTokens.filter(t => t.id !== id); return n !== d.oauthTokens.length; });
  }

  addReport(report) {
    return this.mutate(d => { d.reports.unshift(report); d.reports = d.reports.slice(0, 50); return report; });
  }
  listReports() { return this.read().reports; }
}
