// A shareable diagnosis: no names, paths, credentials, model IDs, prompts, or raw provider errors.
import { Vault } from './vault.js';
import { isRetired } from './lifecycle.js';
import { guardrailSettings } from './guardrails.js';
import { capStatus } from './usage.js';

export async function gatewayDoctor(vault, { fetchImpl = fetch } = {}) {
  const { chain = [], keys = [], settings = {} } = vault.read();
  const safePort = Number.isInteger(settings.gatewayPort) && settings.gatewayPort > 0 && settings.gatewayPort <= 65535;
  let listening = false;
  if (safePort) {
    try {
      const r = await fetchImpl(`http://127.0.0.1:${settings.gatewayPort}/health`, {
        redirect: 'error', signal: AbortSignal.timeout(2000)
      });
      listening = r.ok && (await r.json())?.ok === true;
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
  return { gateway: listening ? 'responding' : 'unreachable', chain: counts, spend, guardrails: guardrailSettings(settings.guardrails), next };
}
