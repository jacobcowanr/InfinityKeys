// Profile index (profiles.json in the data root). Names, ids and a few non-secret facts only.
// Every profile has its own folder, vault, settings, theme, universal key, scoped keys, audit log,
// Keychain item and lock; this file only says which profiles exist and which one the app last used.
//
// Migration from a single-vault install is non-destructive: the first run writes profiles.json with a
// "Default" profile whose folder IS the existing data root. Nothing is moved, renamed or re-encrypted,
// and the existing Keychain item keeps working.
import { forgetPerformance } from './performance.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { baseHome, profilesIndexFile, profileDir, validProfileId, DEFAULT_PROFILE, setActiveProfile } from './paths.js';

export const MAX_PROFILES = 20;
const NAME_MAX = 40;

function defaultEntry() { return { id: DEFAULT_PROFILE, name: 'Default', createdAt: null, legacy: true }; }
function freshIndex() { return { version: 1, active: DEFAULT_PROFILE, profiles: [defaultEntry()] }; }

function writeIndex(idx) {
  const file = profilesIndexFile();
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, JSON.stringify(idx, null, 2) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  return idx;
}

/** Keep only well-formed entries; the default profile always exists; "active" always points at a real profile. */
function sanitize(raw) {
  const out = freshIndex();
  const seen = new Set([DEFAULT_PROFILE]);
  for (const p of Array.isArray(raw?.profiles) ? raw.profiles : []) {
    if (!p || !validProfileId(p.id)) continue;
    const name = cleanName(p.name, { quiet: true }) || p.id;
    if (p.id === DEFAULT_PROFILE) { out.profiles[0] = { ...defaultEntry(), ...pick(p), name }; continue; }
    if (seen.has(p.id) || !fs.existsSync(profileDir(p.id))) continue;
    seen.add(p.id); out.profiles.push({ id: p.id, name, createdAt: p.createdAt || null, ...pick(p) });
  }
  out.active = seen.has(raw?.active) ? raw.active : DEFAULT_PROFILE;
  return out;
}
function pick(p) {
  const o = {};
  if (Number.isInteger(p.keyCount) && p.keyCount >= 0) o.keyCount = p.keyCount;
  if (typeof p.hasPasscode === 'boolean') o.hasPasscode = p.hasPasscode;
  return o;
}

export function cleanName(name, { quiet = false } = {}) {
  const n = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!n || n.length > NAME_MAX) { if (quiet) return ''; throw new Error(`Use a profile name of 1–${NAME_MAX} characters`); }
  return n;
}

