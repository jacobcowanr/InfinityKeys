// A shareable diagnosis: no names, paths, credentials, model IDs, prompts, or raw provider errors.
import { Vault } from './vault.js';
import { isRetired } from './lifecycle.js';
import { guardrailSettings } from './guardrails.js';
import { capStatus } from './usage.js';
import { fetchSameOrigin } from './net.js';
import { UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, universalKeyMigrationNotice, inventoryLegacyAgentConfigs, TOOLS, toolId } from './agent-setup.js';

function legacyToolId(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  const direct = toolId(raw);
  if (direct) return direct;
  for (const [id, t] of Object.entries(TOOLS)) {
    const names = [id, t.bin, t.name].filter(Boolean).map(x => String(x).toLowerCase());
    if (names.some(n => raw === n || raw.startsWith(`${n}/`) || raw.startsWith(`${n} `) || raw.startsWith(`${n}-`) || raw.includes(n))) return id;
  }
  return null;
}

export async function gatewayDoctor(vault, { fetchImpl = fetch, legacyUsage = null, configEnv = null } = {}) {
  const { chain = [], keys = [], settings = {} } = vault.read();
  const safePort = Number.isInteger(settings.gatewayPort) && settings.gatewayPort > 0 && settings.gatewayPort <= 65535;
  let listening = false;
  if (safePort) {
    try {
      const r = await fetchSameOrigin(fetchImpl, `http://127.0.0.1:${settings.gatewayPort}/health`, {
        signal: AbortSignal.timeout(2000)
      });
      let raw = '';
      if (r.body && typeof r.body.getReader === 'function') {
        const reader = r.body.getReader(), chunks = [];
        let n = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          n += value.byteLength;
          if (n > 4096) { try { await reader.cancel(); } catch {} throw new Error('health response too large'); }
          chunks.push(Buffer.from(value));
        }
        raw = Buffer.concat(chunks).toString('utf8');
      } else {
        raw = await r.text();
        if (raw.length > 4096) throw new Error('health response too large');
      }
      listening = r.ok && JSON.parse(raw)?.ok === true;
    } catch { /* local gateway is unreachable or did not return its usual response */ }
  }
  const byId = new Map(keys.map(k => [k.id, k]));
  const counts = { total: chain.length, valid: 0, unchecked: 0, limited: 0, unusable: 0 };
  for (const { keyId } of chain) {
    const k = byId.get(keyId);
    if (!k || isRetired(k) || !Vault.chainable(k)) counts.unusable++;
    else if (k.status?.state === 'valid') counts.valid++;
    else if (!k.status?.state || k.status.state === 'unchecked') counts.unchecked++;
    else if (['rate_limited', 'no_credits'].includes(k.status.state)) counts.limited++;
    else counts.unusable++;
  }
  const caps = capStatus(settings.caps);
  const spend = caps.global.state === 'over' ? (caps.action === 'block' ? 'blocked' : 'free-only') : 'not-blocked';
  const next = !listening ? 'Start or unlock InfinityKeys, then check the local gateway again.'
    : spend === 'blocked' ? 'Review the spending cap in Usage.'
    : !counts.total ? 'Add a chat-capable key to the fallback chain.'
    : !counts.valid ? 'Check the keys in your fallback chain. No targets are currently verified healthy.'
    : spend === 'free-only' ? 'The spending cap restricts requests to eligible free routes.'
    : 'The gateway is responding and the fallback chain has a verified target.';
  const affected = new Set();
  if (configEnv) {
    for (const row of inventoryLegacyAgentConfigs({ universalKey: settings.universalKey, env: configEnv })) {
      if (row.status === 'uses_universal_key') affected.add(row.tool);
    }
  }
  if (Array.isArray(legacyUsage?.affectedIntegrations)) {
    for (const item of legacyUsage.affectedIntegrations) {
      const id = legacyToolId(item?.tool || item?.label || item?.client || '');
      if (id) affected.add(id);
    }
  }
  const affectedTools = [...affected];
  return { gateway: listening ? 'responding' : 'unreachable', chain: counts, spend, guardrails: guardrailSettings(settings.guardrails), next,
    legacyUniversal: { retirementDate: UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, affectedCount: affectedTools.length, affectedTools,
      warning: affectedTools.length ? universalKeyMigrationNotice() : '' } };
}
