// Vault encryption: AES-256-GCM with a random 32-byte data key.
// The data key lives in the macOS Keychain (via /usr/bin/security) so the
// desktop app, the MCP server and the CLI can all open the vault without a
// password prompt. Elsewhere (or INFINITYKEYS_KEYSTORE=file) it lives in a 0600 file.
//
// Optional passphrase wrap (opt-in, per profile): the stored item can instead be a
// scrypt+AES-256-GCM *wrapped* copy of the data key. The Keychain/file then holds only
// ciphertext, so a process that reads the Keychain can't open the vault without the
// passphrase (held in memory after unlock). The data key itself never changes, so
// vault.enc is never re-encrypted when you turn the passphrase on or off.
//
// Limitation without the passphrase (see SECURITY.md): because /usr/bin/security creates the
// item, it is not bound to the InfinityKeys app. Any process running as you can read a *raw*
// (unwrapped) item while the login keychain is unlocked, and with it decrypt vault.enc. Turning
// on the passphrase closes that. The key is passed to `security` on stdin, never on the command line.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { keyFile, home, profileId, DEFAULT_PROFILE, validProfileId } from './paths.js';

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
  return process.platform === 'darwin' ? 'keychain' : 'file';
}
export { keystoreMode };

// ---- stored item: a base64 raw key (legacy) OR a JSON wrapped blob -------------------
function parseStored(str) {
  if (!str) return null;
  const s = String(str).trim();
  if (s.startsWith('{')) { try { const o = JSON.parse(s); if (o && o.wrapped) return { wrapped: true, blob: o }; } catch {} }
  return { wrapped: false, key: Buffer.from(s, 'base64') };
}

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

function writeStored(mode, account, value) {
  if (mode === 'keychain') {
    // add-generic-password -U updates an existing item in place (no delete-then-add window in which a
    // failed add would leave the vault without its key).
    const { args, input } = keychainWriteCommand(value, account);
    execFileSync('security', args, { input, stdio: ['pipe', 'ignore', 'ignore'] });
  } else {
    fs.writeFileSync(keyFile(), value, { mode: 0o600 });
  }
}

/**
 * Replace the stored item, then read it back. If the write or the read-back fails, put the previous
 * value back and throw, so a failed change can never leave the vault without its key.
 */
function writeStoredVerified(mode, account, value) {
  const previous = readStored(mode, account);
  try {
    writeStored(mode, account, value);
    if (readStored(mode, account) !== value) throw new Error('read-back mismatch');
  } catch {
    if (previous != null) { try { writeStored(mode, account, previous); } catch {} }
    throw new Error('Could not update the vault key safely. Your previous key was left in place.');
  }
}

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
  const d = crypto.createDecipheriv('aes-256-gcm', dk, Buffer.from(b.iv, 'base64'));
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

/** How the current profile's data key is protected: 'passphrase', 'keychain' (raw) or 'none' (no vault yet). */
export function keyProtection() {
  const slot = `${keystoreMode()}|${home()}`;
  if (protectionCache.has(slot)) return protectionCache.get(slot);
  const s = parseStored(readStored(keystoreMode(), keychainAccount()));
  const r = !s ? 'none' : s.wrapped ? 'passphrase' : 'keychain';
  if (r !== 'none') protectionCache.set(slot, r);   // "none" isn't remembered: a key may be created next
  return r;
}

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
  const stored = parseStored(readStored(mode, account));
  let key;
  if (stored?.wrapped) {
    if (passphrase == null) throw new Error(PASSPHRASE_REQUIRED);
    key = unwrapKey(stored.blob, passphrase);      // throws WRONG_PASSPHRASE
  } else if (stored) {
    key = stored.key;
  } else {
    if (!allowCreate) {
      throw new Error(mode === 'keychain'
        ? `Vault exists but its key could not be read from the macOS Keychain (item "InfinityKeys Vault", account "${account}"). Unlock the keychain and retry.`
        : `Vault exists but ${keyFile()} is missing.`);
    }
    key = crypto.randomBytes(32);
    writeStored(mode, account, key.toString('base64'));
  }
  if (key.length !== 32) throw new Error('Vault data key has the wrong length');
  cached.set(slot, key);
  return key;
}

/** Turn the passphrase on for the current profile. Needs the key available (unlocked) first. */
export function enablePassphrase(passphrase) {
  if (keyProtection() === 'passphrase') throw new Error('This profile already uses a passphrase');
  const key = getDataKey({ allowCreate: false });          // the current raw key
  writeStoredVerified(keystoreMode(), keychainAccount(), wrapKey(key, passphrase));
  protectionCache.set(`${keystoreMode()}|${home()}`, 'passphrase');
  cached.set(`${keystoreMode()}|${home()}`, key);          // stays unlocked
  return true;
}

/** Turn the passphrase off (store the raw key again). Needs the current passphrase. */
export function disablePassphrase(passphrase) {
  const stored = parseStored(readStored(keystoreMode(), keychainAccount()));
  if (!stored?.wrapped) throw new Error('This profile does not use a passphrase');
  const key = unwrapKey(stored.blob, passphrase);          // verifies the passphrase
  writeStoredVerified(keystoreMode(), keychainAccount(), key.toString('base64'));
  protectionCache.set(`${keystoreMode()}|${home()}`, 'keychain');
  cached.set(`${keystoreMode()}|${home()}`, key);
  return true;
}

export function changePassphrase(oldPassphrase, newPassphrase) {
  const stored = parseStored(readStored(keystoreMode(), keychainAccount()));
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
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
