// Mobile web dashboard for Tailscale / remote access (opt-in). Served by the gateway at /ui on the
// Mac's Tailscale address (and on 127.0.0.1). Login needs a separate remote passcode (scrypt hash in
// the vault); sessions are random tokens in an HttpOnly, SameSite=Strict cookie and live in memory only.
// Provider secrets never leave this process: the UI only sees masked values. The universal / network
// key can be copied remotely only after re-entering the passcode.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { healthReport } from './health.js';
import { readGatewayLog } from './gateway.js';
import { checkOne, checkAllKeys } from './checker.js';
import { scanUploads, publicCandidate } from './importer.js';
import { loadProviders } from './providers.js';
import { Vault } from './vault.js';
import { agentSnippets } from './agents.js';
import { isTailscaleIp, isLoopbackAddress, isVerifiedSelfTailscaleHost, hostFromHeader } from './net.js';
import { statusLine } from '../renderer/status-line.js';
import { inTurn } from './in-turn.js';

const STATIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'remote');
const STATIC = {
  '/ui': ['index.html', 'text/html; charset=utf-8'], '/ui/': ['index.html', 'text/html; charset=utf-8'],
  '/ui/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/ui/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/ui/themes.css': ['../renderer/themes.css', 'text/css; charset=utf-8'], '/ui/theme-boot.js': ['../renderer/theme-boot.js', 'text/javascript; charset=utf-8'],
  '/ui/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], '/ui/icon.svg': ['icon.svg', 'image/svg+xml']
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const SESSION_MS = 12 * 3600_000;
const MAX_FAILS = 5; const FAIL_WINDOW_MS = 5 * 60_000;
export const MIN_PASSCODE = 8;

// ---- passcode -------------------------------------------------------------
// scrypt N=2^17 (same strength as exports and recovery backups). Hashes made before 0.2.1 have no N
// field and used 2^14; they still verify and are re-hashed at the new strength on the next good login.
export const PASSCODE_N = 2 ** 17;
const LEGACY_N = 2 ** 14;
const kdf = (N) => ({ N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
export function hashPasscode(pass, { N = PASSCODE_N } = {}) {
  if (!pass || String(pass).length < MIN_PASSCODE) throw new Error(`Use a passcode of at least ${MIN_PASSCODE} characters`);
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString('base64'), hash: crypto.scryptSync(String(pass).normalize('NFKC'), salt, 32, kdf(N)).toString('base64'), N };
}
export function verifyPasscode(pass, stored) {
  if (!stored?.salt || !stored?.hash || typeof pass !== 'string' || pass.length > 512) return false;
  const N = [LEGACY_N, PASSCODE_N].includes(stored.N) ? stored.N : LEGACY_N;
  const want = Buffer.from(stored.hash, 'base64');
  const got = crypto.scryptSync(pass.normalize('NFKC'), Buffer.from(stored.salt, 'base64'), want.length, kdf(N));
  return crypto.timingSafeEqual(got, want);
}
/** verifyPasscode without stopping everything else while it computes. */
async function checkPasscode(pass, stored) {
  if (!stored?.salt || !stored?.hash || typeof pass !== 'string' || pass.length > 512) return false;
  const N = [LEGACY_N, PASSCODE_N].includes(stored.N) ? stored.N : LEGACY_N;
  const want = Buffer.from(stored.hash, 'base64');
  const got = await new Promise((resolve, reject) => crypto.scrypt(pass.normalize('NFKC'), Buffer.from(stored.salt, 'base64'), want.length, kdf(N), (e, k) => (e ? reject(e) : resolve(k))));
  return crypto.timingSafeEqual(got, want);
}
/** True when a stored hash was made with the old, weaker parameters and should be re-hashed. */
export const passcodeNeedsRehash = (stored) => !!stored?.hash && stored.N !== PASSCODE_N;

function parseCookies(h = '') {
  const out = {};
  for (const part of String(h).split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}

/** Is this Host one the remote UI may answer to? loopback, a Tailscale IP, or the MagicDNS name. */
export function uiHostAllowed(hostHeader, { remote, magicDns = '', hosts = [] } = {}) {
  if (!hostHeader) return false;
  const host = hostFromHeader(hostHeader);
  if (!remote) return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (magicDns && host === String(magicDns).toLowerCase().replace(/\.$/, '') && isVerifiedSelfTailscaleHost(host, { maxAgeMs: 5000 })) return true;
  return isTailscaleIp(host) && hosts.includes(host) && isVerifiedSelfTailscaleHost(host, { maxAgeMs: 5000 });
}

/**
 * createRemoteUI({ vault, gatewayInfo: () => ({ port, hosts, stats }), now, onChange, fetchImpl })
 * -> { handle(req, res, ctx) -> Promise<boolean>, sessions }
 */
export function createRemoteUI({ vault, gatewayInfo = () => ({}), now = () => Date.now(), onChange = () => {}, checkFetch, isLocked = () => false } = {}) {
  const sessions = new Map();     // token -> { expires, ip }
  const fails = new Map();        // ip -> [timestamps]
  const scans = new Map();        // scanId -> candidates (with secrets; never sent)

  const send = (res, status, body, headers = {}) => {
    const isStr = typeof body === 'string' || Buffer.isBuffer(body);
    res.writeHead(status, { 'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store',
      'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', ...headers });
    res.end(isStr ? body : JSON.stringify(body));
  };
  const readJson = (req, limit = 1024 * 1024) => new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { const e = new Error('Request too large'); e.status = 413; reject(e); req.pause(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { const e = new Error('Bad JSON'); e.status = 400; reject(e); } });
    req.on('error', reject);
  });
  const ipOf = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const limited = (ip) => { const t = now(); const l = (fails.get(ip) || []).filter(x => t - x < FAIL_WINDOW_MS); fails.set(ip, l); return l.length >= MAX_FAILS; };
  const fail = (ip) => { const l = fails.get(ip) || []; l.push(now()); fails.set(ip, l); };
  // One check at a time, and the limit is looked at again when its turn comes: tries sent together count like tries sent one by one.
  const samePass = (a, b) => !!a && !!b && a.hash === b.hash && a.salt === b.salt && a.N === b.N;
  const tryPasscode = inTurn(async (ip, pass) => {
    if (limited(ip)) return 'limited';
    const snap = remoteCfg().uiPass;
    if (await checkPasscode(String(pass || ''), snap) && samePass(snap, remoteCfg().uiPass)) return 'ok';
    fail(ip); return 'wrong';
  });
  const refused = (res, result) => (result === 'limited' ? send(res, 429, { error: 'Too many wrong passcodes. Try again in a few minutes.' }, { 'Retry-After': '300' }) : send(res, 401, { error: 'Wrong passcode' }));
  const session = (req) => {
    const tok = parseCookies(req.headers.cookie).ik_session;
    if (!tok || !/^[A-Za-z0-9_-]{20,100}$/.test(tok)) return null;
    for (const [k, s] of sessions) if (s.expires <= now()) sessions.delete(k);
    const h = crypto.createHash('sha256').update(tok).digest('hex');
    const s = sessions.get(h);
    if (!s) return null;
    if (s.ip !== ipOf(req)) return null;   // a session only works from the address that logged in
    return { ...s, id: h };
  };
  const settings = () => vault.getSettings();
  const remoteCfg = () => settings().network || {};

  function publicState(req) {
    const d = vault.read();
    const g = gatewayInfo() || {};
    const hostHeader = String(req.headers.host || `127.0.0.1:${g.port}`);
    const baseUrl = `http://${hostHeader.replace(/[^A-Za-z0-9.:[\]-]/g, '')}`;
    const remote = !isLoopbackAddress(req.socket.remoteAddress);
    const key = remote ? (remoteCfg().accessKey || '') : d.settings.universalKey;
    const byId = new Map(d.keys.map(k => [k.id, k]));
    const provName = (id) => loadProviders().providers.find(p => p.id === id)?.name || id;
    return {
      gateway: { running: true, port: g.port, hosts: g.hosts || [], stats: g.stats || null, baseUrl },
      health: (({ counts, brokenKeys, issues, reminders }) => ({ counts, brokenKeys, issues, reminders }))(healthReport(vault)),
      keys: d.keys.map(k => ({ id: k.id, name: k.name, provider: k.provider, providerName: provName(k.provider), masked: maskShort(k.secret),
        status: k.status ? { ...k.status, message: statusLine(k.status.message) } : k.status,
        inChain: d.chain.some(c => c.keyId === k.id), chainable: Vault.chainable(k) })),
      chain: d.chain.map(c => { const k = byId.get(c.keyId); return k ? { keyId: k.id, name: k.name, provider: k.provider, providerName: provName(k.provider), model: c.model, state: k.status?.state } : null; }).filter(Boolean),
      // Picker: only providers that already have saved chainable keys (masked the short way, like everything here).
      chainOptions: vault.chainOptions().map(g => ({ ...g, keys: g.keys.map(k => ({ ...k, masked: maskShort(byId.get(k.id)?.secret || '') })) })),
      log: readGatewayLog(30).map(({ at, type, key, provider, path: p, attempts }) => ({ at, type, key, provider, path: p, attempts: attempts?.length || 0 })),
      agents: agentSnippets({ baseUrl, key: key || 'ik-xxxxxxxxxxxxxxxxxxxx', model: 'auto' }).map(({ id, name, where, text, note }) => ({ id, name, where, text, note })),
      keyKind: remote ? 'network access key' : 'universal key',
      appearance: d.settings.appearance || null
    };
  }

  async function api(req, res, p, ctx) {
    const ip = ipOf(req);
    const lockedReply = () => send(res, 423, { error: 'InfinityKeys is locked on the Mac. Unlock it there first.' });
    if (p === '/ui/api/login' && req.method === 'POST') {
      if (isLocked()) return lockedReply();
      if (limited(ip)) return refused(res, 'limited');
      const body = await readJson(req, 4096);
      const result = await tryPasscode(ip, body.passcode);
      if (isLocked()) return lockedReply();
      if (result !== 'ok') return refused(res, result);
      fails.delete(ip);
      if (passcodeNeedsRehash(remoteCfg().uiPass)) {   // migrate a pre-0.2.1 hash to the stronger KDF
        try { const pass = String(body.passcode); vault.updateSettings({ network: { ...remoteCfg(), uiPass: hashPasscode(pass) } }); } catch {}
      }
      const tok = crypto.randomBytes(32).toString('base64url');
      sessions.set(crypto.createHash('sha256').update(tok).digest('hex'), { expires: now() + SESSION_MS, ip });
      return send(res, 200, { ok: true }, { 'Set-Cookie': `ik_session=${tok}; HttpOnly; SameSite=Strict; Path=/ui; Max-Age=${SESSION_MS / 1000}` });
    }
    const s = session(req);
    if (!s) return send(res, 401, { error: 'Log in first' });
    if (p === '/ui/api/logout' && req.method === 'POST') {
      sessions.delete(s.id);
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'ik_session=; HttpOnly; SameSite=Strict; Path=/ui; Max-Age=0' });
    }
    if (p === '/ui/api/state' && req.method === 'GET') return isLocked() ? lockedReply() : send(res, 200, publicState(req));
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
    if (isLocked()) return lockedReply();
    const body = await readJson(req);
    if (isLocked() || !session(req)) return isLocked() ? lockedReply() : send(res, 401, { error: 'Log in first' });
    switch (p) {
      case '/ui/api/check': {
        if (body.id) { const r = await checkOne(vault, String(body.id), checkFetch ? { fetchImpl: checkFetch } : undefined); if (isLocked() || !session(req)) return isLocked() ? lockedReply() : send(res, 401, { error: 'Log in first' }); onChange('keys'); return send(res, 200, { results: [r] }); }
        const results = await checkAllKeys(vault, checkFetch ? { fetchImpl: checkFetch } : {}); if (isLocked() || !session(req)) return isLocked() ? lockedReply() : send(res, 401, { error: 'Log in first' }); onChange('keys');
        return send(res, 200, { results: results.map(({ id, name, state, message }) => ({ id, name, state, message })) });
      }
      case '/ui/api/chain': {
        // Chain entries can only be saved keys: add (one or several), remove, or move up/down.
        const d = vault.read();
        const ids = Array.isArray(body.keyIds) ? body.keyIds.map(String) : [String(body.keyId || '')];
        if (!ids.length || ids.some(id => !d.keys.some(k => k.id === id))) return send(res, 404, { error: 'Key not found' });
        try {
          if (body.move === 'up' || body.move === 'down') {
            const i = d.chain.findIndex(c => c.keyId === ids[0]);
            if (i < 0) return send(res, 400, { error: 'That key is not in the chain' });
            vault.moveInChain(ids[0], body.move === 'up' ? i - 1 : i + 1);
          } else if (body.inChain === false) vault.removeFromChain(ids[0]);
          else vault.addToChain(ids);
        } catch (e) { return send(res, 400, { error: e.message }); }
        onChange('keys');
        return send(res, 200, { ok: true, chainLength: vault.read().chain.length });
      }
      case '/ui/api/paste/scan': {
        const text = String(body.text || '');
        if (!text.trim()) return send(res, 400, { error: 'Paste some keys first' });
        if (text.length > 1024 * 1024) return send(res, 413, { error: 'Pasted text is larger than 1 MB' });
        const cands = await scanUploads([{ name: 'Pasted keys', text }], vault);
        if (isLocked() || !session(req)) return isLocked() ? lockedReply() : send(res, 401, { error: 'Log in first' });
        const scanId = crypto.randomUUID();
        scans.set(scanId, cands); setTimeout(() => scans.delete(scanId), 15 * 60_000).unref?.();
        return send(res, 200, { scanId, candidates: cands.map(c => (c.skipped ? c : publicCandidate(c))) });
      }
      case '/ui/api/paste/commit': {
        const cands = scans.get(String(body.scanId || ''));
        if (!cands) return send(res, 410, { error: 'This scan expired. Paste again.' });
        const want = new Set((body.ids || []).map(Number));
        const added = []; const errors = [];
        for (const c of cands) {
          if (c.skipped || !want.has(c.id)) continue;
          try {
            if (c.kind === 'cloud') { vault.addCredential({ provider: c.provider, name: c.name, fields: c.cloud, notes: 'Pasted from the remote dashboard' }); added.push(c.name); continue; }
            if (c.kind === 'oauth') { vault.addOAuthToken({ provider: c.oauthProvider, name: c.name, fields: { [c.oauthField || 'accessToken']: c.value }, notes: 'Pasted from the remote dashboard' }); added.push(c.name); continue; }
            const k = vault.addKey({ name: c.name, provider: c.provider, secret: c.value, tags: ['imported', 'remote'], notes: 'Pasted from the remote dashboard',
              ...(c.providerInferred !== false ? { destinationConfirmed: false, destinationSource: 'inferred' } : {}) });
            added.push(k.name);
            if (body.addToChain && c.chainable) vault.mutate(d => { if (!d.chain.some(x => x.keyId === k.id)) d.chain.push({ keyId: k.id, model: '' }); });
            checkOne(vault, k.id, checkFetch ? { fetchImpl: checkFetch } : undefined).then(() => onChange('keys')).catch(() => {});
          } catch (e) { errors.push(`${c.name}: ${e.message}`); }
        }
        scans.delete(String(body.scanId)); onChange('keys');
        return send(res, 200, { added: added.length, errors });
      }
      case '/ui/api/reveal-access-key': {
        // Re-enter the passcode to copy the key an agent uses. Provider keys are never available here.
        const result = await tryPasscode(ip, body.passcode);
        if (isLocked() || !session(req)) return isLocked() ? lockedReply() : send(res, 401, { error: 'Log in first' });
        if (result !== 'ok') return refused(res, result);
        // The universal key never leaves this Mac: a remote caller only ever gets the network key.
        if (body.which === 'universal' && (ctx.remote || !isLoopbackAddress(req.socket.remoteAddress))) {
          return send(res, 403, { error: 'The universal key can only be copied on the Mac itself. Use the network access key from other devices.' });
        }
        const which = body.which === 'universal' ? 'universal' : 'network';
        const key = which === 'universal' ? settings().universalKey : remoteCfg().accessKey;
        if (!key) return send(res, 404, { error: 'No network access key yet. Turn on network access in the desktop app.' });
        return send(res, 200, { which, key }, { 'Cache-Control': 'no-store' });
      }
    }
    return send(res, 404, { error: 'Unknown endpoint' });
  }

  return {
    sessions,
    /** ctx: { remote, hosts, magicDns }. Returns true if the request was handled. */
    async handle(req, res, ctx = {}) {
      const url = new URL(req.url, 'http://x');
      const p = url.pathname;
      if (p !== '/ui' && !p.startsWith('/ui/')) return false;
      const cfg = remoteCfg();
      if (ctx.remote && !(cfg.enabled && cfg.remoteUi)) { send(res, 404, 'Not found'); return true; }
      if (!uiHostAllowed(req.headers.host, { remote: ctx.remote, magicDns: ctx.magicDns || cfg.magicDns, hosts: ctx.hosts || [] })) { send(res, 421, 'Use the Tailscale address shown in InfinityKeys.'); return true; }
      // Same-origin only: a page on another site can't drive the dashboard (cookie is SameSite=Strict too).
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}`) { send(res, 403, { error: 'Cross-site requests are not allowed' }); return true; }
      if (req.method === 'POST' && req.headers['x-ik-ui'] !== '1') { send(res, 403, { error: 'Missing X-IK-UI header' }); return true; }
      if (STATIC[p]) {
        const [file, type] = STATIC[p];
        try { send(res, 200, fs.readFileSync(path.join(STATIC_DIR, file)), { 'Content-Type': type, 'Cache-Control': 'no-cache' }); }
        catch { send(res, 500, 'Dashboard files are missing'); }
        return true;
      }
      if (p.startsWith('/ui/api/')) {
        try { await api(req, res, p, ctx); } catch (e) { if (!res.headersSent) send(res, e.status || 500, { error: e.message }); }
        return true;
      }
      send(res, 404, 'Not found'); return true;
    }
  };
}

function maskShort(secret = '') { return secret.length <= 12 ? '••••' : `${secret.slice(0, 4)}…${secret.slice(-4)}`; }
