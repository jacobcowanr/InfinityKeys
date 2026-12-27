// Team Members: every agent, workflow tool and person that has its own unique key, as one list. It only reads what the
// vault, the usage ledger and the audit trail already hold; the gateway enforces the limits (gateway.js).
import { Vault } from './vault.js';
import { getProvider } from './providers.js';
import { isRetired } from './lifecycle.js';
import { resolveAlias } from './routing.js';
import { TIERS, tierAllows, tierClass } from './tiers.js';
import { priceFor } from './pricing.js';
import { modelAllowed } from './model-match.js';

export const limitsOf = (s = {}) => ({ providers: s.providers || [], models: s.models || [], budgetUsd: s.budgetUsd || 0, budgetPeriod: s.budgetPeriod || 'monthly', expiresAt: s.expiresAt || null, tier: s.tier || null });

/**
 * The saved keys a member's "auto" request can reach, in chain order: Universal Key 1's chain, narrowed by the
 * member's limits, plus (Claude Code, Gemini CLI) that API's own keys when the member is limited to that provider.
 * [{ keyId, name, provider, model, state }]; model '' = whatever the tool asks for.
 */
export function memberRoutes(data, limits = {}, route = 'openai') {
  const { providers, models, budgetUsd, tier } = limitsOf(limits), overrides = data.settings?.pricingOverrides || {};
  const keys = new Map((data.keys || []).filter(k => !isRetired(k) && Vault.chainable(k)).map(k => [k.id, k]));
  const chain = (data.chain || []).filter(c => keys.has(c.keyId)).map(c => ({ key: keys.get(c.keyId), model: c.model }));
  const chained = new Set(chain.map(c => c.key.id));
  const own = { anthropic: 'anthropic', gemini: 'gemini' }[route], isOwn = k => !!own && !!getProvider(k.provider)?.[own];
  let list = chain;
  if (tier) list = resolveAlias(TIERS[tier].alias, data, overrides).filter(c => keys.has(c.key.id) && !(route === 'anthropic' && isOwn(c.key)));
  else if (own) {
    // That API's own keys come first, as sent; the rest of the chain is translated.
    const rest = [...keys.values()].filter(k => isOwn(k) && !chained.has(k.id)).map(key => ({ key, model: '' }));
    list = [...chain.filter(c => isOwn(c.key)), ...rest, ...chain.filter(c => !isOwn(c.key))];
  }
  const seen = new Set();
  return list.map(c => ({ key: c.key, asked: !tier && route === 'anthropic' && isOwn(c.key), model: c.model || getProvider(c.key.provider)?.defaultModel || '' }))
    .filter(c => (chained.has(c.key.id) || providers.includes(c.key.provider)) && (!providers.length || providers.includes(c.key.provider)))
    .filter(c => c.asked || !models.length || modelAllowed(models, c.model))
    .filter(c => !tier || tierAllows(tier, tierClass(c.key.provider, c.model, overrides, { trustedModel: c.model })))
    .filter(c => c.asked || !budgetUsd || priceFor(c.key.provider, c.model, overrides))   // a budget needs a known price
    .filter(c => !seen.has(c.key.id) && seen.add(c.key.id))
    .map(c => ({ keyId: c.key.id, name: c.key.name, provider: c.key.provider, model: c.asked ? '' : c.model, state: c.key.status?.state || 'unchecked' }));
}

const EMPTY = { requests: 0, errors: 0, tokensIn: 0, tokensOut: 0, cost: 0, unpriced: 0 };
const pick = b => Object.fromEntries(Object.keys(EMPTY).map(k => [k, b?.[k] || 0]));

/**
 * agents: everything with an agent key, connected presets first. people: member keys. No secrets, only the masked hint.
 *   connections  workflowKeys.list().connections   last  audit lastRequests()   month, today, all  usageSummary() of each period
 */
export function listMembers({ data, connections = [], tools = [], last = {}, today, month, all, now = Date.now() }) {
  const byKey = new Map(connections.map(c => [c.keyId, c]));
  const row = s => {
    const c = byKey.get(s.id) || null, tool = tools.find(t => t.id === (c?.tool || s.client)) || null, limits = limitsOf(s);
    const e = last[s.id], lastRequest = c?.lastRequest || (e ? { at: e.at, ok: !!e.ok, status: e.status ?? null, reason: e.event === 'blocked' ? e.reason || null : null } : null);
    const expired = !!s.expiresAt && Date.parse(s.expiresAt) <= now;
    const state = s.revokedAt ? 'revoked' : expired ? 'expired' : c ? c.state : lastRequest ? (lastRequest.ok ? 'used' : 'failing') : s.lastUsedAt ? 'used' : 'waiting';
    const spent = { daily: today, monthly: month, total: all }[limits.budgetPeriod]?.byAgent[s.id]?.cost || 0;
    const speed = month?.speedByAgent?.[s.id];
    return { keyId: s.id, connectionId: c?.id || null, label: s.label, name: c?.name || (tool ? s.label.replace(/^Workflow: /, '') : s.label), tool: tool?.id || null, toolName: tool?.name || null, kind: s.kind === 'member' ? 'person' : tool?.kind || 'custom',
      hint: s.hint, state, createdAt: s.createdAt, revokedAt: s.revokedAt || null, lastRequest, lastActivityAt: [lastRequest?.at, s.lastUsedAt].filter(Boolean).sort().at(-1) || null,
      limits, spentUsd: spent, localWorkflows: !!s.allowLocalWorkflows, routes: s.revokedAt ? [] : memberRoutes(data, limits, tool?.route),
      month: pick(month?.byAgent[s.id]), speed: speed?.measured ? speed : null };
  };
  const rows = (data.scopedKeys || []).map(row);
  const order = r => (r.connectionId ? 0 : 1);
  const live = rows.filter(r => r.state !== 'revoked').sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
  return { agents: live.filter(r => r.kind !== 'person'), people: live.filter(r => r.kind === 'person'),
    revoked: rows.filter(r => r.state === 'revoked').sort((a, b) => b.revokedAt.localeCompare(a.revokedAt)).slice(0, 50) };
}
