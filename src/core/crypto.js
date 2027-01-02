// Vault encryption: AES-256-GCM with a random 32-byte data key.
// The data key lives in the macOS Keychain (via /usr/bin/security) so the
// desktop app, the MCP server and the CLI can all open the vault without a
// password prompt. On Windows it is stored DPAPI-protected (user scope) inside
// master.key, reached through PowerShell's ProtectedData so the app, the CLI and
// the ELECTRON_RUN_AS_NODE MCP server share one code path (Electron's safeStorage
// is main-process-only and would leave the CLI/MCP unable to open the vault).
// Elsewhere (or INFINITYKEYS_KEYSTORE=file) it lives in a 0600 file.
//
// Optional passphrase wrap (opt-in, per profile): the stored item can instead be a
// scrypt+AES-256-GCM *wrapped* copy of the data key. The Keychain/file then holds only
// ciphertext, so a process that reads the Keychain can't open the vault without the
// passphrase (held in memory after unlock). The data key itself never changes, so
// vault.enc is never re-encrypted when you turn the passphrase on or off. A
// passphrase-protected vault is also the fallback when DPAPI is unavailable: its wrapped
// blob is stored as-is (never a plaintext key), and it needs no OS key store at all.
//
// Windows custody (0.3.13): a master.key holding a bare base64 key (≤ 0.3.12) is
// re-protected into a DPAPI envelope the first time any process opens the vault. The
// envelope is written, read back and decrypted, and only then replaces the legacy file;
// a failed write or verification leaves the legacy file in place. DPAPI is scoped to the
// Windows user, not to InfinityKeys, and a vault moved to another machine or Windows
// profile cannot be decrypted there — encrypted export remains the way to move keys.
//
// Limitation without the passphrase (see SECURITY.md): on macOS /usr/bin/security creates the
// item, so it is not bound to the InfinityKeys app; on Windows DPAPI scopes to the user. In both
// cases any process running as you can read a *raw* (unwrapped) key while the OS store is
// unlocked/available, and with it decrypt vault.enc. Turning on the passphrase closes that. Key
// material is passed to `security` / PowerShell on stdin, never on the command line.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { keyFile, replaceFile, home, profileId, DEFAULT_PROFILE, validProfileId } from './paths.js';

// A second install (e.g. "InfinityKeys (Testing)") sets INFINITYKEYS_KEYCHAIN_SERVICE so it gets its own
// Keychain item and can never read, overwrite or re-wrap the main app's data key.
const SERVICE = process.env.INFINITYKEYS_KEYCHAIN_SERVICE || 'InfinityKeys Vault';
const ACCOUNT = 'infinitykeys-data-key';
// scrypt cost for wrapping the data key (same order as the export / remote-passcode KDF).
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

// Errors the app/CLI/MCP recognise.
export const PASSPHRASE_REQUIRED = 'PASSPHRASE_REQUIRED';
export const WRONG_PASSPHRASE = 'WRONG_PASSPHRASE';

// One Keychain item per profile. The default profile keeps the original account name, so an existing
// vault opens exactly as before; other profiles get "infinitykeys-data-key.<id>".
export function keychainAccount(id = profileId()) {
  if (!validProfileId(id)) throw new Error('Invalid profile id');
  return id === DEFAULT_PROFILE ? ACCOUNT : `${ACCOUNT}.${id}`;
}
// Data keys cached per keystore + profile folder, so switching profiles can never reuse another profile's key.
const cached = new Map();

function keystoreMode() {
  if (process.env.INFINITYKEYS_KEYSTORE) return process.env.INFINITYKEYS_KEYSTORE;
  if (process.platform === 'darwin') return 'keychain';
  if (process.platform === 'win32') return 'dpapi';
  return 'file';
}
export { keystoreMode };

// ---- Windows DPAPI ---------------------------------------------------------------------
// master.key holds a one-line JSON envelope: {"dpapi":true,"v":1,"data":"<base64 DPAPI blob>"}.
// The blob protects exactly the string the legacy file held (a base64 raw key). A passphrase-
// wrapped blob is stored WITHOUT an envelope: it is already ciphertext, and keeping it out of
// DPAPI is what lets the passphrase keep working as the fallback when DPAPI is unavailable.
// Tests inject a fake codec with setDpapiForTests; a Windows-only test exercises the real one.
let dpapiTest = null;
export function setDpapiForTests(hook) { dpapiTest = hook; }

