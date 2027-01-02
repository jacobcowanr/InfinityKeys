// Key export / import. Two file shapes, both JSON:
//   • Encrypted (default, recommended): *.ikexport.json — a small readable header (format, version, kdf, cipher, counts)
//     and the key list encrypted with a password-derived key (scrypt N=2^17, r=8, p=1 -> AES-256-GCM, header as AAD).
//   • Plain: *.json with the same payload in the clear, for moving keys into another tool. Only after an extra confirmation.
// A .env export (NAME=value lines) is also offered. Every file is written with mode 600.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isBundledTrustedProvider } from './providers.js';

export const EXPORT_FORMAT = 'infinitykeys-export';
export const EXPORT_VERSION = 1;
export const MIN_EXPORT_PASSWORD = 10;
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const FULL_TAG = { authTagLength: 16 };
const MAX_IMPORT_RECORDS = 5000;
const MAX_SECRET_LENGTH = 16 * 1024;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

function assertSafeJson(root) {
  const stack = [root]; const seen = new WeakSet();
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== 'object') continue;
    if (seen.has(value)) throw new Error('Export contains unsafe fields');
    seen.add(value);
    if (!Array.isArray(value)) for (const key of Object.keys(value)) if (UNSAFE_KEYS.has(key)) throw new Error('Export contains unsafe fields');
    for (const child of Object.values(value)) stack.push(child);
  }
}

function exportKdf(input) {
  const { N, r, p } = input || {};
  if (!Number.isInteger(N) || N < 2 ** 14 || N > 2 ** 20 || (N & (N - 1)) !== 0 ||
      !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4 || 128 * N * r > KDF.maxmem)
    throw new Error('Unsupported export encryption settings');
  return { N, r, p, maxmem: KDF.maxmem };
}

function exportBytes(value, bytes, label) {
  if (typeof value !== 'string' || !value || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error(`Invalid export ${label}`);
  const out = Buffer.from(value, 'base64');
  if (!out.length || (bytes !== null && out.length !== bytes) || out.toString('base64') !== value) throw new Error(`Invalid export ${label}`);
  return out;
}

function exportLists(payload) {
  if (!isRecord(payload)) throw new Error('This export does not contain supported records');
  const out = {};
  for (const field of ['keys', 'credentials', 'oauthTokens']) {
    const value = payload[field];
    if (value !== undefined && value !== null && (!Array.isArray(value) || value.length > MAX_IMPORT_RECORDS))
      throw new Error(`Export ${field} is not a supported list or has too many entries`);
    out[field] = value || [];
  }
  return out;
}

const text = (value, max) => typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, max) : '';
function secretText(value) {
  if (typeof value !== 'string') return null;
  const out = value.trim();
  return out && out.length <= MAX_SECRET_LENGTH ? out : null;
}
function cleanFields(input, limits) {
  if (!isRecord(input)) return {};
  const out = {};
  for (const [field, max] of Object.entries(limits)) {
    const raw = input[field];
    if (raw === undefined) continue;
    if (raw !== null && typeof raw !== 'string' && typeof raw !== 'number') return null;
    const value = raw === null ? '' : String(raw).trim();
    if (value.length > max) return null;
    out[field] = value;
  }
  return out;
}
const cleanCredentialFields = input => cleanFields(input, {
  accessKeyId: 512, secretAccessKey: MAX_SECRET_LENGTH, endpoint: 2048, bucket: 1024, region: 256, accountId: 256, apiToken: MAX_SECRET_LENGTH
});
const cleanTokenFields = input => cleanFields(input, {
  accessToken: MAX_SECRET_LENGTH, refreshToken: MAX_SECRET_LENGTH, clientId: 2048, clientSecret: MAX_SECRET_LENGTH, scopes: 500, expiresAt: 100
});

