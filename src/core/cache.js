// Opt-in response cache for identical, non-streaming gateway requests.
// Entries live in ~/.infinitykeys/cache/<sha256>.json with a TTL and a total size cap.
// Each entry is encrypted with the vault's data key: responses and key names are not left readable on disk.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cacheDir, cacheStatsFile } from './paths.js';
import { getDataKey, encrypt, decrypt } from './crypto.js';

const dataKey = () => getDataKey({ allowCreate: false });

export const DEFAULT_CACHE = { enabled: false, ttlSeconds: 3600, maxMb: 50 };

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

export function cacheKey({ scope = 'master', route, path: p, body }) {
  const material = `${scope}\n${route}\n${p}\n${canonical(body)}`;
  try { return crypto.createHmac('sha256', dataKey()).update(material).digest('hex'); }
  catch { return crypto.createHash('sha256').update(material).digest('hex'); }
}

/** Requests that must never be cached: streaming, explicit opt-out headers or body flag. */
export function cacheable({ method, headers = {}, body }) {
  if (method !== 'POST' || !body || typeof body !== 'object') return false;
  if (body.stream === true) return false;
  if (body.cache === false || body.infinitykeys_cache === false) return false;
  const cc = String(headers['cache-control'] || '').toLowerCase();
  if (/no-cache|no-store/.test(cc)) return false;
  if (/^(off|no|bypass|false|0)$/i.test(String(headers['x-infinitykeys-cache'] || ''))) return false;
  return true;
}

function readStats() { try { return JSON.parse(fs.readFileSync(cacheStatsFile(), 'utf8')); } catch { return { hits: 0, misses: 0, stores: 0, since: new Date().toISOString() }; } }
function bump(field) {
  const s = readStats(); s[field] = (s[field] || 0) + 1;
  try { fs.writeFileSync(cacheStatsFile(), JSON.stringify(s), { mode: 0o600 }); } catch {}
}

export function cacheGet(key, ttlSeconds, now = Date.now()) {
  const f = path.join(cacheDir(), `${key}.json`);
  try {
    let e;
    try { e = JSON.parse(decrypt(fs.readFileSync(f, 'utf8'), dataKey())); }
    catch (err) { fs.rmSync(f, { force: true }); throw err; }   // unreadable (or from before entries were encrypted): drop it
    if (now - e.storedAt > ttlSeconds * 1000) { fs.rmSync(f, { force: true }); bump('misses'); return null; }
    bump('hits');
    return { status: e.status, headers: e.headers, body: Buffer.from(e.body, 'base64'), meta: e.meta };
  } catch { bump('misses'); return null; }
}

export function cachePut(key, { status, headers, body, meta }, maxMb = DEFAULT_CACHE.maxMb, now = Date.now()) {
  const max = Math.max(1, Number(maxMb) || DEFAULT_CACHE.maxMb) * 1024 * 1024;
  if (body.length > max / 4) return false;   // don't let one response take over the cache
  const dir = cacheDir();
  let sealedEntry;
  try { sealedEntry = encrypt(JSON.stringify({ storedAt: now, status, headers, body: body.toString('base64'), meta }), dataKey()); } catch { return false; }   // no vault key: cache nothing
  fs.writeFileSync(path.join(dir, `${key}.json`), sealedEntry, { mode: 0o600 });
  bump('stores');
  // Evict oldest entries until under the cap.
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => {
    const st = fs.statSync(path.join(dir, f)); return { f, size: st.size, t: st.mtimeMs };
  }).sort((a, b) => a.t - b.t);
  let total = files.reduce((n, x) => n + x.size, 0);
  for (const x of files) { if (total <= max) break; fs.rmSync(path.join(dir, x.f), { force: true }); total -= x.size; }
  return true;
}

export function cacheStats() {
  const s = readStats();
  let entries = 0; let bytes = 0;
  try { for (const f of fs.readdirSync(cacheDir())) { if (f.endsWith('.json')) { entries++; bytes += fs.statSync(path.join(cacheDir(), f)).size; } } } catch {}
  const lookups = (s.hits || 0) + (s.misses || 0);
  return { ...s, entries, bytes, hitRate: lookups ? s.hits / lookups : 0 };
}

export function cacheClear({ resetStats = false } = {}) {
  let removed = 0;
  for (const f of fs.readdirSync(cacheDir())) { if (f.endsWith('.json')) { fs.rmSync(path.join(cacheDir(), f), { force: true }); removed++; } }
  if (resetStats) fs.rmSync(cacheStatsFile(), { force: true });
  return removed;
}