/** Resolve the system PowerShell absolutely, never through PATH or the caller's working directory. */
export function windowsPowerShellPath(env = process.env, exists = fs.existsSync) {
  const absWin = (root) => /^[A-Za-z]:[\\/]/.test(root) || /^\\\\[^\\]+\\[^\\]+/.test(root);
  const roots = [...new Set([env.SystemRoot, env.windir, 'C:\\Windows'].filter(Boolean).map(String).filter(absWin))];
  const exe = root => path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return roots.map(exe).find(candidate => exists(candidate)) || exe(roots[0]);
}

function dpapiCall(op, b64) {
  // Every failure becomes the user-facing message (the underlying error stays on .cause for logs).
  const fail = (cause) => { const e = new Error(dpapiUnavailable(op)); if (cause) e.cause = cause; return e; };
  try {
    if (dpapiTest) {
      const fn = dpapiTest[op];
      if (typeof fn !== 'function') throw new Error(`no ${op} codec`);
      return fn(b64);
    }
    if (process.platform !== 'win32') throw new Error('Windows DPAPI is only available on Windows');
    const script = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Security',
      '$in = [Console]::In.ReadToEnd().Trim()',
      "if (-not $in) { throw 'empty input' }",
      '$b = [Convert]::FromBase64String($in)',
      op === 'protect'
        ? '$o = [System.Security.Cryptography.ProtectedData]::Protect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)'
        : '$o = [System.Security.Cryptography.ProtectedData]::Unprotect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
      '[Console]::Out.Write([Convert]::ToBase64String($o))',
    ].join('\n');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const out = execFileSync(windowsPowerShellPath(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { input: `${b64}\n`, encoding: 'utf8', timeout: 30000, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const v = String(out).trim();
    if (!v) throw new Error('DPAPI helper returned nothing');
    return v;
  } catch (e) { throw fail(e); }
}

/** User-facing message for a DPAPI failure: storing refuses (never plaintext), reading explains. */
const dpapiUnavailable = (op) => op === 'protect'
  ? 'Windows key protection (DPAPI) is unavailable, so InfinityKeys refuses to store the vault key unprotected. Sign in with your normal Windows account and reopen InfinityKeys to retry. If it still fails, repair Windows key protection (PowerShell and .NET System.Security) or contact support.'
  : 'The vault key is protected with Windows DPAPI but could not be decrypted on this Windows profile. If this vault was moved or copied from another machine or user, put it back there — to move keys between machines, use an encrypted export instead.';

// ---- stored item shapes ----------------------------------------------------------------
// legacy raw:      base64 of the 32-byte key — unprotected (file mode; ≤ 0.3.12 off-macOS)
// legacy wrapped:  one-line JSON {"wrapped":true,...} (passphrase; any platform)
// dpapi envelope:  one-line JSON {"dpapi":true,"v":1,"data":"<b64 DPAPI blob over a legacy raw key>"}
function parseStored(str) {
  if (!str) return null;
  const s = String(str).trim();
  if (s.startsWith('{')) {
    let o = null;
    try { o = JSON.parse(s); } catch {}
    if (o && o.dpapi === true) return { dpapi: true, v: o.v, data: String(o.data ?? '') };
    if (o && o.wrapped) return { wrapped: true, blob: o };
  }
  return { wrapped: false, key: Buffer.from(s, 'base64') };
}

const isWrappedStored = (s) => { try { const o = JSON.parse(s); return !!(o && o.wrapped); } catch { return false; } };

/** Wrap the inner string into a DPAPI envelope. Throws before anything is written if DPAPI is unavailable. */
function dpapiEnvelope(inner) {
  return JSON.stringify({ dpapi: true, v: 1, data: dpapiCall('protect', String(inner)) });
}

// ---- stored item I/O -------------------------------------------------------------------
// readStored returns the stored string exactly as written: for dpapi mode that is the envelope
// (a cheap file read — the DPAPI decrypt happens only where the key itself is needed).
function readStored(mode, account) {
  if (mode === 'keychain') {
    try {
      const out = execFileSync('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return out || null;
    } catch { return null; }
  }
  try { return fs.readFileSync(keyFile(), 'utf8').trim(); } catch { return null; }
}

/** Write the stored string byte-for-byte (no DPAPI transformation). Used for exact restores. */
function writeStoredRaw(mode, account, raw) {
  if (mode === 'keychain') {
    // add-generic-password -U updates an existing item in place (no delete-then-add window in which a
    // failed add would leave the vault without its key).
    const { args, input } = keychainWriteCommand(raw, account);
    execFileSync('security', args, { input, stdio: ['pipe', 'ignore', 'ignore'] });
  } else {
    replaceFile(keyFile(), raw);   // without this file the vault can't be opened, so it is never half written
  }
}

/** Write a key value (base64 raw key or wrapped blob). In dpapi mode a bare key is DPAPI-protected
 * first — DPAPI being unavailable refuses the write instead of ever writing a plaintext key. */
function writeStored(mode, account, value) {
  writeStoredRaw(mode, account, mode === 'dpapi' && !isWrappedStored(value) ? dpapiEnvelope(value) : value);
}

/** The stored string as the legacy code sees it: for dpapi mode the envelope is decrypted here.
 * Throws the DPAPI message when the envelope cannot be decrypted on this machine/profile. */
function readStoredInner(mode, account) {
  const raw = readStored(mode, account);
  const s = parseStored(raw);
  if (!s?.dpapi) return raw;
  return dpapiCall('unprotect', s.data);
}

/** Verify Windows replacements off to the side so an interrupted write cannot truncate the live key. */
function replaceWindowsKey(account, value, expected) {
  const file = keyFile();
  const staged = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const wrapped = isWrappedStored(value);
  try {
    const fd = fs.openSync(staged, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, wrapped ? value : dpapiEnvelope(value));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    const back = fs.readFileSync(staged, 'utf8');
    const envelope = wrapped ? null : parseStored(back);
    const verified = wrapped ? back === value : envelope?.dpapi && dpapiCall('unprotect', envelope.data) === value;
    if (!verified) throw new Error('read-back mismatch');
    if (readStored('dpapi', account) !== expected) throw new Error('key storage changed during verification');
    fs.renameSync(staged, file);
  } finally {
    try { fs.rmSync(staged, { force: true }); } catch {}
  }
}

function writeStoredVerified(mode, account, value, previous = readStored(mode, account)) {
  if (mode === 'dpapi') {
    try {
      replaceWindowsKey(account, value, previous);
    } catch {
      throw new Error('Could not update the vault key safely. The replacement was not installed.');
    }
  } else {
    try {
      writeStored(mode, account, value);
      if (readStored(mode, account) !== value) throw new Error('read-back mismatch');
    } catch {
      if (previous != null) { try { writeStoredRaw(mode, account, previous); } catch {} }
      throw new Error('Could not update the vault key safely. Your previous key was left in place.');
    }
  }
  invalidateProtection(mode);
}

const FULL_TAG = { authTagLength: 16 };   // without this, Node also accepts a tag that was cut short
const aad = (h) => Buffer.from(JSON.stringify({ wrapped: true, v: h.v, kdf: h.kdf }));

/** Wrap a 32-byte data key with a passphrase → a JSON string (no raw key bytes in it). */
export function wrapKey(key, passphrase) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Data key must be 32 bytes');
  if (!passphrase || String(passphrase).length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters`);
  const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const header = { wrapped: true, v: 1, kdf: { name: 'scrypt', N: KDF.N, r: KDF.r, p: KDF.p, salt: salt.toString('base64') } };
  const dk = crypto.scryptSync(String(passphrase).normalize('NFKC'), salt, 32, KDF);
  const c = crypto.createCipheriv('aes-256-gcm', dk, iv); c.setAAD(aad(header));
  const data = Buffer.concat([c.update(key), c.final()]);
  return JSON.stringify({ ...header, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}

/** Unwrap → the 32-byte data key, or throw WRONG_PASSPHRASE. */
export function unwrapKey(blob, passphrase) {
  const b = typeof blob === 'string' ? JSON.parse(blob) : blob;
  if (!b?.wrapped || b.kdf?.name !== 'scrypt') throw new Error('Not a wrapped data key');
  const N = Number(b.kdf.N), r = Number(b.kdf.r), p = Number(b.kdf.p);
  if (!(N >= 2 ** 14 && N <= 2 ** 20 && r >= 1 && r <= 16 && p >= 1 && p <= 4)) throw new Error('Unsupported wrap settings');
  const dk = crypto.scryptSync(String(passphrase ?? '').normalize('NFKC'), Buffer.from(b.kdf.salt, 'base64'), 32, { N, r, p, maxmem: KDF.maxmem });
  const d = crypto.createDecipheriv('aes-256-gcm', dk, Buffer.from(b.iv, 'base64'), FULL_TAG);
  d.setAAD(aad(b)); d.setAuthTag(Buffer.from(b.tag, 'base64'));
  let key;
  try { key = Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]); } catch { throw new Error(WRONG_PASSPHRASE); }
  if (key.length !== 32) throw new Error(WRONG_PASSPHRASE);
  return key;
}

export const MIN_PASSPHRASE = 10;

// Remembered per keystore + profile folder. Reading the item on macOS spawns `security` (~20 ms, and a
// Keychain read), and the app asks on every IPC call, so it's read once and updated only by our own writes.
const protectionCache = new Map();

/** How the current profile's data key is protected: 'passphrase' (wrapped, any platform),
 * 'keychain' (raw in the macOS Keychain), 'dpapi' (raw, Windows-protected), 'file' (raw in a
 * plain file — unprotected; on Windows this is a ≤ 0.3.12 vault that migrates on next open)
 * or 'none' (no vault yet). Answers from the stored item only: a DPAPI envelope is not decrypted here. */
export function keyProtection() {
  const mode = keystoreMode();
  const slot = `${mode}|${home()}`;
  if (protectionCache.has(slot)) return protectionCache.get(slot);
  const s = parseStored(readStored(mode, keychainAccount()));
  const r = !s ? 'none'
    : s.dpapi ? 'dpapi'
    : s.wrapped ? 'passphrase'
    : mode === 'dpapi' ? 'file'      // legacy bare key: honest label until the automatic migration
    : mode === 'file' ? 'file'
    : 'keychain';
  if (r !== 'none') protectionCache.set(slot, r);   // "none" isn't remembered: a key may be created next
  return r;
}

function invalidateProtection(mode) { protectionCache.delete(`${mode}|${home()}`); }

/** Opaque marker for the stored data-key item. MCP uses it to reject a long-lived
 * process if the app turns passphrase protection on/off or changes the passphrase. */
export function keyStorageFingerprint() {
  const stored = readStored(keystoreMode(), keychainAccount());
  return crypto.createHash('sha256').update(String(stored ?? '')).digest('hex');
}

/** Is the current profile's key cached (i.e. unlocked / available without a passphrase prompt)? */
export function keyAvailable() { return cached.has(`${keystoreMode()}|${home()}`); }

/**
 * Returns the data key. A new key is only created when `allowCreate` is true
 * (i.e. no vault exists yet) so a locked/unavailable keychain can never cause
 * an existing vault to be orphaned by a fresh key. For a passphrase-wrapped
 * profile a `passphrase` is required (unless the key is already cached), and a
 * missing one throws PASSPHRASE_REQUIRED rather than creating a fresh key.
 */
export function getDataKey({ allowCreate, passphrase } = {}) {
  const mode = keystoreMode();
  const slot = `${mode}|${home()}`;
  if (cached.has(slot)) return cached.get(slot);
  const account = keychainAccount();
  const raw = readStored(mode, account);
  const stored = parseStored(raw);
  let key;
  if (stored?.dpapi) {
    const innerKey = parseStored(dpapiCall('unprotect', stored.data))?.key;
    if (innerKey?.length !== 32) throw new Error('Vault key storage is corrupt (the DPAPI envelope does not hold a data key)');
    key = innerKey;
  } else if (stored?.wrapped) {
    if (passphrase == null) throw new Error(PASSPHRASE_REQUIRED);
    key = unwrapKey(stored.blob, passphrase);      // throws WRONG_PASSPHRASE
  } else if (stored) {
    key = stored.key;
    maybeMigrateToDpapi(mode, account, stored, raw);
  } else {
    if (!allowCreate) {
      throw new Error(mode === 'keychain'
        ? `Vault exists but its key could not be read from the macOS Keychain (item "InfinityKeys Vault", account "${account}"). Unlock the keychain and retry.`
        : `Vault exists but ${keyFile()} is missing.`);
    }
    key = crypto.randomBytes(32);
    writeStored(mode, account, key.toString('base64'));   // dpapi mode: refuses instead of writing plaintext
  }
  if (key.length !== 32) throw new Error('Vault data key has the wrong length');
  cached.set(slot, key);
  return key;
}

export const DPAPI_MIGRATION_REQUIRED = 'DPAPI_MIGRATION_REQUIRED';
export const DPAPI_MIGRATION_MESSAGE = 'Windows could not protect the vault key. The vault is locked and the gateway is off. Keep the existing vault files. Fully quit InfinityKeys, sign in to the original Windows account, and reopen to retry.';

// Windows migration: a ≤ 0.3.12 vault holds a bare base64 key in master.key. Re-protect that
// exact string into a DPAPI envelope (write → read back → decrypt → compare) before the legacy
// file is retired. On any failure preserve the legacy file, but do not return or cache the key.
// A wrapped (passphrase) vault needs no migration because its blob is already ciphertext.
function maybeMigrateToDpapi(mode, account, stored, raw) {
  if (mode !== 'dpapi' || !stored || stored.dpapi || stored.wrapped) return;
  try {
    if (stored.key.length !== 32) throw new Error('Vault data key has the wrong length');
    writeStoredVerified(mode, account, raw, raw);
  } catch {
    throw Object.assign(new Error(DPAPI_MIGRATION_MESSAGE), { code: DPAPI_MIGRATION_REQUIRED });
  }
}

/** Turn the passphrase on for the current profile. Needs the key available (unlocked) first. */
export function enablePassphrase(passphrase) {
  if (keyProtection() === 'passphrase') throw new Error('This profile already uses a passphrase');
  const key = getDataKey({ allowCreate: false });          // the current raw key
  writeStoredVerified(keystoreMode(), keychainAccount(), wrapKey(key, passphrase));
  cached.set(`${keystoreMode()}|${home()}`, key);          // stays unlocked
  return true;
}

/** Turn the passphrase off (store the raw key again). Needs the current passphrase. */
export function disablePassphrase(passphrase) {
  const mode = keystoreMode();
  const stored = parseStored(readStoredInner(mode, keychainAccount()));
  if (!stored?.wrapped) throw new Error('This profile does not use a passphrase');
  const key = unwrapKey(stored.blob, passphrase);          // verifies the passphrase
  writeStoredVerified(mode, keychainAccount(), key.toString('base64'));
  cached.set(`${mode}|${home()}`, key);
  return true;
}

export function changePassphrase(oldPassphrase, newPassphrase) {
  const stored = parseStored(readStoredInner(keystoreMode(), keychainAccount()));
  if (!stored?.wrapped) throw new Error('This profile does not use a passphrase');
  const key = unwrapKey(stored.blob, oldPassphrase);
  writeStoredVerified(keystoreMode(), keychainAccount(), wrapKey(key, newPassphrase));
  cached.set(`${keystoreMode()}|${home()}`, key);
  return true;
}

/** Unlock a wrapped profile: cache the data key for later reads. Throws WRONG_PASSPHRASE / PASSPHRASE_REQUIRED. */
export function unlockWithPassphrase(passphrase) { return !!getDataKey({ allowCreate: false, passphrase }); }

/**
 * For the CLI and the MCP server (separate processes from the app): unlock a passphrase-wrapped
 * profile from INFINITYKEYS_PASSPHRASE. Returns 'not-wrapped' | 'unlocked' | 'needs-passphrase' | 'wrong'.
 * Note: an env var is readable by anything that can read this process's environment, so for an MCP
 * server it protects against *other* processes, not against the agent host that launched it.
 */
export function unlockFromEnv(env = process.env) {
  if (keyProtection() !== 'passphrase') return 'not-wrapped';
  if (keyAvailable()) return 'unlocked';
  const p = env.INFINITYKEYS_PASSPHRASE;
  if (!p) return 'needs-passphrase';
  try { unlockWithPassphrase(p); return 'unlocked'; }
  catch (e) { if (e.message === WRONG_PASSPHRASE) return 'wrong'; throw e; }
}

/** Forget the current profile's cached data key (so the next read needs the passphrase again). */
export function lockVaultKey() { cached.delete(`${keystoreMode()}|${home()}`); }

/**
 * argv + stdin for storing an item. `security -i` reads the command from stdin, so the value
 * never appears in the process list (ps). The value is either a base64 data key or a wrapped
 * JSON blob; both are quoted for the shell that `security -i` runs.
 */
export function keychainWriteCommand(value, account = ACCOUNT) {
  if (!/^infinitykeys-data-key(\.[a-z0-9][a-z0-9-]{0,39})?$/.test(account)) throw new Error('Bad Keychain account');
  const v = String(value);
  if (/[\n\r]/.test(v)) throw new Error('Stored value must be one line');
  const label = account === ACCOUNT ? 'InfinityKeys vault data key' : `InfinityKeys vault data key (profile ${account.slice(ACCOUNT.length + 1)})`;
  // -w takes one shell token; wrap in single quotes and escape any single quote in the JSON blob.
  const quoted = `'${v.replace(/'/g, `'\\''`)}'`;
  return { args: ['-i'], input: `add-generic-password -s "${SERVICE}" -a ${account} -w ${quoted} -j "${label}" -U\n` };
}
// Back-compat alias (older callers / tests).
export const keychainAddCommand = (b64, account = ACCOUNT) => {
  if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw new Error('Data key must be base64');
  return keychainWriteCommand(b64, account);
};

export function resetKeyCache() { cached.clear(); protectionCache.clear(); }

export function encrypt(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return JSON.stringify({ v: 1, alg: 'aes-256-gcm', iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
}

export function decrypt(blob, key) {
  const { iv, tag, data } = JSON.parse(blob);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), FULL_TAG);
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
