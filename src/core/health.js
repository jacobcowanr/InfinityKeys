// One health summary shared by the UI, the MCP server and the Claude Code monitor.
import { isTokenKey } from '../renderer/token-kind.js';
import { isUncensored } from '../renderer/uncensored.js';
import { serverControlled } from './server-link.js';
import { readGatewayLog } from './gateway.js';
import { keyPageFor, BAD_STATES } from './providers.js';
import { dueKeys } from './reminders.js';
import { isRetired } from './lifecycle.js';
import { statusLine } from '../renderer/status-line.js';

const DAY = 24 * 3600 * 1000;

// Uncensored models on your own servers are never flagged as not working (see checker.js):
// even a stale stored result counts as unchecked here, and never lands in "Keys to swap".
const effectiveState = (k) => (isUncensored(k) && serverControlled(k) ? 'unchecked' : (k.status?.state || 'unchecked'));

export function healthReport(vault, d = vault.read()) {
  // Health covers active keys only; superseded / revoked keys are counted separately.
  const active = d.keys.filter(k => !isRetired(k));
  const counts = { total: active.length, valid: 0, invalid: 0, rate_limited: 0, no_credits: 0, provider_down: 0, error: 0, unchecked: 0,
    retired: d.keys.length - active.length };
  const stale = [];
  for (const k of active) {
    const skipped = isUncensored(k) && serverControlled(k);
    counts[skipped ? 'unchecked' : (k.status?.state || 'unchecked')]++;
    if (!skipped && (!k.status?.checkedAt || Date.now() - Date.parse(k.status.checkedAt) > DAY)) stale.push(k.name);
  }
  const byId = new Map(d.keys.map(k => [k.id, k]));
  const chain = d.chain.map((c, i) => {
    const k = byId.get(c.keyId);
    return { position: i + 1, name: k?.name, provider: k?.provider, model: c.model, state: k ? effectiveState(k) : undefined };
  });
  const usable = chain.filter(c => ['valid', 'unchecked', 'rate_limited'].includes(c.state));
  const providersInChain = new Set(usable.map(c => c.provider));
  const issues = [];
  if (!chain.length) issues.push('Fallback chain is empty: the universal key cannot serve requests.');
  else if (usable.length < 2) issues.push('Fallback chain has fewer than 2 usable keys: one failure will end agent sessions.');
  else if (providersInChain.size < 2) issues.push('All usable chain keys are from one provider: a provider outage takes everything down.');
  if (stale.length) issues.push(`${stale.length} key(s) not checked in 24h: ${stale.slice(0, 8).join(', ')}`);

  // Keys that need swapping, each with a direct link to the provider's API-key page.
  const chainPos = new Map(d.chain.map((c, i) => [c.keyId, i + 1]));
  const brokenKeys = active.filter(k => BAD_STATES.includes(effectiveState(k)) && !isTokenKey(k)).map(k => ({
    id: k.id, name: k.name, provider: k.provider, state: effectiveState(k), message: statusLine(k.status.message),
    chainPosition: chainPos.get(k.id) ?? null, keyPageUrl: keyPageFor(k)
  }));

  const log = readGatewayLog(200);
  const recent = log.filter(e => Date.now() - Date.parse(e.at) < DAY);
  return {
    generatedAt: new Date().toISOString(),
    counts, chain, issues, brokenKeys,
    gateway24h: {
      served: recent.filter(e => e.type === 'served').length,
      failovers: recent.filter(e => e.type === 'failover_served').length,
      allFailed: recent.filter(e => e.type === 'all_failed' && !e.probe).length,   // probes of unserved endpoints don't count
      noCandidates: recent.filter(e => e.type === 'no_candidates').length
    },
    reminders: dueKeys(d.keys, { leadDays: d.settings.reminderLeadDays ?? 7 }),
    lastReport: d.reports[0] ? { at: d.reports[0].finishedAt, ok: d.reports[0].ok } : null
  };
}