/** NAME_API_KEY style variable for a key (unique within one export). */
export function envVarFor(k, taken = new Set()) {
  const base = String(k.name || k.provider || 'key').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'KEY';
  let name = /(_API_KEY|_TOKEN|_KEY|_SECRET)$/.test(base) ? base : `${base}_API_KEY`;
  if (/^[0-9]/.test(name)) name = `K_${name}`;
  let out = name; let i = 2;
  while (taken.has(out)) out = `${name}_${i++}`;
  taken.add(out);
  return out;
}

/** The export payload (contains secrets). */
export function buildExport(data, { appVersion = '', exportedAt = new Date().toISOString() } = {}) {
  const taken = new Set();
  const keys = (data.keys || []).map(k => ({
    provider: k.provider || 'custom',
    name: k.name || '',
    label: k.label || k.name || '',
    note: k.notes || '',
    tags: Array.isArray(k.tags) ? k.tags : [],
    envVar: envVarFor(k, taken),
    value: k.secret || '',
    baseUrl: k.baseUrl || '',
    createdAt: k.createdAt || null,
    expiresAt: k.expiresAt || null,
    rotateEveryDays: Number(k.rotateEveryDays) || 0,
    // key register fields (optional; older exports simply don't have them)
    purpose: k.purpose || '',
    environment: k.environment || '',
    issuedAt: k.issuedAt || null,
    lifecycle: k.lifecycle || 'active',
    keyPageUrl: k.keyPageUrl || ''
  }));
  const credentials = (data.credentials || []).map(c => ({ provider: c.provider, name: c.name || '', note: c.notes || '', fields: { ...(c.fields || {}) }, createdAt: c.createdAt || null }));
  const oauthTokens = (data.oauthTokens || []).map(t => ({ provider: t.provider, name: t.name || '', note: t.notes || '', fields: { ...(t.fields || {}) }, createdAt: t.createdAt || null }));
  return { format: EXPORT_FORMAT, version: EXPORT_VERSION, encrypted: false, exportedAt, app: { name: 'InfinityKeys', version: appVersion }, keys, credentials, oauthTokens };
}

const derive = (pw, salt, kdf) => crypto.scryptSync(String(pw).normalize('NFKC'), salt, 32, kdf);
const aadFor = (h) => Buffer.from(JSON.stringify({ format: h.format, version: h.version, kdf: h.kdf, cipher: { name: h.cipher.name } }));

/** Encrypt a payload from buildExport() with a password. Returns the file text. */
export function encryptExport(payload, password, { kdf = KDF } = {}) {
  if (!password || String(password).length < MIN_EXPORT_PASSWORD) throw new Error(`Use an export password of at least ${MIN_EXPORT_PASSWORD} characters`);
  const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const header = {
    format: EXPORT_FORMAT, version: EXPORT_VERSION, encrypted: true, exportedAt: payload.exportedAt, app: payload.app,
    counts: { keys: payload.keys?.length || 0, credentials: payload.credentials?.length || 0, oauthTokens: payload.oauthTokens?.length || 0 },
    kdf: { name: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p, salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', iv: iv.toString('base64') }
  };
  const c = crypto.createCipheriv('aes-256-gcm', derive(password, salt, kdf), iv);
  c.setAAD(aadFor(header));
  const body = Buffer.concat([c.update(JSON.stringify({ keys: payload.keys, credentials: payload.credentials, oauthTokens: payload.oauthTokens || [] }), 'utf8'), c.final()]);
  header.cipher.tag = c.getAuthTag().toString('base64');
  return JSON.stringify({ ...header, data: body.toString('base64') }, null, 1) + '\n';
}

/** Read an export file (encrypted or plain). Returns the payload with secrets. */
export function readExport(text, password) {
  let b; try { b = JSON.parse(text); } catch { throw new Error('That is not an InfinityKeys export file'); }
  if (!isRecord(b) || b.format !== EXPORT_FORMAT || b.version !== EXPORT_VERSION) throw new Error('That is not an InfinityKeys export file');
  assertSafeJson(b);
  if (!b.encrypted) return { ...b, ...exportLists(b) };
  if (b.kdf?.name !== 'scrypt' || b.cipher?.name !== 'aes-256-gcm') throw new Error('Unsupported export encryption');
  const kdf = exportKdf(b.kdf);
  const salt = exportBytes(b.kdf.salt, 16, 'KDF salt');
  const iv = exportBytes(b.cipher.iv, 12, 'cipher IV');
  const tag = exportBytes(b.cipher.tag, 16, 'cipher authentication tag');
  const body = exportBytes(b.data, null, 'data');
  const key = derive(password || '', salt, kdf);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv, FULL_TAG);
  d.setAAD(aadFor(b));
  d.setAuthTag(tag);
  let inner;
  try { inner = JSON.parse(Buffer.concat([d.update(body), d.final()]).toString('utf8')); }
  catch { throw new Error('Wrong export password, or the file is damaged'); }
  assertSafeJson(inner);
  return { format: b.format, version: b.version, encrypted: true, exportedAt: b.exportedAt, app: b.app, ...exportLists(inner) };
}

