// Network safety helpers shared by the health checker and the gateway.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const stripHost = (hostname = '') => String(hostname).toLowerCase().replace(/^\[|\]$/g, '');

/** True when the host is this machine only. Private LAN addresses are not loopback. */
export function isLoopbackHost(hostname = '') {
  const h = stripHost(hostname);
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIPv4(h)) return h.startsWith('127.');
  if (net.isIPv6(h)) return h === '::1';
  return false;
}

/**
 * Kept for first-byte waits and older callers. A private LAN address is not treated as local,
 * because that address is not proof of encryption.
 */
export function isLocalHost(hostname = '') {
  return isLoopbackHost(hostname);
}

let tailscaleReader = null;
const emptyTailscale = () => ({ ips: [], selfIps: [], names: [], selfNames: [] });
let tailscaleCache = { ...emptyTailscale(), ips: new Set(), selfIps: new Set(), names: new Set(), selfNames: new Set() };

/** Test hook: inject a Tailscale status reader. Pass null to restore the real CLI lookup. */
export function setTailscaleStatusReader(fn) {
  tailscaleReader = typeof fn === 'function' ? fn : null;
  tailscaleCache = { ...emptyTailscale(), ips: new Set(), selfIps: new Set(), names: new Set(), selfNames: new Set() };
}

function tailscaleBins() {
  if (process.platform === 'win32') return ['C:\\Program Files\\Tailscale\\tailscale.exe'];
  if (process.platform === 'linux') return ['/usr/bin/tailscale', '/usr/local/bin/tailscale'];
  return ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];
}

/** Resolve a POSIX Tailscale CLI path only when the target and its folder are owned and not writable by others. */
function trustedTailscalePath(bin) {
  try {
    if (!path.isAbsolute(bin)) return null;
    const real = fs.realpathSync(bin);
    const st = fs.lstatSync(real), dir = fs.lstatSync(path.dirname(real));
    if (!st.isFile() || st.isSymbolicLink() || !dir.isDirectory() || dir.isSymbolicLink()) return null;
    if ((st.mode & 0o6000) !== 0 || (st.mode & 0o022) !== 0 || (dir.mode & 0o022) !== 0) return null;
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    const owned = s => uid == null || s.uid === 0 || s.uid === uid;
    return owned(st) && owned(dir) ? real : null;
  } catch { return null; }
}

function readTailscaleStatus() {
  const stop = raw => typeof raw?.BackendState === 'string' && raw.BackendState !== 'Running';
  if (tailscaleReader) {
    const raw = tailscaleReader() || {};
    if (stop(raw)) return emptyTailscale();
    if (!Array.isArray(raw.ips) && !Array.isArray(raw.selfIps) && (raw.Self || raw.Peer)) {
      const ips = [], selfIps = [], names = [], selfNames = [];
      const takeNode = (node, self) => {
        for (const ip of node?.TailscaleIPs || []) if (typeof ip === 'string') { ips.push(ip); if (self) selfIps.push(ip); }
        const dns = String(node?.DNSName || '').replace(/\.$/, '').toLowerCase();
        if (/^[a-z0-9.-]+\.ts\.net$/.test(dns)) { names.push(dns); if (self) selfNames.push(dns); }
      };
      takeNode(raw.Self, true);
      for (const peer of Object.values(raw.Peer || {})) takeNode(peer, false);
      return { ips, selfIps, names, selfNames };
    }
    const ips = Array.isArray(raw.ips) ? raw.ips : [];
    const names = Array.isArray(raw.names) ? raw.names : [];
    return {
      ips,
      selfIps: Array.isArray(raw.selfIps) ? raw.selfIps : ips,
      names,
      selfNames: Array.isArray(raw.selfNames) ? raw.selfNames : names
    };
  }
  for (const bin of tailscaleBins()) {
    try {
      if (!path.isAbsolute(bin)) continue;
      const real = process.platform === 'win32' ? bin : trustedTailscalePath(bin);
      if (!real || !fs.existsSync(real)) continue;
      const j = JSON.parse(execFileSync(real, ['status', '--json'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }));
      if (stop(j)) return emptyTailscale();
      const ips = [], selfIps = [], names = [], selfNames = [];
      const take = (node, self) => {
        for (const ip of node?.TailscaleIPs || []) if (typeof ip === 'string') { ips.push(ip); if (self) selfIps.push(ip); }
        const dns = String(node?.DNSName || '').replace(/\.$/, '').toLowerCase();
        if (/^[a-z0-9.-]+\.ts\.net$/.test(dns)) { names.push(dns); if (self) selfNames.push(dns); }
      };
      take(j?.Self, true);
      for (const peer of Object.values(j?.Peer || {})) take(peer, false);
      return { ips, selfIps, names, selfNames };
    } catch {}
  }
  return emptyTailscale();
}

