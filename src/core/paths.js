import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Profiles: one install, several people. The data root (~/.infinitykeys, or INFINITYKEYS_HOME) holds
// profiles.json (an index with names only, never a secret). The "default" profile keeps the original
// layout in the root itself, so existing installs keep working with nothing moved; every other profile
// lives in <root>/profiles/<id>/ with its own vault, settings, logs and Keychain item.
export const DEFAULT_PROFILE = 'default';
export const PROFILE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The data root shared by every profile. Read from the env each call so tests can point elsewhere. */
export function baseHome() {
  const dir = process.env.INFINITYKEYS_HOME || path.join(os.homedir(), '.infinitykeys');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export const profilesIndexFile = () => path.join(baseHome(), 'profiles.json');

export function validProfileId(id) { return typeof id === 'string' && PROFILE_ID_RE.test(id); }

export function profileDir(id) {
  if (!validProfileId(id)) throw new Error(`Invalid profile id "${String(id).slice(0, 60)}"`);
  return id === DEFAULT_PROFILE ? baseHome() : path.join(baseHome(), 'profiles', id);
}

function indexedActive() {
  try { const a = JSON.parse(fs.readFileSync(profilesIndexFile(), 'utf8')).active; return validProfileId(a) ? a : DEFAULT_PROFILE; }
  catch { return DEFAULT_PROFILE; }
}

// The process picks its profile once (the app at launch and on switch, the CLI/MCP from --profile,
// INFINITYKEYS_PROFILE or the active profile at start) and pins it here, so a switch in the app never
// changes the vault under a running MCP server.
let pinned = null;
export function setActiveProfile(id) {
  if (id !== null && !validProfileId(id)) throw new Error(`Invalid profile id "${String(id).slice(0, 60)}"`);
  pinned = id;
}

/** pinned > INFINITYKEYS_PROFILE > profiles.json "active" > default */
export function profileId() {
  if (pinned) return pinned;
  const env = process.env.INFINITYKEYS_PROFILE;
  if (env) { if (!validProfileId(env)) throw new Error(`Invalid INFINITYKEYS_PROFILE "${env.slice(0, 60)}"`); return env; }
  return indexedActive();
}

/** Replaces a private file in one step. When the new copy can't be written in full (a full disk), this fails and the old file stays as it was. */
export function replaceFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
    // writeFileSync goes on until every byte is out; writeSync may stop early and only say so in its return value.
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch {} throw e; }
}

/** Where a file really is: a link (a dotfiles folder, a synced folder) is followed, so replacing the file keeps the link. */
export function throughLink(file) { try { return fs.realpathSync(file); } catch { return path.resolve(file); } }

/** The current profile's data folder. A non-default profile must already exist (it is never created here). */
export function home() {
  const id = profileId();
  const dir = profileDir(id);
  if (id !== DEFAULT_PROFILE && !fs.existsSync(dir)) throw new Error(`There is no InfinityKeys profile "${id}".`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export const vaultFile = () => path.join(home(), 'vault.enc');
export const lockFile = () => path.join(home(), 'vault.lock');
export const keyFile = () => path.join(home(), 'master.key');
export const providersCacheFile = () => path.join(home(), 'providers-cache.json');
export const gatewayLogFile = () => path.join(home(), 'gateway-log.jsonl');
export const mcpConfigFile = () => path.join(home(), 'mcp.json');
export const bundledProvidersFile = () => path.join(APP_ROOT, 'data', 'providers.json');
export const bundledStorageFile = () => path.join(APP_ROOT, 'data', 'storage.json');
export const mcpServerScript = () => path.join(APP_ROOT, 'src', 'mcp', 'server.js');
export const usageFile = () => path.join(home(), 'usage.json');
export const performanceFile = () => path.join(home(), 'performance.json');
export const serverUseFile = () => path.join(home(), 'server-use.json');
export const auditFile = () => path.join(home(), 'audit.jsonl');
export const remoteAuditFile = () => path.join(home(), 'audit-remote.jsonl');
export const cacheDir = () => { const d = path.join(home(), 'cache'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
export const cacheStatsFile = () => path.join(home(), 'cache-stats.json');
export const remindersStateFile = () => path.join(home(), 'reminders-state.json');
export const pricingFile = () => path.join(APP_ROOT, 'data', 'pricing.json');