// Quote so that a shell sourcing the file runs nothing: inside single quotes every character is literal.
// A value that itself holds a single quote goes in double quotes with the shell's four special characters escaped.
const envValue = (v) => (/^[A-Za-z0-9_\-.:/+@%,=]*$/.test(v) ? v : !v.includes("'") ? `'${v}'` : `"${v.replace(/[\\"$`]/g, '\\$&')}"`);

/** .env text: one NAME=value line per key (anything but plain characters is quoted). notes: false leaves out the comment lines. */
export function toDotEnv(payload, { notes = true } = {}) {
  const lines = !notes ? [] : [`# InfinityKeys export ${payload.exportedAt} — contains real secrets, keep private`];
  for (const k of payload.keys) {
    if (notes && k.note) lines.push(`# ${String(k.note).replace(/[\r\n]+/g, ' ').slice(0, 200)}`);
    lines.push(`${k.envVar}=${envValue(String(k.value))}`);
  }
  return lines.join('\n') + '\n';
}

/** Add exported keys/credentials that aren't already stored (matched by secret value). */
export function importExport(vault, payload) {
  assertSafeJson(payload);
  const lists = exportLists(payload);
  const have = new Set(vault.read().keys.map(k => k.secret));
  let added = 0; let skipped = 0;
  for (const k of lists.keys) {
    if (!isRecord(k)) { skipped++; continue; }
    const value = secretText(k.value);
    if (!value || have.has(value)) { skipped++; continue; }
    const rawDays = Number(k.rotateEveryDays);
    const rotateEveryDays = Number.isFinite(rawDays) ? Math.max(0, Math.min(3650, Math.floor(rawDays))) : 0;
    const provider = text(k.provider, 100) || 'custom';
    const destinationUnconfirmed = k.destinationConfirmed === false || (!isBundledTrustedProvider(provider) && k.destinationConfirmed !== true);
    const destination = destinationUnconfirmed ? { destinationConfirmed: false, destinationSource: 'inferred' }
      : k.destinationConfirmed === true ? { destinationConfirmed: true, ...( ['user', 'bundled', 'inferred'].includes(k.destinationSource) ? { destinationSource: k.destinationSource } : {}) } : {};
    try {
      vault.addKey({ name: text(k.name, 200) || text(k.label, 200) || provider, provider, secret: value,
        tags: Array.isArray(k.tags) ? k.tags.slice(0, 20).map(tag => text(tag, 100)).filter(Boolean) : [], notes: text(k.note, 2000), baseUrl: text(k.baseUrl, 2048),
        expiresAt: text(k.expiresAt, 100) || null, rotateEveryDays,
        purpose: text(k.purpose, 200), environment: text(k.environment, 40), keyPageUrl: text(k.keyPageUrl, 2048),
        issuedAt: /^\d{4}-\d{2}-\d{2}$/.test(text(k.issuedAt, 10)) ? k.issuedAt : null,
        lifecycle: ['active', 'superseded', 'revoked'].includes(k.lifecycle) ? k.lifecycle : 'active', ...destination });
      have.add(value); added++;
    } catch { skipped++; }
  }
  let creds = 0;
  if (lists.credentials.length && typeof vault.addCredential === 'function') {
    const existing = new Set((vault.read().credentials || []).map(c => c.fields?.secretAccessKey || c.fields?.apiToken).filter(Boolean));
    for (const c of lists.credentials) {
      if (!isRecord(c)) continue;
      const fields = cleanCredentialFields(c.fields);
      if (!fields) continue;
      const sig = fields.secretAccessKey || fields.apiToken;
      if (sig && existing.has(sig)) continue;
      try {
        vault.addCredential({ provider: text(c.provider, 100) || 's3-compatible', name: text(c.name, 100), fields, notes: text(c.note, 2000) });
        if (sig) existing.add(sig);
        creds++;
      } catch { /* unknown provider or invalid credential */ }
    }
  }
  let tokens = 0;
  if (lists.oauthTokens.length && typeof vault.addOAuthToken === 'function') {
    for (const t of lists.oauthTokens) {
      if (!isRecord(t)) continue;
      const fields = cleanTokenFields(t.fields);
      if (!fields) continue;
      try { vault.addOAuthToken({ provider: text(t.provider, 100) || 'custom', name: text(t.name, 100), fields, notes: text(t.note, 2000) }); tokens++; }
      catch { /* already stored, or not a usable token */ }
    }
  }
  return { added, skipped, credentials: creds, oauthTokens: tokens };
}

