// Key export / import. Two file shapes, both JSON:
//   • Encrypted (default, recommended): *.ikexport.json — a small readable header (format, version, kdf, cipher, counts)
//     and the key list encrypted with a password-derived key (scrypt N=2^17, r=8, p=1 -> AES-256-GCM, header as AAD).
//   • Plain: *.json with the same payload in the clear, for moving keys into another tool. Only after an extra confirmation.
// A .env export (NAME=value lines) is also offered. Every file is written with mode 600.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const EXPORT_FORMAT = 'infinitykeys-export';
export const EXPORT_VERSION = 1;
export const MIN_EXPORT_PASSWORD = 10;
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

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
  if (b?.format !== EXPORT_FORMAT || b.version !== EXPORT_VERSION) throw new Error('That is not an InfinityKeys export file');
  if (!b.encrypted) return { ...b, keys: b.keys || [], credentials: b.credentials || [], oauthTokens: b.oauthTokens || [] };
  if (b.kdf?.name !== 'scrypt' || b.cipher?.name !== 'aes-256-gcm') throw new Error('Unsupported export encryption');
  const N = Number(b.kdf.N); const r = Number(b.kdf.r); const p = Number(b.kdf.p);
  if (!(N >= 2 ** 14 && N <= 2 ** 20 && r >= 1 && r <= 16 && p >= 1 && p <= 4)) throw new Error('Unsupported export encryption settings');
  const key = derive(password || '', Buffer.from(b.kdf.salt, 'base64'), { N, r, p, maxmem: KDF.maxmem });
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(b.cipher.iv, 'base64'));
  d.setAAD(aadFor(b));
  d.setAuthTag(Buffer.from(b.cipher.tag || '', 'base64'));
  let inner;
  try { inner = JSON.parse(Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]).toString('utf8')); }
  catch { throw new Error('Wrong export password, or the file is damaged'); }
  return { format: b.format, version: b.version, encrypted: true, exportedAt: b.exportedAt, app: b.app, keys: inner.keys || [], credentials: inner.credentials || [], oauthTokens: inner.oauthTokens || [] };
}

// Quote so that a shell sourcing the file runs nothing: inside single quotes every character is literal.
// A value that itself holds a single quote goes in double quotes with the shell's four special characters escaped.
const envValue = (v) => (/^[A-Za-z0-9_\-.:/+@%,=]*$/.test(v) ? v : !v.includes("'") ? `'${v}'` : `"${v.replace(/[\\"$`]/g, '\\$&')}"`);

/** .env text: one NAME=value line per key (anything but plain characters is quoted). */
export function toDotEnv(payload) {
  const lines = [`# InfinityKeys export ${payload.exportedAt} — contains real secrets, keep private`];
  for (const k of payload.keys) {
    if (k.note) lines.push(`# ${String(k.note).replace(/[\r\n]+/g, ' ').slice(0, 200)}`);
    lines.push(`${k.envVar}=${envValue(String(k.value))}`);
  }
  return lines.join('\n') + '\n';
}

/** Add exported keys/credentials that aren't already stored (matched by secret value). */
export function importExport(vault, payload) {
  const have = new Set(vault.read().keys.map(k => k.secret));
  let added = 0; let skipped = 0;
  for (const k of payload.keys || []) {
    const value = String(k.value || '');
    if (!value || have.has(value)) { skipped++; continue; }
    vault.addKey({ name: k.name || k.label || k.provider || 'key', provider: k.provider || 'custom', secret: value,
      tags: Array.isArray(k.tags) ? k.tags.map(String).slice(0, 20) : [], notes: k.note || '', baseUrl: k.baseUrl || '',
      expiresAt: k.expiresAt || null, rotateEveryDays: Number(k.rotateEveryDays) || 0,
      purpose: k.purpose || '', environment: k.environment || '', keyPageUrl: k.keyPageUrl || '',
      issuedAt: /^\d{4}-\d{2}-\d{2}$/.test(String(k.issuedAt || '')) ? k.issuedAt : null,
      lifecycle: ['active', 'superseded', 'revoked'].includes(k.lifecycle) ? k.lifecycle : 'active' });
    have.add(value); added++;
  }
  let creds = 0;
  if (payload.credentials?.length && typeof vault.addCredential === 'function') {
    const existing = JSON.stringify(vault.read().credentials || []);
    for (const c of payload.credentials) {
      const sig = c.fields?.secretAccessKey || c.fields?.apiToken;
      if (sig && existing.includes(JSON.stringify(sig))) continue;
      try { vault.addCredential({ provider: c.provider, name: c.name, fields: c.fields || {}, notes: c.note || '' }); creds++; } catch { /* unknown provider */ }
    }
  }
  let tokens = 0;
  if (payload.oauthTokens?.length && typeof vault.addOAuthToken === 'function') {
    for (const t of payload.oauthTokens) {
      try { vault.addOAuthToken({ provider: t.provider, name: t.name, fields: t.fields || {}, notes: t.note || '' }); tokens++; } catch { /* already stored, or not a usable token */ }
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

/** Nearest folder at or above dir that contains .git (a Git work tree), or null. */
export function gitWorkTreeOf(dir) {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/** Throw if a file of raw secrets would land inside a Git work tree, where it could be committed. */
export function refuseInGitRepo(file) {
  const repo = gitWorkTreeOf(path.dirname(path.resolve(file)));
  if (repo) throw new Error(`Refusing to write raw secrets inside the Git work tree ${repo}. Pick a folder outside any repository.`);
}