/** Reads the index without writing anything. A missing index means "just the Default profile". */
export function readIndex() {
  const file = profilesIndexFile();
  if (!fs.existsSync(file)) return freshIndex();
  try { return sanitize(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch { return rebuildIndex(); }
}

/** A damaged index is kept aside and rebuilt from the profile folders that exist. */
function rebuildIndex() {
  const file = profilesIndexFile();
  try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
  const idx = freshIndex();
  const dir = path.join(baseHome(), 'profiles');
  for (const id of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    if (validProfileId(id) && id !== DEFAULT_PROFILE && fs.statSync(path.join(dir, id)).isDirectory()) idx.profiles.push({ id, name: id, createdAt: null });
  }
  return writeIndex(idx);
}

/** First-run migration: write profiles.json if it's missing. Never touches vault files. Returns the index. */
export function ensureIndex() {
  if (fs.existsSync(profilesIndexFile())) {
    const idx = readIndex();
    return writeIfChanged(idx);
  }
  return writeIndex(freshIndex());
}
function writeIfChanged(idx) {
  try { if (fs.readFileSync(profilesIndexFile(), 'utf8') === JSON.stringify(idx, null, 2) + '\n') return idx; } catch {}
  return writeIndex(idx);
}

export function listProfiles() { const idx = readIndex(); return { active: idx.active, profiles: idx.profiles }; }

export function getProfile(id) { return readIndex().profiles.find(p => p.id === id) || null; }

function slug(name) { return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'profile'; }

export function createProfile(name) {
  const n = cleanName(name);
  const idx = ensureIndex();
  if (idx.profiles.length >= MAX_PROFILES) throw new Error(`At most ${MAX_PROFILES} profiles`);
  if (idx.profiles.some(p => p.name.toLowerCase() === n.toLowerCase())) throw new Error(`A profile named "${n}" already exists`);
  let id;
  do { id = `${slug(n)}-${crypto.randomBytes(3).toString('hex')}`; } while (idx.profiles.some(p => p.id === id) || fs.existsSync(profileDir(id)));
  fs.mkdirSync(profileDir(id), { recursive: true, mode: 0o700 });
  const entry = { id, name: n, createdAt: new Date().toISOString(), keyCount: 0, hasPasscode: false };
  idx.profiles.push(entry);
  writeIndex(idx);
  return entry;
}

export function renameProfile(id, name) {
  const n = cleanName(name);
  const idx = ensureIndex();
  const p = idx.profiles.find(x => x.id === id); if (!p) throw new Error('Profile not found');
  if (idx.profiles.some(x => x.id !== id && x.name.toLowerCase() === n.toLowerCase())) throw new Error(`A profile named "${n}" already exists`);
  p.name = n; writeIndex(idx); return p;
}

/**
 * Removes a profile from the index and moves its folder to <root>/deleted-profiles/<id>-<time>/ (recoverable;
 * nothing is shredded). The Default profile and the active profile can't be deleted.
 */
export function deleteProfile(id, { active } = {}) {
  if (id === DEFAULT_PROFILE) throw new Error("The Default profile can't be deleted");
  const idx = ensureIndex();
  if (id === (active || idx.active)) throw new Error('Switch to another profile before deleting this one');
  const p = idx.profiles.find(x => x.id === id); if (!p) throw new Error('Profile not found');
  const trash = path.join(baseHome(), 'deleted-profiles');
  fs.mkdirSync(trash, { recursive: true, mode: 0o700 });
  const dest = path.join(trash, `${id}-${Date.now()}`);
  forgetPerformance(path.join(profileDir(id), 'performance.json'));   // response times don't follow a profile into the bin
  if (fs.existsSync(profileDir(id))) fs.renameSync(profileDir(id), dest);
  idx.profiles = idx.profiles.filter(x => x.id !== id);
  writeIndex(idx);
  return { id, movedTo: dest };
}

/** Records the active profile in the index and pins this process to it. */
export function switchProfile(id) {
  const idx = ensureIndex();
  if (!idx.profiles.some(p => p.id === id)) throw new Error('Profile not found');
  if (idx.active !== id) { idx.active = id; writeIndex(idx); }
  setActiveProfile(id);
  return id;
}

/** Non-secret facts shown in the picker (key count, whether a passcode guards it). */
export function noteProfileFacts(id, facts = {}) {
  const idx = readIndex();
  const p = idx.profiles.find(x => x.id === id); if (!p) return;
  const next = { ...p, ...pick(facts) };
  if (JSON.stringify(next) === JSON.stringify(p)) return;
  Object.assign(p, next);
  writeIndex(idx);
}

/**
 * Picks the profile for a CLI or MCP process: --profile <id|name> beats INFINITYKEYS_PROFILE beats the
 * active profile. Unknown profiles are an error (never silently created). Pins the process to it.
 */
export function resolveProfileArg(argv = process.argv, env = process.env) {
  let want = null;
  const delimiter = argv.indexOf('--');
  const own = delimiter < 0 ? argv : argv.slice(0, delimiter);
  const i = own.findIndex(a => a === '--profile' || a.startsWith('--profile='));
  if (i >= 0) want = own[i].includes('=') ? own[i].split('=').slice(1).join('=') : own[i + 1];
  if (!want && env.INFINITYKEYS_PROFILE) want = env.INFINITYKEYS_PROFILE;
  const idx = readIndex();
  if (!want) { setActiveProfile(idx.active); return idx.active; }
  const p = idx.profiles.find(x => x.id === want) || idx.profiles.find(x => x.name.toLowerCase() === String(want).toLowerCase());
  if (!p) throw new Error(`There is no InfinityKeys profile "${String(want).slice(0, 60)}". Profiles: ${idx.profiles.map(x => x.name).join(', ')}`);
  setActiveProfile(p.id);
  return p.id;
}

/** argv without the --profile flag (so the CLI's own argument parsing is unchanged). */
export function stripProfileArg(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--') { out.push(...argv.slice(i)); break; } // child arguments belong to the launched tool
    if (argv[i] === '--profile') { if (argv[i + 1] !== '--') i++; continue; }
    if (argv[i].startsWith('--profile=')) continue;
    out.push(argv[i]);
  }
  return out;
}
