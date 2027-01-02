// Resilience on top of the per-key cooldown:
//  - Provider circuit breaker: when one provider (at one address) fails several times in a row with server errors,
//    timeouts or dropped connections, all of its keys step back for a while instead of each being tried and timing out.
//    After the pause one request is let through as a trial; if it fails the pause doubles (up to a cap), if it works
//    the circuit closes.
//  - Per-model lockout: when a provider says a model doesn't exist or this key can't use it, that key + model pair
//    steps back for a while. The key itself stays healthy for its other models.
// Neither ever removes a candidate: like cooling keys, they are tried last when nothing else answers.
import { getProvider } from './providers.js';

export const BREAKER = { threshold: 3, windowMs: 60_000, openMs: 30_000, maxOpenMs: 5 * 60_000 };
export const MODEL_LOCK_MS = 15 * 60_000;

// "This model isn't available here" in a provider's error text. Needs the word model, so ordinary bad requests don't match.
const MODEL_UNAVAILABLE = /model[^.\n]{0,80}?(not found|does ?n[o']t exist|not supported|unsupported|is not available|not available|unavailable|decommissioned|deprecated|has been removed|no longer (available|supported)|not accessible|not enabled)|(unknown|invalid|unsupported) model|no such model|model[_ ]not[_ ]found|(do not|don't|does not) have access to (the )?model|no access to (the )?model/i;

/** Did the provider refuse because of the model (not the key or the request as a whole)? */
export function modelUnavailable(status, text = '') {
  return [400, 403, 404, 422].includes(status) && MODEL_UNAVAILABLE.test(String(text || '').slice(0, 4000));
}

/** The circuit a key belongs to: its provider, and its own address when it has one (two Ollama hosts are separate). */
export function circuitId(key) {
  let origin = '';
  if (key?.baseUrl) { try { origin = new URL(key.baseUrl).origin; } catch { origin = String(key.baseUrl); } }
  return `${key?.provider || ''}|${origin}`;
}

export function createResilience({ now = () => Date.now(), cfg = BREAKER, lockMs = MODEL_LOCK_MS } = {}) {
  const circuits = new Map();   // circuitId -> { provider, origin, state: closed|open|half, fails: [t], until, openMs, opens }
  const locks = new Map();      // keyId|model -> { keyId, keyName, provider, model, until, status }
  const lockId = (key, model) => `${key.id}|${String(model || '').toLowerCase()}`;

  function circuit(key) {
    const id = circuitId(key);
    let c = circuits.get(id);
    if (!c) { c = { id, provider: key.provider, origin: id.slice(id.indexOf('|') + 1), state: 'closed', fails: [], until: 0, openMs: cfg.openMs, opens: 0 }; circuits.set(id, c); }
    return c;
  }

  /** Is this key's provider paused right now? An open circuit whose pause is over turns half-open (one trial). */
  function isOpen(key) {
    const c = circuits.get(circuitId(key));
    if (!c || c.state === 'closed') return false;
    if (c.state === 'open' && c.until <= now()) c.state = 'half';
    return c.state === 'open';
  }

  function isLocked(key, model) {
    const l = locks.get(lockId(key, model));
    if (!l) return false;
    if (l.until <= now()) { locks.delete(lockId(key, model)); return false; }
    return true;
  }

  /** A server error, timeout or dropped connection. Returns { opened, seconds } when this failure opened the circuit. */
  function failure(key) {
    const t = now(); const c = circuit(key);
    if (c.state === 'half') {
      c.openMs = Math.min(c.openMs * 2, cfg.maxOpenMs);
      c.state = 'open'; c.until = t + c.openMs; c.fails = []; c.opens++;
      return { opened: true, seconds: Math.round(c.openMs / 1000), provider: c.provider };
    }
    if (c.state === 'open') return { opened: false };
    c.fails = c.fails.filter(x => t - x < cfg.windowMs); c.fails.push(t);
    if (c.fails.length >= cfg.threshold) {
      c.openMs = cfg.openMs; c.state = 'open'; c.until = t + c.openMs; c.fails = []; c.opens++;
      return { opened: true, seconds: Math.round(c.openMs / 1000), provider: c.provider };
    }
    return { opened: false };
  }

  /** The provider answered: the circuit closes, and this key + model is no longer locked out. */
  function success(key, model) {
    const c = circuits.get(circuitId(key));
    if (c) { c.state = 'closed'; c.fails = []; c.openMs = cfg.openMs; c.until = 0; }
    locks.delete(lockId(key, model));
  }

  function pruneLocks() {
    const t = now();
    for (const [id, l] of locks) if (l.until <= t) locks.delete(id);
  }

  function lockModel(key, model, status) {
    if (!model) return null;
    pruneLocks();
    const l = { keyId: key.id, keyName: key.name, provider: key.provider, model, until: now() + lockMs, status };
    locks.set(lockId(key, model), l);
    return l;
  }

  /** For the app: providers paused or on trial, and locked-out models. No secrets, no addresses of hosted providers. */
  function snapshot() {
    pruneLocks();
    const t = now();
    const name = (p) => getProvider(p)?.name || p;
    return {
      circuits: [...circuits.values()].filter(c => c.state !== 'closed' || c.fails.length)
        .map(c => ({ id: c.id, provider: c.provider, providerName: name(c.provider), state: c.state === 'open' && c.until <= t ? 'half' : c.state,
          secondsLeft: c.state === 'open' ? Math.max(0, Math.ceil((c.until - t) / 1000)) : 0, recentFailures: c.fails.length, opens: c.opens })),
      lockouts: [...locks.values()].filter(l => l.until > t)
        .map(l => ({ keyId: l.keyId, keyName: l.keyName, provider: l.provider, providerName: name(l.provider), model: l.model, status: l.status,
          secondsLeft: Math.ceil((l.until - t) / 1000) }))
    };
  }

  /** Clear everything (the app's Reset button), or one circuit / one lockout. */
  function reset({ circuit: cid, keyId, model } = {}) {
    if (cid) return circuits.delete(cid);
    if (keyId) return locks.delete(`${keyId}|${String(model || '').toLowerCase()}`);
    circuits.clear(); locks.clear(); return true;
  }

  return { isOpen, isLocked, failure, success, lockModel, snapshot, reset };
}
