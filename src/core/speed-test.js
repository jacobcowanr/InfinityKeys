// The response speed test: a few short streamed requests to one key and one model, only after the owner has seen
// where they go and what they may cost, and said yes. Nothing here starts by itself and nothing is sent twice.
import crypto from 'node:crypto';
import { priceFor } from './pricing.js';
import { getProvider } from './providers.js';
import { canTestPrompt, serverDown } from './server-link.js';
import { isRetired } from './lifecycle.js';
import { isDirectNonChatCredential } from './providers.js';
import { keyGeneration } from './performance.js';

export const SPEED_REQUESTS = 3;
export const SPEED_MAX_TOKENS = 256;
export const SPEED_TIMEOUT_MS = 30_000;      // per request
export const CONSENT_MS = 5 * 60_000;
export const SPEED_PROMPT = 'In about 80 words, explain how rain forms.';
const PROMPT_TOKENS = 30;                    // a little more than the prompt really is, for the cost ceiling

/** free: a verified zero price. allowance: a provider's free tier, which can run out. Otherwise paid or unknown. */
export function priceKind(price) {
  if (!price) return 'unknown';
  if (price.in > 0 || price.out > 0) return 'paid';
  return ['free model', 'override'].includes(price.source) ? 'free' : 'allowance';
}
function destinationOf(key) {
  try { const u = new URL(key.baseUrl || getProvider(key.provider)?.openaiBaseUrl || ''); return ['http:', 'https:'].includes(u.protocol) ? u.origin : ''; } catch { return ''; }
}

export function createSpeedTests({ vault, gateway, profile, changed = () => {}, now = Date.now }) {
  const consents = new Map();   // token -> what was agreed to
  const runs = new Map();       // "profile|key|model" -> { state, done, total, … }
  const id = (keyId, model) => [profile(), keyId, model].join('|');

  function look({ keyId, model, freeOnly = false }) {
    const d = vault().read();
    const key = d.keys.find(k => k.id === keyId);
    if (!key) throw new Error('Key not found');
    model = String(model || '').trim();
    if (!model || model.length > 200) throw new Error('Choose a model first.');
    if (serverDown(key)) throw new Error('Its server is stopped. Start it before testing.');
    if (isRetired(key) || isDirectNonChatCredential(key) || !canTestPrompt(key)) throw new Error('Check this key first. Only a working key can be tested.');
    const price = priceFor(key.provider, model, d.settings.pricingOverrides);
    const kind = priceKind(price);
    if (freeOnly && kind !== 'free') throw new Error('This model has no verified zero price, so a free-only test can\'t use it.');
    return { key, model, price, kind, freeOnly: freeOnly === true };
  }
  const facts = (x) => JSON.stringify([profile(), x.key.id, keyGeneration(x.key), x.model, x.kind, x.price?.in ?? null, x.price?.out ?? null, x.freeOnly, destinationOf(x.key)]);

  const api = {
    /** What the review window shows. Sends nothing. The token is good for one start, of exactly this. */
    review(input = {}) {
      const x = look(input);
      if (runs.get(id(x.key.id, x.model))?.state === 'running') throw new Error('This model is already being tested.');
      for (const [t, c] of consents) if (c.expires < now() || c.keyId === x.key.id) consents.delete(t);
      const consent = crypto.randomUUID();
      consents.set(consent, { keyId: x.key.id, model: x.model, freeOnly: x.freeOnly, facts: facts(x), expires: now() + CONSENT_MS });
      return { consent, keyName: x.key.name, provider: getProvider(x.key.provider)?.name || x.key.provider, destination: destinationOf(x.key), model: x.model,
        requests: SPEED_REQUESTS, maxTokens: SPEED_MAX_TOKENS, timeoutSec: SPEED_TIMEOUT_MS / 1000, prompt: SPEED_PROMPT, priceKind: x.kind,
        price: x.kind === 'paid' ? { in: x.price.in, out: x.price.out } : null,
        maxUsd: x.kind === 'paid' ? SPEED_REQUESTS * (PROMPT_TOKENS * x.price.in + SPEED_MAX_TOKENS * x.price.out) / 1e6 : null };
    },
    /** Returns as soon as the test is under way; `changed` is called as it moves. */
    start(consent) {
      const c = consents.get(consent); consents.delete(consent);
      if (!c || c.expires < now()) throw new Error('Review the test again before starting it.');
      const x = look(c);
      if (facts(x) !== c.facts) throw new Error('The key, model or price changed. Review the test again.');
      const at = id(c.keyId, c.model);
      if (runs.get(at)?.state === 'running') throw new Error('This model is already being tested.');
      const run = { keyId: c.keyId, model: c.model, state: 'running', done: 0, total: SPEED_REQUESTS, reason: '', stop: new AbortController(), speed: { discard: false } };
      runs.set(at, run);
      run.finished = go(run, c, at);
      return api.status(c.keyId);
    },
    cancel(keyId, model) { const run = runs.get(id(keyId, model)); if (run?.state === 'running') { run.cancelled = true; run.stop.abort(); } return true; },
    /** The latest test of each model of this key, in this profile. */
    status(keyId) {
      return [...runs].filter(([k, r]) => k.startsWith(`${profile()}|`) && r.keyId === keyId).map(([, r]) => ({ model: r.model, state: r.state, done: r.done, total: r.total, reason: r.reason }));
    },
    /** The app locked or moved to another profile: stop everything and forget it, results still on their way included. */
    stopAll() {
      consents.clear();
      for (const run of runs.values()) { run.speed.discard = true; run.cancelled = true; run.stop.abort(); }
      runs.clear();
    },
    finished(keyId, model) { return runs.get(id(keyId, model))?.finished; }
  };

  async function go(run, c, at) {
    const samples = []; let reason = '';
    try {
      for (let i = 0; i < SPEED_REQUESTS && !run.cancelled; i++) {
        if (i) { try { if (facts(look(c)) !== c.facts) { reason = 'changed'; break; } } catch { reason = 'changed'; break; } }
        const gw = gateway();
        if (!gw?.running) { reason = 'gateway_stopped'; break; }
        run.speed.stopped = null;
        const r = await gw.speedTest(c.keyId, c.model, { prompt: SPEED_PROMPT, maxTokens: SPEED_MAX_TOKENS, timeoutMs: SPEED_TIMEOUT_MS, signal: run.stop.signal, speed: run.speed });
        if (run.speed.discard) return;
        if (r.sample) samples.push(r.sample);
        if (r.sample?.o !== 'success') { reason = r.sample ? r.sample.o : r.reason || 'error'; break; }   // never tried again by itself
        run.done++; changed(c.keyId);
      }
    } catch { reason ||= 'error'; }
    if (run.speed.discard || runs.get(at) !== run) return;
    const good = samples.filter(s => s.o === 'success');
    run.reason = reason;
    run.state = run.cancelled ? 'cancelled'
      : good.length ? (good.length === SPEED_REQUESTS && good.every(s => s.ttft !== null && s.gen !== null && s.tok !== null) ? 'completed' : 'partial')
      : reason === 'rate_limited' ? 'rate_limited'
      : ['error', 'timeout', 'interrupted'].includes(reason) || !reason ? 'failed' : 'unavailable';
    changed(c.keyId);
  }
  return api;
}
