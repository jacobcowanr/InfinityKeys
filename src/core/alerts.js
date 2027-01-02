// Optional alert webhook (Settings → Security). Empty by default. HTTPS only, short timeout, no retries.
// Payloads carry key names, providers and states only; never a secret, a masked secret or a prompt.
const TIMEOUT_MS = 5000;
const MIN_GAP_MS = 60_000;                 // at most one alert per event type per minute
const lastSent = new Map();

/** Validate a webhook URL: https only, no credentials in the URL, not a loopback/private host. */
export function validWebhookUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let u; try { u = new URL(s); } catch { throw new Error('The alert webhook must be a full https:// URL'); }
  if (u.protocol !== 'https:') throw new Error('The alert webhook must use https://');
  if (u.username || u.password) throw new Error('Put no user name or password in the webhook URL');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const oct = host.match(/^172\.(\d+)\./);
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost') || /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)
      || (oct && Number(oct[1]) >= 16 && Number(oct[1]) <= 31) || /^(fc|fd|fe80:)/.test(host)) {
    throw new Error('The alert webhook must be a public https host');
  }
  return u.toString();
}

/** Body for Discord, Telegram or anything else (generic JSON). */
export function webhookBody(url, alert) {
  const text = `InfinityKeys: ${alert.title}${alert.message ? ` — ${alert.message}` : ''}`.slice(0, 1800);
  const host = new URL(url).hostname;
  if (/(^|\.)discord(app)?\.com$/i.test(host)) return { content: text };
  if (host === 'api.telegram.org') return { text, disable_web_page_preview: true };   // chat_id goes in the URL query
  return { source: 'InfinityKeys', event: alert.event, title: alert.title, message: alert.message || '', at: new Date().toISOString() };
}

/**
 * POST one alert. Resolves { sent, reason }. Never throws.
 * alert = { event, title, message }   (no secrets: callers pass names and states only)
 */
export async function sendAlert(url, alert, { fetchImpl = fetch, now = () => Date.now() } = {}) {
  let target;
  try { target = validWebhookUrl(url); } catch (e) { return { sent: false, reason: e.message }; }
  if (!target) return { sent: false, reason: 'no webhook set' };
  const t = now();
  if (t - (lastSent.get(alert.event) || -Infinity) < MIN_GAP_MS) return { sent: false, reason: 'rate limited' };
  lastSent.set(alert.event, t);
  try {
    const r = await fetchImpl(target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
      body: JSON.stringify(webhookBody(target, alert)), signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { sent: r.ok, reason: r.ok ? 'ok' : `HTTP ${r.status}` };
  } catch (e) { return { sent: false, reason: e.name === 'TimeoutError' ? 'timed out' : 'network error' }; }
}

export function resetAlertLimits() { lastSent.clear(); }
