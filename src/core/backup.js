// Passphrase-protected recovery backup. The vault's data key lives in the macOS Keychain, so a new Mac
// or a Keychain reset makes vault.enc unreadable. A backup is the whole vault (keys, chain, scoped-key
// hashes, cloud credentials, settings) encrypted with a key derived from a passphrase you choose
// (scrypt N=2^17, r=8, p=1 -> AES-256-GCM). Without the passphrase it can't be opened.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { disarmServer } from './server-link.js';
import { replaceFile, throughLink } from './paths.js';

export const BACKUP_FORMAT = 'infinitykeys-backup';
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const FULL_TAG = { authTagLength: 16 };
export const MIN_PASSPHRASE = 10;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

function assertSafeJson(root) {
  const stack = [root]; const seen = new WeakSet();
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== 'object') continue;
    if (seen.has(value)) throw new Error('Backup contains unsafe fields');
    seen.add(value);
    if (!Array.isArray(value)) for (const key of Object.keys(value)) if (UNSAFE_KEYS.has(key)) throw new Error('Backup contains unsafe fields');
    for (const child of Object.values(value)) stack.push(child);
  }
}

function backupKdf(input) {
  const { N, r, p } = input || {};
  if (!Number.isInteger(N) || N < 2 ** 14 || N > 2 ** 20 || (N & (N - 1)) !== 0 ||
      !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4 || 128 * N * r > KDF.maxmem)
    throw new Error('Unsupported backup encryption settings');
  return { N, r, p, maxmem: KDF.maxmem };
}