/** Tailscale IPs and MagicDNS names confirmed by the local Tailscale daemon. Empty when Tailscale is not verified. */
export function verifiedTailscale({ maxAgeMs = 30_000 } = {}) {
  const age = Math.max(0, Number(maxAgeMs) || 0);
  if (tailscaleCache.at && age > 0 && Date.now() - tailscaleCache.at < age) return tailscaleCache;
  const raw = readTailscaleStatus();
  const ips = new Set((raw.ips || []).map(ip => String(ip).toLowerCase()).filter(ip => isTailscaleIp(ip)));
  const selfIps = new Set((raw.selfIps || []).map(ip => String(ip).toLowerCase()).filter(ip => isTailscaleIp(ip)));
  const names = new Set((raw.names || []).map(n => String(n).toLowerCase().replace(/\.$/, '')).filter(n => /^[a-z0-9.-]+\.ts\.net$/.test(n)));
  const selfNames = new Set((raw.selfNames || []).map(n => String(n).toLowerCase().replace(/\.$/, '')).filter(n => /^[a-z0-9.-]+\.ts\.net$/.test(n)));
  tailscaleCache = { at: Date.now(), ips, selfIps, names, selfNames };
  return tailscaleCache;
}

/** True when this host is a Tailscale IP or MagicDNS name confirmed by the local daemon. */
export function isVerifiedTailscaleHost(hostname = '', opts = {}) {
  const h = stripHost(hostname);
  const v = verifiedTailscale(opts);
  return v.ips.has(h) || v.names.has(h);
}

/** True only when this computer itself owns that Tailscale IP or MagicDNS name. */
export function isVerifiedSelfTailscaleHost(hostname = '', opts = {}) {
  const h = stripHost(hostname);
  const v = verifiedTailscale(opts);
  return v.selfIps.has(h) || v.selfNames.has(h);
}

/** Non-loopback gateway binds are allowed only on this computer's own verified Tailscale address, checked fresh. */
export function canBindRemoteHost(host = '') {
  const h = stripHost(host);
  return isTailscaleIp(h) && verifiedTailscale({ maxAgeMs: 0 }).selfIps.has(h);
}

/** Host header value without a port or IPv6 brackets. */
export function hostFromHeader(hostHeader = '') {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 1 ? raw.slice(1, end) : '';
  }
  if (net.isIPv6(raw)) return raw;
  const m = /^(.*):(\d+)$/.exec(raw);
  return m ? m[1] : raw;
}

/** Bracket an IPv6 address for use in an HTTP URL. */
export function urlHost(host = '') {
  const h = stripHost(host);
  return net.isIPv6(h) ? `[${h}]` : h;
}

/**
 * May a secret be sent to this URL? https anywhere (certificate verification stays on);
 * plain http only to loopback, or to a Tailscale address/name the local daemon confirmed.
 * A private IP is not treated as encrypted.
 */
export function secretSafeUrl(url) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, reason: 'invalid URL' }; }
  if (u.username || u.password) return { ok: false, reason: `refusing to send a key over ${u.protocol.replace(':', '')} to ${u.hostname}; use https` };
  if (u.protocol === 'https:') return { ok: true };
  if (u.protocol === 'http:' && (isLoopbackHost(u.hostname) || isVerifiedTailscaleHost(u.hostname))) return { ok: true };
  return { ok: false, reason: `refusing to send a key over ${u.protocol.replace(':', '')} to ${u.hostname}; use https` };
}