/**
 * Write text or bytes so only the owner can read them.
 * The data goes into a new temporary file that is created owner-only (O_EXCL, mode 600) before any byte is
 * written, then replaces the destination in one rename. An existing file's looser permissions are never
 * reused, and no reader can catch data in a file that is still readable by others. With replace=false, a hard link installs the complete file only if the destination does not already exist.
 * On macOS and Linux the result is checked and removed if group or others could read it. Windows has no
 * mode bits: the file takes the folder's access list, so pick a folder in your own profile.
 */
export function writePrivate(file, text, { platform = process.platform, replace = true } = {}) {
  const dest = path.resolve(file);
  const dir = path.dirname(dest);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(dest)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } catch (e) {
    fs.closeSync(fd); fs.rmSync(tmp, { force: true });
    throw e;
  }
  fs.closeSync(fd);
  try {
    if (platform !== 'win32') {
      fs.chmodSync(tmp, 0o600);   // a umask can't loosen it, but be explicit
      if (fs.statSync(tmp).mode & 0o077) throw new Error(`Could not make ${path.basename(dest)} private (mode 600). Nothing was written.`);
    }
    if (replace) fs.renameSync(tmp, dest);
    else {
      try { fs.linkSync(tmp, dest); }
      catch (e) {
        if (e.code === 'EEXIST') throw new Error('Output already exists; choose a new filename.');
        throw e;
      }
      fs.unlinkSync(tmp);
    }
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return dest;
}

/** Resolve symlinks in the existing prefix of a path, keeping a not-yet-created tail. */
function realDestination(file) {
  const abs = path.resolve(file);
  let cur = abs; const tail = [];
  for (;;) {
    try {
      const real = fs.realpathSync(cur);
      return tail.length ? path.join(real, ...tail) : real;
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return abs;
      const up = path.dirname(cur);
      if (up === cur) return abs;
      tail.unshift(path.basename(cur)); cur = up;
    }
  }
}

/** Nearest folder at or above dir that contains .git (a Git work tree), or null. */
export function gitWorkTreeOf(dir) {
  let d = realDestination(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/** Throw if a file of raw secrets would land inside a Git work tree, where it could be committed. */
export function refuseInGitRepo(file) {
  const repo = gitWorkTreeOf(path.dirname(realDestination(file)));
  if (repo) throw new Error(`Refusing to write raw secrets inside the Git work tree ${repo}. Pick a folder outside any repository.`);
}