function backupBytes(value, bytes, label) {
  if (typeof value !== 'string' || !value || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error(`Invalid backup ${label}`);
  const out = Buffer.from(value, 'base64');
  if (!out.length || (bytes !== null && out.length !== bytes) || out.toString('base64') !== value) throw new Error(`Invalid backup ${label}`);
  return out;
}

const SCOPED_HASH = /^[0-9a-f]{64}$/i;
function cleanScopedKeys(list) {
  if (list === undefined) return;
  const ids = new Set(); const hashes = new Set();
  for (const s of list) {
    const bad = () => new Error('This backup contains a malformed scoped-key record.');
    if (!isRecord(s) || typeof s.id !== 'string' || !s.id || typeof s.label !== 'string' || !SCOPED_HASH.test(String(s.hash || ''))) throw bad();
    if (s.kind !== undefined && !['agent', 'member'].includes(s.kind)) throw bad();
    for (const field of ['providers', 'models']) if (s[field] !== undefined && (!Array.isArray(s[field]) || !s[field].every(x => typeof x === 'string'))) throw bad();
    if (s.budgetUsd !== undefined && (typeof s.budgetUsd !== 'number' || !Number.isFinite(s.budgetUsd) || s.budgetUsd < 0)) throw bad();
    if (s.budgetPeriod !== undefined && !['daily', 'monthly', 'total'].includes(s.budgetPeriod)) throw bad();
    for (const field of ['expiresAt', 'revokedAt', 'lastUsedAt']) if (s[field] !== undefined && s[field] !== null && typeof s[field] !== 'string') throw bad();
    if (s.createdAt !== undefined && typeof s.createdAt !== 'string') throw bad();
    if (s.tier !== undefined && s.tier !== null && !['free', 'cheap', 'paid'].includes(s.tier)) throw bad();
    for (const field of ['client', 'hint', 'sealed']) if (s[field] !== undefined && typeof s[field] !== 'string') throw bad();
    for (const field of ['agentLaunch', 'allowLocalWorkflows']) if (s[field] !== undefined && typeof s[field] !== 'boolean') throw bad();
    const idKey = s.id, hashKey = String(s.hash).toLowerCase();
    if (ids.has(idKey) || hashes.has(hashKey)) throw new Error('This backup contains duplicate scoped-key identities.');
    ids.add(idKey); hashes.add(hashKey);
  }
}

function cleanVaultPayload(data) {
  const records = list => Array.isArray(list) && list.every(isRecord);
  if (!isRecord(data) || data.version !== 1 || !records(data.keys)) throw new Error('This backup does not contain a supported vault.');
  for (const field of ['chain', 'credentials', 'oauthTokens', 'scopedKeys', 'universals']) {
    if (data[field] !== undefined && !records(data[field])) throw new Error('This backup does not contain a supported vault.');
  }
  if (data.settings !== undefined && !isRecord(data.settings)) throw new Error('This backup does not contain a supported vault.');
  for (const key of data.keys) if (typeof key.id !== 'string' || typeof key.secret !== 'string' || !key.secret) throw new Error('This backup does not contain a supported vault.');
  for (const entry of data.chain || []) if (typeof entry.keyId !== 'string') throw new Error('This backup does not contain a supported vault.');
  for (const u of data.universals || []) if (u.chain !== undefined && !records(u.chain)) throw new Error('This backup does not contain a supported vault.');
  cleanScopedKeys(data.scopedKeys);
  return data;
}

/** Suggested folder: iCloud Drive/InfinityKeys Backups when iCloud Drive exists, else ~/Documents. */
export function defaultBackupDir() {
  const icloud = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  return fs.existsSync(icloud) ? path.join(icloud, 'InfinityKeys Backups') : path.join(os.homedir(), 'Documents');
}

const derive = (pass, salt, kdf) => crypto.scryptSync(String(pass).normalize('NFKC'), salt, 32, kdf);

export function encryptBackup(vaultData, passphrase, { kdf = KDF, createdAt = new Date().toISOString() } = {}) {
  if (!passphrase || String(passphrase).length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters`);
  const { chatgptPlan, remote, ...data } = vaultData;   // a ChatGPT sign-in and the relay connections belong to one computer
  const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const key = derive(passphrase, salt, kdf);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const header = { format: BACKUP_FORMAT, v: 1, createdAt, kdf: { name: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p }, salt: salt.toString('base64'), iv: iv.toString('base64'),
    counts: { keys: data.keys?.length || 0, credentials: data.credentials?.length || 0, oauthTokens: data.oauthTokens?.length || 0, scopedKeys: data.scopedKeys?.length || 0 } };
  c.setAAD(Buffer.from(JSON.stringify({ format: header.format, v: header.v, kdf: header.kdf })));
  const body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return JSON.stringify({ ...header, tag: c.getAuthTag().toString('base64'), data: body.toString('base64') }, null, 1);
}

export function decryptBackup(blob, passphrase) {
  let b; try { b = JSON.parse(blob); } catch { throw new Error('That is not an InfinityKeys backup file'); }
  if (!isRecord(b) || b.format !== BACKUP_FORMAT || b.v !== 1) throw new Error('That is not an InfinityKeys backup file');
  assertSafeJson(b);
  if (b.kdf?.name !== 'scrypt') throw new Error('Unsupported backup encryption settings');
  const kdf = backupKdf(b.kdf);
  const salt = backupBytes(b.salt, 16, 'salt');
  const iv = backupBytes(b.iv, 12, 'IV');
  const tag = backupBytes(b.tag, 16, 'authentication tag');
  const body = backupBytes(b.data, null, 'data');
  const key = derive(passphrase, salt, kdf);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv, FULL_TAG);
  d.setAAD(Buffer.from(JSON.stringify({ format: b.format, v: b.v, kdf: b.kdf })));
  d.setAuthTag(tag);
  let data;
  try { data = JSON.parse(Buffer.concat([d.update(body), d.final()]).toString('utf8')); }
  catch { throw new Error('Wrong passphrase, or the backup file is damaged'); }
  assertSafeJson(data);
  return data;
}

export function writeBackup(vault, file, passphrase, opts) {
  const blob = encryptBackup(vault.read(), passphrase, opts);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  replaceFile(throughLink(file), blob);   // an older backup stays until the new one is complete
  return { file, ...JSON.parse(blob).counts };
}

/**
 * Restore. mode 'merge' (default) adds keys, credentials and scoped keys that aren't already stored and keeps
 * current settings; 'replace' swaps the whole vault for the backup.
 * 'recover' moves vault contents to an empty profile without bringing over device settings or access keys.
 */
export function restoreBackup(vault, blob, passphrase, { mode = 'merge' } = {}) {
  const { chatgptPlan, remote, ...data } = cleanVaultPayload(decryptBackup(blob, passphrase));   // never taken from a file
  if (mode === 'recover') {
    const fields = ['keys', 'chain', 'credentials', 'oauthTokens'];
    const records = list => Array.isArray(list) && list.every(item => item && typeof item === 'object' && !Array.isArray(item));
    if (!data || data.version !== 1 || !records(data.keys) ||
        fields.some(field => data[field] !== undefined && !records(data[field])) ||
        data.keys.some(key => typeof key.id !== 'string' || typeof key.secret !== 'string' || !key.secret)) {
      throw new Error('This backup does not contain a supported vault.');
    }
    return vault.mutate(d => {
      if ([...fields, 'scopedKeys', 'honeyTokens', 'reports'].some(field => d[field]?.length)) {
        throw new Error('New-device restore needs an empty profile. Create a new profile or choose Merge.');
      }
      const ids = new Set(data.keys.map(key => key.id));
      d.keys = data.keys.map(disarmServer);
      d.chain = (data.chain || []).filter(entry => ids.has(entry.keyId));
      // Universal keys 2 and 3: the name and fallback order come over; the keys themselves stay this device's own.
      for (const u of d.universals || []) {
        const from = (Array.isArray(data.universals) ? data.universals : []).find(x => x?.slot === u.slot);
        if (from) Object.assign(u, { name: from.name || '', chain: (from.chain || []).filter(entry => ids.has(entry.keyId)) });
      }
      d.credentials = data.credentials || [];
      d.oauthTokens = data.oauthTokens || [];
      d.registerSeq = d.keys.reduce((max, key) => Math.max(max, Number(key.regNo) || 0), d.registerSeq || 0);
      return { mode, keys: d.keys.length, credentials: d.credentials.length, oauthTokens: d.oauthTokens.length, scopedKeys: 0 };
    });
  }
  return vault.mutate(d => {
    if (mode === 'replace') {
      for (const k of Object.keys(d)) if (k !== 'chatgptPlan' && k !== 'remote') delete d[k];
      Object.assign(d, data, { keys: (data.keys || []).map(disarmServer), credentials: data.credentials || [], oauthTokens: data.oauthTokens || [], scopedKeys: data.scopedKeys || [] });
      return { mode, keys: d.keys.length, credentials: d.credentials.length, oauthTokens: d.oauthTokens.length, scopedKeys: d.scopedKeys.length };
    }
    const have = new Set(d.keys.map(k => k.secret));
    const addedKeys = (data.keys || []).filter(k => !have.has(k.secret) && !d.keys.some(x => x.id === k.id));
    d.keys.push(...addedKeys.map(disarmServer));
    const ids = new Set(d.keys.map(k => k.id));
    const inChain = new Set(d.chain.map(c => c.keyId));
    for (const c of data.chain || []) if (ids.has(c.keyId) && !inChain.has(c.keyId) && addedKeys.some(k => k.id === c.keyId)) d.chain.push(c);
    for (const u of d.universals || []) {
      const from = (Array.isArray(data.universals) ? data.universals : []).find(x => x?.slot === u.slot);
      for (const c of from?.chain || []) if (addedKeys.some(k => k.id === c.keyId) && !u.chain.some(x => x.keyId === c.keyId)) u.chain.push(c);
    }
    // Renewed since the backup: what is here stays. Two records with one id would also be deleted together.
    const known = (list, x) => !!x.id && (list || []).some(y => y.id === x.id);
    const credSecrets = new Set((d.credentials || []).map(c => c.fields?.secretAccessKey || c.fields?.apiToken));
    const addedCreds = (data.credentials || []).filter(c => !known(d.credentials, c) && !credSecrets.has(c.fields?.secretAccessKey || c.fields?.apiToken));
    d.credentials = [...(d.credentials || []), ...addedCreds];
    d.oauthTokens = d.oauthTokens || [];
    const haveTok = new Set(d.oauthTokens.flatMap(t => [t.fields?.accessToken, t.fields?.refreshToken].filter(Boolean)));
    const addedTokens = (data.oauthTokens || []).filter(t => !known(d.oauthTokens, t) && ![t.fields?.accessToken, t.fields?.refreshToken].filter(Boolean).some(v => haveTok.has(v)));
    d.oauthTokens.push(...addedTokens);
    const scopedIds = new Set(d.scopedKeys.map(s => s.id).filter(Boolean));
    const hashes = new Set(d.scopedKeys.map(s => String(s.hash).toLowerCase()));
    const addedScoped = [];
    for (const s of data.scopedKeys || []) {
      const hash = String(s.hash).toLowerCase();
      if (scopedIds.has(s.id) || hashes.has(hash)) continue;
      scopedIds.add(s.id); hashes.add(hash); addedScoped.push(s);
    }
    d.scopedKeys.push(...addedScoped);
    return { mode, keys: addedKeys.length, credentials: addedCreds.length, oauthTokens: addedTokens.length, scopedKeys: addedScoped.length };
  });
}
