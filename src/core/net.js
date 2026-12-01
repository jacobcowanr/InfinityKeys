// Network safety helpers shared by the health checker and the gateway.
import net from 'node:net';

/** True when the host is this machine or a private LAN address (where plain http is acceptable). */
export function isLocalHost(hostname = '') {
  const h = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  if (net.isIPv6(h)) return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
  return false;
}

/**
 * May a secret be sent to this URL? https anywhere; plain http only to this
 * machine or the local network, so a typo or a bad provider entry can't send
 * a key across the internet unencrypted.
 */
export function secretSafeUrl(url) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, reason: 'invalid URL' }; }
  if (u.protocol === 'https:') return { ok: true };
  if (u.protocol === 'http:' && isLocalHost(u.hostname)) return { ok: true };
  return { ok: false, reason: `refusing to send a key over ${u.protocol.replace(':', '')} to ${u.hostname}; use https` };
}

/** Host header values the local gateway answers to (blocks DNS-rebinding pages). */
export function allowedGatewayHost(hostHeader = '') {
  if (!hostHeader) return false;
  const host = String(hostHeader).toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

export const REDIRECT_REFUSED = 'IK_REDIRECT_REFUSED';

/**
 * fetch for requests that carry a secret. Redirects are followed by hand and only on the same origin: fetch's own
 * following keeps headers such as x-api-key when it goes to another host (it only drops Authorization).
 */
export async function fetchSameOrigin(fetchImpl, url, init = {}, hops = 3) {
  let target = String(url);
  for (let i = 0; ; i++) {
    const res = await fetchImpl(target, { ...init, redirect: 'manual' });
    const location = res.status >= 300 && res.status < 400 ? res.headers?.get?.('location') : null;
    if (!location) return res;
    const next = new URL(location, target);
    if (i >= hops || next.origin !== new URL(target).origin) {
      throw Object.assign(new Error('The provider redirected elsewhere (not followed)'), { code: REDIRECT_REFUSED });
    }
    target = next.href;
  }
}

// ---- network mode (opt-in): LAN / Tailscale ------------------------------

/** Tailscale (CGNAT) range 100.64.0.0/10. */
export function isTailscaleIp(ip = '') {
  if (!net.isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b >= 64 && b <= 127;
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
 * IPv4 only; public, link-local and IPv6 addresses are never offered.
 */
export function detectInterfaces(ifaces = {}) {
  const out = [{ name: 'lo0', address: '127.0.0.1', kind: 'loopback' }];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const i of list || []) {
      const fam = i.family === 4 ? 'IPv4' : i.family;
      if (fam !== 'IPv4' || i.internal) continue;
      const kind = isTailscaleIp(i.address) ? 'tailscale' : isPrivateLan(i.address) ? 'lan' : null;
      if (kind && !out.some(x => x.address === i.address)) out.push({ name, address: i.address, kind });
    }
  }
  return out;
}

/** Host header check for network-mode requests: only the exact interface addresses we bound. */
export function allowedHostFor(hostHeader = '', hosts = []) {
  if (!hostHeader) return false;
  const host = String(hostHeader).toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return hosts.map(h => String(h).toLowerCase()).includes(host);
}
