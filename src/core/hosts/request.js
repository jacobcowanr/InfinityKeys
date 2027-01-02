// One call to a server host's API. The account key goes only to the fixed address given by the adapter, never
// follows a redirect, and is stripped from anything that can end up in a message.

export class HostError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'HostError'; this.status = status; }
}

const TIMEOUT_MS = 30_000;

export function hostRequest({ name, base, token, fetchImpl = fetch }) {
  const clean = (s) => String(s || '').split(token).join('•••').replace(/\s+/g, ' ').trim().slice(0, 200);
  return async function request(method, path, body) {
    let res, text;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      text = await res.text();
    } catch (e) {
      throw new HostError(`Could not reach ${name} (${clean(e.cause?.code || e.message)}).`);
    }
    if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new HostError(`${name} sent a response that is too large.`);
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const why = clean(data?.detail || data?.message || data?.error?.message || data?.error || data?.title);   // `title` alone is just the status name
      throw new HostError(`${name} answered ${res.status}${why ? `: ${why}` : ''}`, res.status);
    }
    return data;
  };
}
