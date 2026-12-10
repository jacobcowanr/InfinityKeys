// Passphrase-protected recovery backup. The vault's data key lives in the macOS Keychain, so a new Mac
// or a Keychain reset makes vault.enc unreadable. A backup is the whole vault (keys, chain, scoped-key
// hashes, cloud credentials, settings) encrypted with a key derived from a passphrase you choose
// (scrypt N=2^17, r=8, p=1 -> AES-256-GCM). Without the passphrase it can't be opened.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { disarmServer } from './server-link.js';

export const BACKUP_FORMAT = 'infinitykeys-backup';
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const MIN_PASSPHRASE = 10;

/** Suggested folder: iCloud Drive/InfinityKeys Backups when iCloud Drive exists, else ~/Documents. */
export function defaultBackupDir() {
  const icloud = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  return fs.existsSync(icloud) ? path.join(icloud, 'InfinityKeys Backups') : path.join(os.homedir(), 'Documents');
}

const derive = (pass, salt, kdf) => crypto.scryptSync(String(pass).normalize('NFKC'), salt, 32, kdf);

export function encryptBackup(data, passphrase, { kdf = KDF, createdAt = new Date().toISOString() } = {}) {
  if (!passphrase || String(passphrase).length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters`);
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
  if (b.format !== BACKUP_FORMAT || b.v !== 1) throw new Error('That is not an InfinityKeys backup file');
  const kdf = { N: b.kdf.N, r: b.kdf.r, p: b.kdf.p, maxmem: KDF.maxmem };
  const key = derive(passphrase, Buffer.from(b.salt, 'base64'), kdf);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(b.iv, 'base64'));
  d.setAAD(Buffer.from(JSON.stringify({ format: b.format, v: b.v, kdf: b.kdf })));
  d.setAuthTag(Buffer.from(b.tag, 'base64'));
  try { return JSON.parse(Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]).toString('utf8')); }
  catch { throw new Error('Wrong passphrase, or the backup file is damaged'); }
}

export function writeBackup(vault, file, passphrase, opts) {
  const blob = encryptBackup(vault.read(), passphrase, opts);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, blob, { mode: 0o600 });
  return { file, ...JSON.parse(blob).counts };
}

/**
 * Restore. mode 'merge' (default) adds keys, credentials and scoped keys that aren't already stored and keeps
 * current settings; 'replace' swaps the whole vault for the backup.
 * 'recover' moves vault contents to an empty profile without bringing over device settings or access keys.
 */
export function restoreBackup(vault, blob, passphrase, { mode = 'merge' } = {}) {
  const data = decryptBackup(blob, passphrase);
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
      for (const k of Object.keys(d)) delete d[k];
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
    const credSecrets = new Set((d.credentials || []).map(c => c.fields?.secretAccessKey || c.fields?.apiToken));
    const addedCreds = (data.credentials || []).filter(c => !credSecrets.has(c.fields?.secretAccessKey || c.fields?.apiToken));
    d.credentials = [...(d.credentials || []), ...addedCreds];
    d.oauthTokens = d.oauthTokens || [];
    const haveTok = new Set(d.oauthTokens.flatMap(t => [t.fields?.accessToken, t.fields?.refreshToken].filter(Boolean)));
    const addedTokens = (data.oauthTokens || []).filter(t => ![t.fields?.accessToken, t.fields?.refreshToken].filter(Boolean).some(v => haveTok.has(v)));
    d.oauthTokens.push(...addedTokens);
    const hashes = new Set(d.scopedKeys.map(s => s.hash));
    const addedScoped = (data.scopedKeys || []).filter(s => !hashes.has(s.hash));
    d.scopedKeys.push(...addedScoped);
    return { mode, keys: addedKeys.length, credentials: addedCreds.length, oauthTokens: addedTokens.length, scopedKeys: addedScoped.length };
  });
}
