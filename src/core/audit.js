// Append-only audit trail (~/.infinitykeys/audit.jsonl): who used which key,
// when, tokens, cost and outcome. Never contains secrets. When the file passes
// the size cap it is rotated to audit.1.jsonl (one old file is kept).
// Remote connection entries go to audit-remote.jsonl and rotate there, so a busy
// relay connection can never push local key-use entries out of the local trail.
import fs from 'node:fs';
import { auditFile, remoteAuditFile } from './paths.js';

export const AUDIT_MAX_BYTES = 5 * 1024 * 1024;
const rotated = (file) => file.replace(/\.jsonl$/, '.1.jsonl');
const trail = (file) => [...readLines(rotated(file)), ...readLines(file)];
const FORBIDDEN = /secret|password|authorization|api[-_]?key|token$/i;
const SECRETISH = /\b(sk-[A-Za-z0-9_-]{8,}|ik-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{20,}|xai-[A-Za-z0-9]{8,})/g;

function clean(entry) {
  const out = {};
  for (const [k, v] of Object.entries(entry)) {
    if (FORBIDDEN.test(k) && !/^tokens(In|Out)$/.test(k)) continue;   // never store secret-looking fields
    if (typeof v === 'string') out[k] = v.replace(SECRETISH, m => `${m.slice(0, 4)}…[redacted]`).slice(0, 500);
    else if (Array.isArray(v)) out[k] = v.slice(0, 20).map(x => (x && typeof x === 'object' ? clean(x) : x));
    else if (v && typeof v === 'object') out[k] = clean(v);
    else out[k] = v;
  }
  return out;
}

export function appendAudit(entry, { maxBytes = AUDIT_MAX_BYTES, remote = false } = {}) {
  const e = clean({ at: new Date().toISOString(), ...entry });
  const file = remote ? remoteAuditFile() : auditFile();
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > maxBytes) fs.renameSync(file, rotated(file));
    fs.appendFileSync(file, JSON.stringify(e) + '\n', { mode: 0o600 });
  } catch {}
  return e;
}

function readLines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { return []; }
}

/**
 * Search newest-first. filters: { q, agent, provider, keyId, event, status: 'ok'|'error'|<http code>, since, until, limit }
 */
export function searchAudit(filters = {}) {
  const { q, agent, provider, keyId, event, status, since, until } = filters;
  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 2000);
  const local = trail(auditFile()), remote = trail(remoteAuditFile());
  // Remote entries are kept apart. Merge both trails newest first; at the same instant the line written later comes first.
  const lines = remote.length
    ? [...local, ...remote].map((line, seq) => { let at = NaN; try { at = Date.parse(JSON.parse(line).at); } catch { /* broken line */ } return { line, seq, at: Number.isFinite(at) ? at : -1 }; })
      .sort((a, b) => b.at - a.at || b.seq - a.seq)
    : local.reverse();
  const needle = q ? String(q).toLowerCase() : '';
  const out = [];
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    const line = typeof lines[i] === 'string' ? lines[i] : lines[i].line;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (agent && e.agent !== agent && e.agentLabel !== agent) continue;
    if (provider && e.provider !== provider) continue;
    if (keyId && e.keyId !== keyId) continue;
    if (event && e.event !== event) continue;
    if (status === 'ok' && !e.ok) continue;
    if (status === 'error' && e.ok) continue;
    if (status && /^\d+$/.test(String(status)) && String(e.status) !== String(status)) continue;
    if (since && e.at < new Date(since).toISOString()) continue;
    if (until && e.at > new Date(until).toISOString()) continue;
    if (needle && !line.toLowerCase().includes(needle)) continue;
    out.push(e);
  }
  return out;
}

/**
 * The newest gateway request (answered or refused) of each of these unique keys: { [id]: event }. One pass over the trail.
 * A refused non-model address (Hermes asks for /props when it starts) only counts when the key has nothing else.
 */
export function lastRequests(ids = []) {
  const want = new Set(ids), out = {}, probes = {};
  for (const file of [auditFile(), auditFile().replace(/\.jsonl$/, '.1.jsonl')]) {
    const lines = want.size ? readLines(file) : [];
    for (let i = lines.length - 1; i >= 0 && want.size; i--) {
      if (![...want].some(id => lines[i].includes(id))) continue;   // cheaper than parsing every line
      let e; try { e = JSON.parse(lines[i]); } catch { continue; }
      if (want.has(e.agent) && (e.event === 'request' || e.event === 'blocked')) {
        if (e.reason === 'infinitykeys_endpoint') probes[e.agent] ||= e; else { out[e.agent] = e; want.delete(e.agent); }
      }
    }
  }
  return { ...probes, ...out };
}