/** Host header values the local gateway answers to (blocks DNS-rebinding pages). */
export function allowedGatewayHost(hostHeader = '') {
  if (!hostHeader) return false;
  const host = hostFromHeader(hostHeader);
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

export const REDIRECT_REFUSED = 'IK_REDIRECT_REFUSED';

/**
 * fetch for requests that carry a secret. Redirects are followed by hand and only on the same origin: fetch's own
 * following keeps headers such as x-api-key when it goes to another host (it only drops Authorization).
 * A hop that is no longer secret-safe, including HTTPS to HTTP, is refused.
 */
export async function fetchSameOrigin(fetchImpl, url, init = {}, hops = 3) {
  let target = String(url);
  for (let i = 0; ; i++) {
    if (!secretSafeUrl(target).ok) {
      throw Object.assign(new Error('The provider redirected elsewhere (not followed)'), { code: REDIRECT_REFUSED });
    }
    const res = await fetchImpl(target, { ...init, redirect: 'manual' });
    const location = res.status >= 300 && res.status < 400 ? res.headers?.get?.('location') : null;
    if (!location) return res;
    let next;
    try { next = new URL(location, target); } catch {
      throw Object.assign(new Error('The provider redirected elsewhere (not followed)'), { code: REDIRECT_REFUSED });
    }
    if (i >= hops || next.origin !== new URL(target).origin || !secretSafeUrl(next.href).ok) {
      throw Object.assign(new Error('The provider redirected elsewhere (not followed)'), { code: REDIRECT_REFUSED });
    }
    target = next.href;
  }
}

// ---- network mode (opt-in): verified Tailscale only ------------------------------

/**
 * Tailscale IPv4 CGNAT 100.64.0.0/10 or IPv6 ULA fd7a:115c:a1e0::/48.
 * Range membership alone is not proof of Tailscale; bind and HTTP still require verifiedTailscale().
 */
export function isTailscaleIp(ip = '') {
  const h = stripHost(ip);
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 100 && b >= 64 && b <= 127;
  }
  return net.isIPv6(h) && h.startsWith('fd7a:115c:a1e0:');
}

function isPrivateLan(ip) {
  if (!net.isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** Is a socket's remote address this machine? */
export function isLoopbackAddress(addr = '') {
  const a = String(addr).replace(/^::ffff:/i, '');
  return a === '::1' || (net.isIPv4(a) && a.startsWith('127.'));
}

/**
 * os.networkInterfaces() -> [{ name, address, kind: 'loopback'|'lan'|'tailscale' }].
 * Public and link-local addresses are never offered. IPv6 is offered only for Tailscale ULAs.
 * kind 'tailscale' is a Tailscale address shape; binding still requires verifiedTailscale().
 */
export function detectInterfaces(ifaces = {}) {
  const out = [{ name: 'lo0', address: '127.0.0.1', kind: 'loopback' }];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const i of list || []) {
      const fam = i.family === 4 || i.family === 'IPv4' ? 'IPv4' : i.family === 6 || i.family === 'IPv6' ? 'IPv6' : i.family;
      if (i.internal) continue;
      const address = fam === 'IPv6' ? String(i.address || '').toLowerCase() : i.address;
      const kind = isTailscaleIp(address) ? 'tailscale' : fam === 'IPv4' && isPrivateLan(address) ? 'lan' : null;
      if (kind && !out.some(x => x.address === address)) out.push({ name, address, kind });
    }
  }
  return out;
}

/** Host header check for network-mode requests: only the exact interface addresses we bound. */
export function allowedHostFor(hostHeader = '', hosts = []) {
  if (!hostHeader) return false;
  const host = hostFromHeader(hostHeader);
  return hosts.map(h => stripHost(h)).includes(host);
}